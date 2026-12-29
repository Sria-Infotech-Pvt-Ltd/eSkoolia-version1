"""What families and staff see in the academic calendar and the class timetable."""
from datetime import date, time

import pytest
from rest_framework.test import APIClient

from apps.academics.models import ClassRoutineSlot
from apps.access_control.models import Role, UserRole
from apps.core.models import AcademicYear, Class, Holiday, Section, Subject
from apps.exams.models import Exam, ExamSchedule, ExamType
from apps.students.models import Guardian, Student
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
MONTH = "/api/v1/core/academic-calendar/?from=2026-12-01&to=2026-12-31"


def client(user):
    api = APIClient()
    api.force_authenticate(user)
    return api


@pytest.fixture
def world(django_user_model):
    class World:
        pass

    w = World()
    for key in ("one", "two"):
        school = School.objects.create(name=f"School {key}", code=key.upper(), subdomain=key)
        year = AcademicYear.objects.create(school=school, name="2026-27", start_date=date(2026, 4, 1), end_date=date(2027, 3, 31), is_current=True)
        kids = []
        subject = Subject.objects.create(school=school, name=f"Maths {key}", code=f"M{key}")
        exam = Exam.objects.create(school=school, academic_year=year, name=f"Half yearly {key}", exam_type=ExamType.objects.create(school=school, title=f"T{key}"),
                                   start_date=date(2026, 12, 10), end_date=date(2026, 12, 12), status=Exam.STATUS_PUBLISHED)
        for n, name in enumerate(("Grade 1", "Grade 2")):
            klass = Class.objects.create(school=school, name=name, numeric_order=n + 1)
            section = Section.objects.create(school_class=klass, name="A")
            user = django_user_model.objects.create_user(f"parent_{key}{n}", password="x12345678", school=school)
            UserRole.objects.create(user=user, role=Role.objects.get_or_create(school=school, name="Parent", defaults={"portal_type": "parent"})[0])
            guardian = Guardian.objects.create(school=school, full_name=f"P{n}", relation="Father", phone=f"98480000{n}{n}", user=user)
            kids.append(Student.objects.create(school=school, admission_no=f"{key}{n}", first_name=f"C{n}", guardian=guardian, status="active", gender="male", current_class=klass, current_section=section))
            ExamSchedule.objects.create(school=school, exam=exam, school_class=klass, section=section, subject=subject, exam_date=date(2026, 12, 10 + n), start_time=time(9), end_time=time(11))
            ClassRoutineSlot.objects.create(school=school, academic_year=year, school_class=klass, section=section, subject=subject, day="monday", start_time=time(9), end_time=time(10))
        Holiday.objects.create(school=school, name=f"Christmas {key}", date=date(2026, 12, 25))
        Holiday.objects.create(school=school, name=f"Winter {key}", date=date(2026, 11, 28), end_date=date(2026, 12, 2))
        Holiday.objects.create(school=school, name=f"Staff day {key}", date=date(2026, 12, 5), audience="staff_only")
        setattr(w, key, kids)
        setattr(w, f"{key}_admin", django_user_model.objects.create_user(f"admin_{key}", password="x12345678", school=school, is_school_admin=True))
    return w


def titles(answer):
    assert answer.status_code == 200, answer.data
    return {row["title"] for row in answer.data}


def test_a_parent_sees_holidays_and_only_their_childs_exams(world):
    child, other = world.one[0], world.two[0]
    parent = client(child.guardian.user)
    assert titles(parent.get(f"{MONTH}&child_id={child.pk}")) == {"Christmas one", "Winter one", "Maths one exam"}
    assert [r["date"].isoformat() for r in parent.get(f"{MONTH}&child_id={child.pk}").data if r["kind"] == "exam"] == ["2026-12-10"]
    for not_mine in (other.pk, world.one[1].pk, "abc", ""):
        assert titles(parent.get(f"{MONTH}&child_id={not_mine}")) == {"Christmas one", "Winter one"}


def test_staff_see_staff_days_and_exam_days_of_their_school(world):
    answer = client(world.one_admin).get(MONTH)
    assert titles(answer) == {"Christmas one", "Winter one", "Staff day one", "Half yearly one"}


def test_draft_exams_stay_hidden_and_bad_dates_are_refused(world):
    Exam.objects.update(status=Exam.STATUS_DRAFT)
    assert "Half yearly one" not in titles(client(world.one_admin).get(MONTH))
    assert client(world.one_admin).get("/api/v1/core/academic-calendar/?from=x&to=").status_code == 400


def test_timetable_is_the_childs_own_class(world):
    child = world.one[0]
    parent = client(child.guardian.user)
    assert [s["subject"] for s in parent.get(f"/api/v1/parent/timetable/?child_id={child.pk}").data["slots"]] == ["Maths one"]
    assert parent.get(f"/api/v1/parent/timetable/?child_id={world.two[0].pk}").status_code in (400, 404)
