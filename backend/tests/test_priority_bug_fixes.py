"""Regression tests for the priority bug fixes of 28 Dec 2026 (BUG-06, 09, 10, 11).

Each test builds its own isolated data on the test database.
"""
from datetime import date, timedelta
from unittest import mock

import pytest

STUDENTS_URL = "/api/v1/students/students/"


def _dob_years_ago(years):
    return (date.today() - timedelta(days=int(365.25 * years))).isoformat()


@pytest.fixture
def student_payload(academic_year, school_class, section):
    # Grade 5 accepts ages 9-11.
    return {
        "admission_no": "BUG09001",
        "first_name": "Asha",
        "last_name": "Rao",
        "date_of_birth": _dob_years_ago(10),
        "gender": "female",
        "phone": "9876543210",
        "address_line": "1 Test Street",
        "city": "Hyderabad",
        "state": "Telangana",
        "pincode": "500001",
        "academic_year": academic_year.pk,
        "current_class": school_class.pk,
        "current_section": section.pk,
        "status": "active",
    }


def _new_guardian(name="Ravi Rao", phone="9123456780"):
    return {"full_name": name, "relation": "Father", "phone": phone, "email": "", "occupation": ""}


# ---------------------------------------------------------------------------
# BUG-09: guardian + student creation is atomic
# ---------------------------------------------------------------------------
class TestEnrollmentGuardianAtomicity:
    def test_inline_new_guardian_created_and_linked(self, admin_client, school, student_payload):
        from apps.students.models import Guardian, Student, StudentGuardian

        payload = {**student_payload, "guardians": [{"new": _new_guardian(), "is_primary": True}]}
        response = admin_client.post(STUDENTS_URL, payload, format="json")

        assert response.status_code == 201, response.content
        student = Student.objects.get(admission_no="BUG09001")
        guardian = Guardian.objects.get(full_name="Ravi Rao")
        assert guardian.school_id == school.pk
        assert student.guardian_id == guardian.pk
        assert StudentGuardian.objects.filter(student=student, guardian=guardian, is_primary=True).exists()

    def test_failed_student_validation_leaves_no_guardian(self, admin_client, student_payload):
        from apps.students.models import Guardian, Student

        before = Guardian.objects.count()
        payload = {
            **student_payload,
            "date_of_birth": (date.today() + timedelta(days=5)).isoformat(),  # invalid
            "guardians": [{"new": _new_guardian(), "is_primary": True}],
        }
        response = admin_client.post(STUDENTS_URL, payload, format="json")

        assert response.status_code == 400
        assert Guardian.objects.count() == before
        assert not Student.objects.filter(admission_no="BUG09001").exists()

    def test_invalid_inline_guardian_rejected_without_writes(self, admin_client, student_payload):
        from apps.students.models import Guardian, Student

        before = Guardian.objects.count()
        payload = {**student_payload, "guardians": [{"new": _new_guardian(phone=""), "is_primary": True}]}
        response = admin_client.post(STUDENTS_URL, payload, format="json")

        assert response.status_code == 400
        assert "guardians" in str(response.content)
        assert Guardian.objects.count() == before
        assert not Student.objects.filter(admission_no="BUG09001").exists()

    def test_failure_after_guardian_insert_rolls_everything_back(self, admin_client, student_payload):
        from apps.students.models import Guardian, Student

        before = Guardian.objects.count()
        payload = {**student_payload, "guardians": [{"new": _new_guardian(), "is_primary": True}]}
        with mock.patch(
            "apps.students.serializers.StudentGuardian.objects.update_or_create",
            side_effect=RuntimeError("simulated failure while linking"),
        ):
            # The project exception handler turns an unexpected error into a 500
            # response; either way nothing may be left behind.
            try:
                response = admin_client.post(STUDENTS_URL, payload, format="json")
                assert response.status_code == 500
            except RuntimeError:
                pass

        assert Guardian.objects.count() == before
        assert not Student.objects.filter(admission_no="BUG09001").exists()

    def test_retry_after_failure_creates_one_guardian(self, admin_client, student_payload):
        from apps.students.models import Guardian

        bad = {
            **student_payload,
            "date_of_birth": (date.today() + timedelta(days=5)).isoformat(),
            "guardians": [{"new": _new_guardian(), "is_primary": True}],
        }
        assert admin_client.post(STUDENTS_URL, bad, format="json").status_code == 400
        good = {**student_payload, "guardians": [{"new": _new_guardian(), "is_primary": True}]}
        assert admin_client.post(STUDENTS_URL, good, format="json").status_code == 201
        assert Guardian.objects.filter(full_name="Ravi Rao").count() == 1

    def test_existing_guardian_linked_by_id_is_preserved(self, admin_client, school, student_payload):
        from apps.students.models import Guardian, Student

        existing = Guardian.objects.create(school=school, full_name="Meena Rao", relation="Mother", phone="9000000001")
        payload = {**student_payload, "guardian": existing.pk, "guardians": [{"id": existing.pk, "is_primary": True}]}
        response = admin_client.post(STUDENTS_URL, payload, format="json")

        assert response.status_code == 201, response.content
        existing.refresh_from_db()
        assert existing.full_name == "Meena Rao"
        assert Student.objects.get(admission_no="BUG09001").guardian_id == existing.pk

    def test_guardian_of_another_school_is_not_linked(self, admin_client, student_payload):
        from apps.students.models import Guardian, Student
        from apps.tenancy.models import School

        other = School.objects.create(name="Other School", code="OTHR", is_active=True)
        foreign = Guardian.objects.create(school=other, full_name="Foreign Parent", relation="Father", phone="9000000002")
        payload = {**student_payload, "guardians": [{"id": foreign.pk, "is_primary": True}]}
        response = admin_client.post(STUDENTS_URL, payload, format="json")

        assert response.status_code == 201, response.content
        assert Student.objects.get(admission_no="BUG09001").guardian_id != foreign.pk


