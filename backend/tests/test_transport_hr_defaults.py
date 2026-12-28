"""
Default HR "Transport" department with "Driver" / "Bus Attendant" designations:
apps/hr/default_masters.py, its hooks in school creation, and the
seed_transport_hr_defaults command for existing schools.
"""
from io import BytesIO, StringIO

import pytest
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.core.management.base import CommandError
from PIL import Image
from rest_framework.test import APIClient

from apps.access_control.models import Permission, Role, UserRole
from apps.hr.default_masters import ensure_transport_hr_defaults
from apps.hr.models import Department, Designation, Staff
from apps.tenancy.models import School

CANDIDATES = "/api/v1/core/transport-staff/candidates/"


def masters(school):
    return (
        sorted(Department.objects.filter(school=school).values_list("name", flat=True)),
        sorted(Designation.objects.filter(school=school).values_list("department__name", "name")),
    )


DEFAULTS = (["Transport"], [("Transport", "Bus Attendant"), ("Transport", "Driver")])


def snapshot(model, school):
    return list(model.objects.filter(school=school).order_by("id").values())


def run(*args):
    out = StringIO()
    call_command("seed_transport_hr_defaults", *args, stdout=out)
    return out.getvalue()


@pytest.fixture
def superuser_client(db):
    user = get_user_model().objects.create_user(username="root", password="x", is_superuser=True, is_staff=True)
    client = APIClient()
    client.force_authenticate(user=user)
    return client


# --- new schools -----------------------------------------------------------
def test_school_provisioned_by_super_admin_gets_defaults(superuser_client):
    response = superuser_client.post("/api/super-admin/schools/provision/", {
        "name": "Dummy School", "subdomain_url": "dummyschool", "state": "Telangana", "board": "CBSE", "plan": "trial",
    }, format="json")
    assert response.status_code == 201, response.content
    assert masters(School.objects.get(pk=response.json()["school_id"])) == DEFAULTS


def test_school_created_through_tenancy_api_gets_defaults(superuser_client):
    response = superuser_client.post("/api/v1/tenancy/schools/", {"name": "Api School", "code": "APIS"}, format="json")
    assert response.status_code == 201, response.content
    school = School.objects.get(code="APIS")
    assert masters(school) == DEFAULTS
    # Editing a school later must not bring back something it removed.
    Department.objects.filter(school=school).delete()
    assert superuser_client.patch(f"/api/v1/tenancy/schools/{school.pk}/", {"name": "Renamed"}, format="json").status_code == 200
    assert masters(school) == ([], [])


def test_school_added_in_django_admin_gets_defaults_only_on_add(rf):
    from django.contrib import admin

    model_admin = admin.site._registry[School]
    school = School(name="Admin School", code="ADMS")
    model_admin.save_model(rf.post("/"), school, form=None, change=False)
    assert masters(school) == DEFAULTS
    Department.objects.filter(school=school).delete()
    model_admin.save_model(rf.post("/"), school, form=None, change=True)
    assert masters(school) == ([], [])


def test_seeding_failure_does_not_block_school_creation(superuser_client, monkeypatch):
    def boom(school, **kwargs):
        raise RuntimeError("boom")

    monkeypatch.setattr("apps.hr.default_masters.ensure_transport_hr_defaults", boom)
    response = superuser_client.post("/api/v1/tenancy/schools/", {"name": "Api School", "code": "APIS"}, format="json")
    assert response.status_code == 201, response.content


# --- existing schools ------------------------------------------------------
def test_dry_run_writes_nothing_then_apply_is_idempotent(school):
    other = School.objects.create(name="Other", code="OTH2", is_active=True)
    assert "would create department 'Transport'" in run("--all")
    assert masters(school) == ([], [])

    run("--school-id", str(school.pk), "--apply")
    assert masters(school) == DEFAULTS
    assert masters(other) == ([], [])  # only the requested school

    before = snapshot(Department, school), snapshot(Designation, school)
    assert "Created: 0" in run("--school-id", str(school.pk), "--apply")
    assert (snapshot(Department, school), snapshot(Designation, school)) == before

    run("--all", "--apply")
    assert masters(other) == DEFAULTS


def test_command_requires_a_target_and_a_real_school(school):
    with pytest.raises(CommandError):
        run("--apply")
    with pytest.raises(CommandError):
        run("--school-id", "999999", "--apply")


def test_existing_records_are_reused_and_left_untouched(school):
    dept = Department.objects.create(school=school, name=" TRANSPORT ", description="Ours")
    other_dept = Department.objects.create(school=school, name="Academic")
    driver = Designation.objects.create(school=school, department=dept, name=" driver ", role_template="Support")
    # Same title in another department is a different record and must not count as the default.
    Designation.objects.create(school=school, department=other_dept, name="Bus Attendant")
    member = Staff.objects.create(school=school, staff_no="E1", first_name="Dummy", join_date="2024-01-01",
                                  department=dept, designation=driver)
    departments, designations, staff = snapshot(Department, school), snapshot(Designation, school), snapshot(Staff, school)

    result = ensure_transport_hr_defaults(school)

    assert result.created == ["designation 'Bus Attendant'"]
    assert snapshot(Department, school) == departments
    assert snapshot(Staff, school) == staff
    assert [row for row in snapshot(Designation, school) if row["id"] in {d["id"] for d in designations}] == designations
    assert dept.designations.count() == 2
    member.refresh_from_db()
    assert (member.department_id, member.designation_id) == (dept.pk, driver.pk)


