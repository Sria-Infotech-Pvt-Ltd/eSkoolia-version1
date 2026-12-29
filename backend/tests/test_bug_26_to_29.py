"""BUG-26 to BUG-29: onboarding drafts, directory classes, subject teacher rows, login permission counts."""
import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.academics.models import ClassSubjectAssignment, ClassSubjectEntry, ClassTeacherAssignment
from apps.access_control.models import Permission, Role, UserRole
from apps.core.models import AcademicYear, Class, Section, Subject
from apps.hr.models import Staff, StaffOnboardDraft
from apps.students.models import Student
from apps.tenancy.models import School

User = get_user_model()
DRAFTS = "/api/v1/hr/onboard/drafts/"
STAFF = "/api/v1/hr/staff/"
SUBJECT_ROWS = "/api/v1/academics/staff/subject-assignments/"
LOGIN = "/api/v1/access-control/login-permission/"


@pytest.fixture
def full_admin(admin_client, admin_user, school):
    role = Role.objects.create(school=school, name="School Admin", portal_type="admin")
    role.permissions.add(Permission.objects.get_or_create(code="*", defaults={"name": "All", "module": "all"})[0])
    UserRole.objects.create(user=admin_user, role=role)
    return admin_client


@pytest.fixture
def other_school(db):
    return School.objects.create(name="Other School", code="OTHR", is_active=True)


def make_user(school, name, *roles):
    user = User.objects.create_user(username=name, email=f"{name}@example.com", password="x", school=school, first_name=name)
    for role in roles:
        UserRole.objects.create(user=user, role=role)
    return user


def make_staff(school, name, **extra):
    user = make_user(school, name)
    Staff.objects.create(school=school, user=user, staff_no=name, first_name=name, join_date="2024-01-01", **extra)
    return user


def grade(school, number, *section_names):
    school_class = Class.objects.create(school=school, name=f"Grade {number}", numeric_order=number)
    return school_class, [Section.objects.create(school_class=school_class, name=n) for n in section_names]


# --- BUG-26 (server side: only the owner's chosen draft is removed) ---------
def test_deleting_one_draft_keeps_every_other_draft(full_admin, admin_user, teacher_user, school):
    done, keep = (StaffOnboardDraft.objects.create(created_by=admin_user, school=school, draft_name=n, form_data={}) for n in "ab")
    foreign = StaffOnboardDraft.objects.create(created_by=teacher_user, school=school, draft_name="c", form_data={})
    assert full_admin.delete(f"{DRAFTS}{done.pk}/").status_code == 204
    assert full_admin.delete(f"{DRAFTS}{foreign.pk}/").status_code == 404
    assert [d["id"] for d in full_admin.get(DRAFTS).json()["results"]] == [keep.pk]
    assert StaffOnboardDraft.objects.filter(pk=foreign.pk).exists()


# --- BUG-27 -----------------------------------------------------------------
def directory(client):
    response = client.get(f"{STAFF}?page_size=50")
    assert response.status_code == 200, response.content
    return {row["staff_no"]: row.get("classes_subjects") for row in response.json()["results"]}


def test_directory_shows_assigned_classes_once_in_class_order(full_admin, school, academic_year):
    maths, english = (Subject.objects.create(school=school, name=n, code=n[:3]) for n in ("Mathematics", "English"))
    g10, (g10a,) = grade(school, 10, "A")
    g5, (g5a, g5b) = grade(school, 5, "A", "B")
    g7, _ = grade(school, 7, "A")
    teacher = make_staff(school, "ravi")
    make_staff(school, "driver")
    base = {"school": school, "academic_year": academic_year, "teacher": teacher}
    ClassTeacherAssignment.objects.create(**base, school_class=g5, section=g5b)
    for school_class, section, subject in [(g5, g5b, maths), (g5, g5b, english), (g10, g10a, maths)]:
        ClassSubjectAssignment.objects.create(**base, school_class=school_class, section=section, subject=subject)
    ClassSubjectAssignment.objects.create(school=school, teacher=teacher, school_class=g7, subject=maths)  # whole class, no year
    # Not shown: inactive, and last year's.
    ClassSubjectAssignment.objects.create(**base, school_class=g5, section=g5a, subject=maths, active_status=False)
    old = AcademicYear.objects.create(school=school, name="2023-2024", start_date="2023-06-01", end_date="2024-03-31")
    ClassTeacherAssignment.objects.create(school=school, academic_year=old, teacher=teacher, school_class=g5, section=g5a)

    # Labels also carry the class-teacher marker and the subjects taught (BUG-27 follow-up).
    assert directory(full_admin) == {
        "ravi": "Grade 5 B (Class teacher, English, Mathematics), Grade 7 (all sections, Mathematics), Grade 10 A (Mathematics)",
        "driver": None,
    }


def test_directory_never_uses_another_schools_assignments(full_admin, school, academic_year, other_school):
    teacher = make_staff(school, "ravi")
    foreign_class, (foreign_section,) = grade(other_school, 9, "Z")
    ClassTeacherAssignment.objects.create(school=other_school, teacher=teacher, school_class=foreign_class, section=foreign_section)
    assert directory(full_admin) == {"ravi": None}