# ---------------------------------------------------------------------------
# BUG-06: each role listed once; Parent not offered for staff
# ---------------------------------------------------------------------------
@pytest.fixture
def duplicated_roles(school):
    from apps.access_control.models import Role

    return {
        "global_teacher": Role.objects.create(school=None, name="Teacher", portal_type="teacher"),
        "global_parent": Role.objects.create(school=None, name="Parent", portal_type="parent"),
        "teacher": Role.objects.create(school=school, name="Teacher", portal_type="teacher"),
        "parent": Role.objects.create(school=school, name="Parent", portal_type="parent"),
        "principal": Role.objects.create(school=school, name="Principal", portal_type="admin"),
    }


class TestRoleListsDeduplicated:
    def test_staff_form_options_lists_each_staff_role_once(self, admin_client, duplicated_roles):
        response = admin_client.get("/api/v1/hr/staff/form-options/")
        assert response.status_code == 200, response.content
        roles = response.json()["data"]["roles"]
        names = [r["name"] for r in roles]

        assert names.count("Teacher") == 1
        assert "Parent" not in names
        assert "Principal" in names
        teacher = next(r for r in roles if r["name"] == "Teacher")
        assert teacher["id"] == duplicated_roles["teacher"].pk  # school's own role preferred

    def test_login_permission_meta_lists_each_role_once(self, admin_client, duplicated_roles):
        response = admin_client.get("/api/v1/access-control/login-permission/meta/")
        assert response.status_code == 200, response.content
        names = [r["name"] for r in response.json()["roles"]]

        assert names.count("Teacher") == 1
        assert names.count("Parent") == 1  # parents still manageable on Login Permission

    def test_no_role_records_changed(self, admin_client, duplicated_roles):
        from apps.access_control.models import Role

        before = set(Role.objects.values_list("id", "name", "school_id"))
        admin_client.get("/api/v1/hr/staff/form-options/")
        admin_client.get("/api/v1/access-control/login-permission/meta/")
        assert set(Role.objects.values_list("id", "name", "school_id")) == before