def test_case_variants_and_inactive_records_are_not_duplicated_or_reactivated(school):
    old = Department.objects.create(school=school, name="transport", is_active=False, status="inactive")
    active = Department.objects.create(school=school, name="Transport")
    Designation.objects.create(school=school, department=old, name="DRIVER", is_active=False)
    result = ensure_transport_hr_defaults(school)
    assert result.created == ["designation 'Bus Attendant'"]
    assert active.designations.get().name == "Bus Attendant"
    assert len(result.warnings) == 2
    old.refresh_from_db()
    assert old.is_active is False


# --- access and audience ---------------------------------------------------
def test_defaults_grant_no_access_and_do_not_join_teacher_broadcasts(school):
    from apps.communication.broadcast import resolve_recipient_user_ids
    from apps.communication.models import BroadcastMessage

    before = Role.objects.count(), Permission.objects.count(), UserRole.objects.count()
    ensure_transport_hr_defaults(school)
    assert (Role.objects.count(), Permission.objects.count(), UserRole.objects.count()) == before

    user = get_user_model().objects.create_user(username="drv", password="x", school=school)
    driver = Designation.objects.get(school=school, name="Driver")
    Staff.objects.create(school=school, staff_no="D1", first_name="Dummy", join_date="2024-01-01", user=user,
                         department=driver.department, designation=driver)
    assert resolve_recipient_user_ids(school, BroadcastMessage.AUDIENCE_TEACHERS, None) == set()


# --- onboarding -> Transport > Staff > Add Staff ---------------------------
def dummy_photo():
    buffer = BytesIO()
    Image.effect_noise((200, 200), 60).convert("RGB").save(buffer, "PNG")
    return SimpleUploadedFile("photo.png", buffer.getvalue(), content_type="image/png")


def onboard(client, no, designation, role, first_name):
    payload = {
        "staff_no": no, "first_name": first_name, "last_name": "Kumar", "email": f"{first_name.lower()}@example.com",
        "phone": f"98765432{no[-2:]}", "join_date": "2025-06-02", "date_of_birth": "1990-05-14", "gender": "male",
        "role": role.pk, "department": designation["department"], "designation": designation["id"],
        "current_address": "12 Station Road", "permanent_address": "12 Station Road",
        "bank_account_name": f"{first_name} Kumar", "bank_account_no": f"3145926535{no[-2:]}", "bank_name": "State Bank of India",
        "bank_branch": "Mulugu", "basic_salary": "15000", "contract_type": "permanent", "other_document": "signature.png",
        "staff_photo": dummy_photo(),
    }
    response = client.post("/api/v1/hr/staff/", payload, format="multipart")
    assert response.status_code == 201, response.content
    return Staff.objects.get(school=designation_school(designation), staff_no=no)


def designation_school(designation):
    return Department.objects.get(pk=designation["department"]).school


def candidates(client, role):
    response = client.get(f"{CANDIDATES}?role={role}")
    assert response.status_code == 200, response.content
    return {row["id"] for row in response.json()}


def test_onboarded_driver_and_attendant_appear_as_candidates(admin_client, admin_user, school, academic_year, settings, tmp_path):
    settings.MEDIA_ROOT = str(tmp_path)
    admin_role = Role.objects.create(school=school, name="Test Admin", portal_type="admin")
    admin_role.permissions.add(Permission.objects.get_or_create(code="*", defaults={"name": "All", "module": "all"})[0])
    UserRole.objects.create(user=admin_user, role=admin_role)
    other = School.objects.create(name="Other", code="OTH2", is_active=True)
    ensure_transport_hr_defaults(school)
    ensure_transport_hr_defaults(other)

    # The same list requests the onboarding form makes.
    departments = admin_client.get("/api/v1/hr/departments/?page_size=200").json()["results"]
    assert [d["name"] for d in departments] == ["Transport"]
    options = {d["name"]: d for d in admin_client.get("/api/v1/hr/designations/?page_size=200").json()["results"]}
    assert set(options) == {"Driver", "Bus Attendant"}

    role = Role.objects.create(school=school, name="Support Staff", portal_type="admin")
    driver = onboard(admin_client, "20250011", options["Driver"], role, "Ravi")
    attendant = onboard(admin_client, "20250012", options["Bus Attendant"], role, "Sita")

    foreign = Designation.objects.get(school=other, name="Driver")
    Staff.objects.create(school=other, staff_no="X1", first_name="Foreign", join_date="2024-01-01",
                         department=foreign.department, designation=foreign)

    assert candidates(admin_client, "driver") == {driver.pk}
    assert candidates(admin_client, "attendant") == {attendant.pk}

    Staff.objects.filter(pk=driver.pk).update(status=Staff.STATUS_INACTIVE)
    assert candidates(admin_client, "driver") == set()
