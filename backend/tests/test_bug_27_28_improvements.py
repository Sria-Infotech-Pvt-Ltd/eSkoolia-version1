"""BUG-27 follow-up: subjects and the class-teacher marker in the HR Directory, in both the
staff list and a single staff record, without extra queries per row."""
import pytest
from django.contrib.auth import get_user_model

from apps.academics.models import ClassSubjectAssignment, ClassTeacherAssignment
from apps.access_control.models import Permission, Role, UserRole
from apps.core.models import AcademicYear, Class, Section, Subject
from apps.hr.models import Staff
from apps.tenancy.models import School

User = get_user_model()
STAFF = "/api/v1/hr/staff/"


@pytest.fixture
def full_admin(admin_client, admin_user, school):
    role = Role.objects.create(school=school, name="School Admin", portal_type="admin")
    role.permissions.add(Permission.objects.get_or_create(code="*", defaults={"name": "All", "module": "all"})[0])
    UserRole.objects.create(user=admin_user, role=role)
    return admin_client


def make_staff(school, name):
    user = User.objects.create_user(username=name, email=f"{name}@example.com", password="x", school=school, first_name=name)
    staff = Staff.objects.create(school=school, user=user, staff_no=name, first_name=name, join_date="2024-01-01")
    return user, staff


def grade(school, number, *section_names):
    school_class = Class.objects.create(school=school, name=f"Grade {number}", numeric_order=number)
    return school_class, [Section.objects.create(school_class=school_class, name=n) for n in section_names]


def detail_value(client, staff):
    response = client.get(f"{STAFF}{staff.pk}/")
    assert response.status_code == 200, response.content
    body = response.json()
    row = body["data"] if isinstance(body.get("data"), dict) else body
    return row.get("classes_subjects")


def list_value(client, staff_no):
    rows = client.get(f"{STAFF}?page_size=50").json()["results"]
    return next(r for r in rows if r["staff_no"] == staff_no).get("classes_subjects")


def test_detail_matches_list_with_class_teacher_and_subjects(full_admin, school, academic_year):
    maths, science = (Subject.objects.create(school=school, name=n, code=n[:3]) for n in ("Mathematics", "Science"))
    g5, (g5a,) = grade(school, 5, "A")
    user, staff = make_staff(school, "meena")
    base = {"school": school, "academic_year": academic_year, "teacher": user, "school_class": g5, "section": g5a}
    ClassTeacherAssignment.objects.create(**base)
    ClassSubjectAssignment.objects.create(**base, subject=science)
    ClassSubjectAssignment.objects.create(**base, subject=maths)
    expected = "Grade 5 A (Class teacher, Mathematics, Science)"
    assert list_value(full_admin, "meena") == expected
    assert detail_value(full_admin, staff) == expected


def test_class_teacher_only_and_whole_class_subjects(full_admin, school, academic_year):
    english = Subject.objects.create(school=school, name="English", code="ENG")
    g3, (g3b,) = grade(school, 3, "B")
    g8, _ = grade(school, 8, "A")
    user, staff = make_staff(school, "arun")
    ClassTeacherAssignment.objects.create(school=school, academic_year=academic_year, teacher=user, school_class=g3, section=g3b)
    ClassSubjectAssignment.objects.create(school=school, academic_year=academic_year, teacher=user, school_class=g8, subject=english)
    assert detail_value(full_admin, staff) == "Grade 3 B (Class teacher), Grade 8 (all sections, English)"


def test_subjects_of_inactive_or_other_year_assignments_are_left_out(full_admin, school, academic_year):
    maths, art = (Subject.objects.create(school=school, name=n, code=n[:3]) for n in ("Mathematics", "Art"))
    g6, (g6a,) = grade(school, 6, "A")
    user, staff = make_staff(school, "lata")
    old = AcademicYear.objects.create(school=school, name="2023-2024", start_date="2023-06-01", end_date="2024-03-31")
    base = {"school": school, "teacher": user, "school_class": g6, "section": g6a}
    ClassSubjectAssignment.objects.create(**base, academic_year=academic_year, subject=maths)
    ClassSubjectAssignment.objects.create(**base, academic_year=old, subject=art)
    ClassSubjectAssignment.objects.create(**base, academic_year=academic_year, subject=art, active_status=False)
    assert detail_value(full_admin, staff) == "Grade 6 A (Mathematics)"


def test_detail_never_uses_another_schools_assignments(full_admin, school, academic_year):
    other = School.objects.create(name="Other School", code="OTH9", is_active=True)
    user, staff = make_staff(school, "ravi")
    foreign_class, (foreign_section,) = grade(other, 9, "Z")
    subject = Subject.objects.create(school=other, name="History", code="HIS")
    ClassSubjectAssignment.objects.create(school=other, teacher=user, school_class=foreign_class, section=foreign_section, subject=subject)
    assert detail_value(full_admin, staff) is None
    assert list_value(full_admin, "ravi") is None


def test_list_query_count_does_not_grow_with_subjects(full_admin, school, academic_year):
    from django.db import connection
    from django.test.utils import CaptureQueriesContext

    g5, (g5a,) = grade(school, 5, "A")
    user, _ = make_staff(school, "kiran")

    def count(n_subjects):
        for i in range(n_subjects):
            subject = Subject.objects.create(school=school, name=f"Subject {Subject.objects.count()}", code=f"S{Subject.objects.count()}")
            ClassSubjectAssignment.objects.create(school=school, academic_year=academic_year, teacher=user,
                                                  school_class=g5, section=g5a, subject=subject)
        with CaptureQueriesContext(connection) as queries:
            full_admin.get(f"{STAFF}?page_size=50")
        return len(queries)

    count(1)
    assert count(1) == count(4)