def test_unique_roles_helper_keeps_order_and_prefers_school_role():
    from types import SimpleNamespace

    from apps.access_control.services import unique_roles_for_school

    roles = [
        SimpleNamespace(id=1, name="Teacher", school_id=None),
        SimpleNamespace(id=2, name="Admin", school_id=7),
        SimpleNamespace(id=3, name=" teacher ", school_id=7),
    ]
    result = unique_roles_for_school(roles, 7)
    assert [r.id for r in result] == [3, 2]


# ---------------------------------------------------------------------------
# BUG-10 / BUG-11: designation access role display; self-service masking
# ---------------------------------------------------------------------------
@pytest.fixture
def hr_setup(school):
    from apps.hr.models import Department, Designation

    dept = Department.objects.create(school=school, name="Transport")
    driver = Designation.objects.create(school=school, department=dept, name="Driver")
    return {"dept": dept, "driver": driver}


def _make_staff(school, hr_setup, **extra):
    from apps.hr.models import Staff

    defaults = {
        "school": school,
        "staff_no": "STF-T-001",
        "first_name": "Kiran",
        "last_name": "Kumar",
        "join_date": date(2025, 6, 1),
        "department": hr_setup["dept"],
        "designation": hr_setup["driver"],
    }
    defaults.update(extra)
    return Staff.objects.create(**defaults)


class TestDesignationAccessRoles:
    def test_designation_without_staff_roles_is_unassigned(self, admin_client, hr_setup):
        response = admin_client.get(f"/api/v1/hr/designations/{hr_setup['driver'].pk}/")
        assert response.status_code == 200, response.content
        body = response.json()
        data = body.get("data", body)
        assert data["access_roles"] == []
        assert data["role_template"] == "Teacher"  # legacy value untouched

    def test_designation_reports_roles_held_by_its_staff(self, admin_client, school, hr_setup):
        from apps.access_control.models import Role

        role = Role.objects.create(school=school, name="Driver Access", portal_type="admin")
        _make_staff(school, hr_setup, role=role)
        response = admin_client.get(f"/api/v1/hr/designations/{hr_setup['driver'].pk}/")
        body = response.json()
        data = body.get("data", body)
        assert data["access_roles"] == ["Driver Access"]


class TestSelfServiceProfileMasking:
    def test_me_masks_bank_aadhaar_and_pan(self, teacher_user, school, hr_setup):
        from rest_framework.test import APIClient

        _make_staff(
            school, hr_setup, user=teacher_user,
            bank_account_no="123456789012",
            custom_field={"pan": "ABCDE1234F", "nin": "234567890123"},
        )
        client = APIClient()
        client.force_authenticate(teacher_user)
        response = client.get("/api/v1/hr/staff/me/")

        assert response.status_code == 200, response.content
        data = response.json()
        assert data["bank_account_no"] == "XXXXXXXX9012"
        assert data["pan"] == "XXXXXX234F"
        assert data["nin"] == "XXXXXXXX0123"
        assert data["custom_field"]["pan"] == "XXXXXX234F"
        assert data["custom_field"]["nin"] == "XXXXXXXX0123"
        body = response.content.decode()
        assert "123456789012" not in body and "ABCDE1234F" not in body and "234567890123" not in body

    def test_admin_detail_still_returns_full_values(self, admin_client, school, hr_setup):
        staff = _make_staff(school, hr_setup, bank_account_no="123456789012")
        response = admin_client.get(f"/api/v1/hr/staff/{staff.pk}/")
        assert response.status_code == 200, response.content
        body = response.json()
        data = body.get("data", body)
        assert data["bank_account_no"] == "123456789012"

    def test_mask_tail_helper(self):
        from apps.hr.views import mask_tail

        assert mask_tail("") == ""
        assert mask_tail("1234") == "XXXX"
        assert mask_tail("987654321") == "XXXXX4321"
