"""The student and staff profile pages: right data, own data for everyone, others' only with permission."""
from datetime import date, time, timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.academics.models import ClassRoutineSlot, ClassSubjectAssignment, ClassTeacherAssignment
from apps.access_control.models import Permission, Role, RolePermission, UserRole
from apps.core.models import AcademicYear, Class, Section, Subject
from apps.hr.models import LeaveRequest, LeaveType, Staff, StaffAttendance, StaffDocument
from apps.students.models import Guardian, Student, StudentGroup, StudentGuardian
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
PROFILE = "/api/v1/hr/staff/profile/"


def client_for(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


@pytest.fixture
def world(django_user_model):
    class W:
        pass

    w = W()
    for key in ("one", "two"):
        s = W()
        s.school = School.objects.create(name=key, code=key.upper(), subdomain=key)
        s.year = AcademicYear.objects.create(school=s.school, name="2026-27", start_date=date(2026, 6, 1), end_date=date(2027, 5, 31), is_current=True)
        s.klass = Class.objects.create(school=s.school, name="Grade 5", numeric_order=5)
        s.section = Section.objects.create(school_class=s.klass, name="A")
        s.maths = Subject.objects.create(school=s.school, name="Maths", code=f"M{key}")
        make = django_user_model.objects.create_user
        s.admin = make(f"adm_{key}", password="x12345678", school=s.school, is_school_admin=True)
        s.teacher = make(f"t_{key}", password="x12345678", school=s.school)
        s.other = make(f"o_{key}", password="x12345678", school=s.school)
        s.staff = Staff.objects.create(school=s.school, user=s.teacher, staff_no=f"S-{key}", first_name="Asha", join_date="2024-06-01", status="active", bank_account_no="123456789012")
        s.colleague = Staff.objects.create(school=s.school, user=s.other, staff_no=f"C-{key}", first_name="Ravi", join_date="2024-06-01", status="active")
        ClassTeacherAssignment.objects.create(school=s.school, academic_year=s.year, school_class=s.klass, section=s.section, teacher=s.teacher)
        ClassSubjectAssignment.objects.create(school=s.school, academic_year=s.year, school_class=s.klass, section=s.section, teacher=s.teacher, subject=s.maths)
        ClassRoutineSlot.objects.create(school=s.school, academic_year=s.year, school_class=s.klass, section=s.section, teacher=s.teacher, subject=s.maths,
                                        day="monday", start_time=time(9), end_time=time(10))
        today = timezone.localdate()
        StaffAttendance.objects.create(school=s.school, staff=s.staff, attendance_date=today, attendance_type="P")
        StaffAttendance.objects.create(school=s.school, staff=s.staff, attendance_date=today - timedelta(days=1), attendance_type="F", note="Dentist")
        kind = LeaveType.objects.create(school=s.school, name="Casual", max_days_per_year=12)
        LeaveRequest.objects.create(school=s.school, staff=s.staff, leave_type=kind, from_date=today, to_date=today, status="approved")
        StaffDocument.objects.create(school=s.school, staff=s.staff, document_type="pan", file_name="pan.pdf", file_path="staff_onboard_docs/pan.pdf")
        setattr(w, key, s)
    return w


def test_own_profile_needs_no_permission(world):
    data = client_for(world.one.teacher).get(PROFILE).data
    assert data["classes"][0]["class_name"] == "Grade 5" and data["classes"][0]["is_class_teacher"]
    assert data["classes"][0]["subjects"] == ["Maths"]
    assert [d["day"] for d in data["timetable"]] == ["Monday"]
    assert [a["attendance_type"] for a in data["attendance"]] == ["F", "P"]
    assert data["attendance"][0]["notes"] == "Dentist"
    assert data["leave"]["requests"][0]["leave_type"] == "Casual"
    assert data["documents"][0]["file_name"] == "pan.pdf"


def test_own_record_is_masked_and_names_the_classes(world):
    data = client_for(world.one.teacher).get("/api/v1/hr/staff/me/").data
    assert "Grade 5" in data["classes_subjects"] and "123456789012" not in str(data)


def test_a_colleague_or_another_school_is_refused(world):
    one, two = world.one, world.two
    assert client_for(one.other).get(PROFILE, {"staff": one.staff.pk}).status_code == 403
    assert client_for(one.admin).get(PROFILE, {"staff": two.staff.pk}).status_code == 404
    assert client_for(one.admin).get(PROFILE, {"staff": "abc"}).status_code == 404
    assert client_for(one.admin).get(PROFILE).status_code == 404  # no staff record of their own
    assert client_for(one.admin).get(PROFILE, {"staff": one.staff.pk}).status_code == 200


def test_attendance_and_leave_need_their_own_permission(world):
    one = world.one
    role = Role.objects.create(school=one.school, name="Clerk")
    code = Permission.objects.get_or_create(code="human_resource.staff.view", defaults={"name": "Staff", "module": "human_resource"})[0]
    RolePermission.objects.create(role=role, permission=code)
    UserRole.objects.create(user=one.other, role=role)
    client = client_for(one.other)
    data = client.get(PROFILE, {"staff": one.staff.pk}).data
    assert data["attendance"] is None and data["leave"] is None and data["classes"]
    assert "is_present" not in client.get("/api/v1/hr/staff/").data["results"][0]


def test_attendance_dates(world):
    client, today = client_for(world.one.teacher), timezone.localdate().isoformat()
    data = client.get(PROFILE, {"only": "attendance", "date_from": today, "date_to": today}).data
    assert list(data) == ["attendance"] and len(data["attendance"]) == 1
    assert client.get(PROFILE, {"date_from": "2026-13-45"}).status_code == 400


def test_directory_says_who_is_present(world):
    rows = {r["id"]: r["is_present"] for r in client_for(world.one.admin).get("/api/v1/hr/staff/").data["results"]}
    assert rows == {world.one.staff.pk: True, world.one.colleague.pk: None}


def test_staff_list_can_hold_a_large_school(world):
    Staff.objects.bulk_create(Staff(school=world.one.school, staff_no=f"B{n}", first_name="B", join_date="2024-06-01") for n in range(120))
    assert len(client_for(world.one.admin).get("/api/v1/hr/staff/?page_size=1000").data["results"]) == 122


def test_student_overview(world):
    one, two = world.one, world.two
    house = StudentGroup.objects.create(school=one.school, name="Red", type="HOUSE")
    mother = Guardian.objects.create(school=one.school, full_name="Mina", relation="mother", phone="9876543210")
    base = dict(school=one.school, academic_year=one.year, current_class=one.klass, current_section=one.section)
    kid = Student.objects.create(**base, admission_no="1", first_name="Meera", guardian=mother, student_group=house)
    brother = Student.objects.create(**base, admission_no="2", first_name="Kabir", last_name="Rao")
    StudentGuardian.objects.create(student=brother, guardian=mother)
    Student.objects.create(**base, admission_no="3", first_name="Stranger")

    data = client_for(one.admin).get(f"/api/v1/students/students/{kid.pk}/overview/").data
    assert (data["academic_year"], data["house"], data["class_name"]) == ("2026-27", "Red", "Grade 5")
    assert [s["name"] for s in data["siblings"]] == ["Kabir Rao"] and data["marks"] == []
    assert client_for(two.admin).get(f"/api/v1/students/students/{kid.pk}/overview/").status_code == 404
    assert client_for(one.other).get(f"/api/v1/students/students/{kid.pk}/overview/").status_code == 403