def test_directory_query_count_does_not_grow_with_staff(full_admin, school, academic_year):
    from django.db import connection
    from django.test.utils import CaptureQueriesContext

    g5, sections = grade(school, 5, *"ABCDEF")

    def count(names, secs):
        for name, section in zip(names, secs):
            ClassTeacherAssignment.objects.create(school=school, academic_year=academic_year, teacher=make_staff(school, name),
                                                  school_class=g5, section=section)
        with CaptureQueriesContext(connection) as queries:
            directory(full_admin)
        return len(queries)

    count(["warmup"], sections[:1])
    assert count(["b"], sections[1:2]) == count(["c", "d", "e", "f"], sections[2:])


# --- BUG-28 (data the "N of M subjects have teachers" label counts) ---------
def test_subject_rows_reflect_assigning_and_removing_a_teacher(full_admin, school, academic_year):
    g5, (g5a, g5b) = grade(school, 5, "A", "B")
    for i in range(10):
        ClassSubjectEntry.objects.create(school=school, school_class=g5, name=f"Subject {i}", code=f"S{i}")
    teacher = make_staff(school, "ravi")

    def counts():
        rows = full_admin.get(f"{SUBJECT_ROWS}?academic_year_id={academic_year.pk}").json()
        return {s.name: (sum(r["teacher_id"] is not None for r in rows if r["section_id"] == s.pk),
                         sum(r["section_id"] == s.pk for r in rows)) for s in (g5a, g5b)}, rows

    result, rows = counts()
    assert result == {"A": (0, 10), "B": (0, 10)}
    for row in [r for r in rows if r["section_id"] == g5a.pk][:3]:
        assert full_admin.patch(f"{SUBJECT_ROWS}{row['id']}/", {"teacher_id": teacher.pk}, format="json").status_code == 200
    assert counts()[0] == {"A": (3, 10), "B": (0, 10)}
    ClassSubjectAssignment.objects.filter(teacher=teacher).first().delete()
    ClassSubjectAssignment.objects.filter(teacher=teacher).update(teacher=None)
    assert counts()[0] == {"A": (0, 10), "B": (0, 10)}


# --- BUG-29 -----------------------------------------------------------------
@pytest.fixture
def teacher_roles(school):
    return {
        "global": Role.objects.create(school=None, name="Teacher", portal_type="teacher"),
        "own": Role.objects.create(school=school, name="Teacher", portal_type="teacher"),
        "class": Role.objects.create(school=school, name="Class Teacher", portal_type="teacher"),
    }


def tab_count(client, *roles):
    response = client.get(f"{LOGIN}user-count/?role_ids={','.join(str(r.pk) for r in roles)}")
    assert response.status_code == 200, response.content
    return response.json()["count"]


def test_one_teacher_with_several_teacher_roles_counts_once(full_admin, school, teacher_roles):
    before = list(Role.objects.order_by("id").values()), UserRole.objects.count()
    assert tab_count(full_admin, teacher_roles["own"], teacher_roles["class"]) == 0
    make_user(school, "ravi", *teacher_roles.values())
    assert tab_count(full_admin, teacher_roles["own"], teacher_roles["class"]) == 1
    make_user(school, "sita", teacher_roles["global"])  # holds only the hidden same-named role
    assert tab_count(full_admin, teacher_roles["own"], teacher_roles["class"]) == 2
    assert (list(Role.objects.order_by("id").values()), UserRole.objects.count()) == (before[0], before[1] + 4)


def test_counts_and_list_are_limited_to_own_school(full_admin, school, other_school):
    teacher = Role.objects.create(school=None, name="Teacher", portal_type="teacher")
    foreign_role = Role.objects.create(school=other_school, name="Teacher", portal_type="teacher")
    make_user(school, "mine", teacher)
    make_user(other_school, "foreign", teacher, foreign_role)
    assert tab_count(full_admin, teacher) == 1
    assert tab_count(full_admin, foreign_role) == 0
    body = full_admin.get(f"{LOGIN}users/?role=teacher").json()
    assert [u["name"] for u in body["results"]] == ["mine"]
    assert body["counts"]["total"] == 1


def test_student_tab_counts_the_same_people_as_the_list(full_admin, school, other_school):
    role = Role.objects.create(school=school, name="Student", portal_type="student")
    for owner, number in [(school, "A1"), (school, "A2"), (other_school, "B1")]:
        login = User.objects.create_user(username=number, password="x", school=owner)
        Student.objects.create(school=owner, admission_no=number, first_name=number, date_of_birth="2015-01-01", gender="male", user=login)
    Student.objects.create(school=school, admission_no="A3", first_name="NoLogin", date_of_birth="2015-01-01", gender="male")
    assert tab_count(full_admin, role) == 2  # only students who have a login
    assert full_admin.get(f"{LOGIN}users/?role=student").json()["counts"]["total"] == 2


def test_user_count_requires_the_page_permission(school, teacher_user, teacher_roles):
    client = APIClient()
    assert client.get(f"{LOGIN}user-count/?role_ids=1").status_code in (401, 403)
    client.force_authenticate(user=teacher_user)
    assert client.get(f"{LOGIN}user-count/?role_ids=1").status_code == 403


def test_user_count_ignores_bad_input(full_admin):
    assert full_admin.get(f"{LOGIN}user-count/?role_ids=abc,,").json() == {"count": 0}
    assert full_admin.get(f"{LOGIN}user-count/").json() == {"count": 0}
