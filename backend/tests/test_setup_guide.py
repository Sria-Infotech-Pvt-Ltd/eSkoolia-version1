"""The School setup page reads its ticks and its corrections from the school's own records."""
import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.academics.models import ClassRoutineSlot, ClassSubjectEntry, ClassTeacherAssignment
from apps.core.models import AcademicYear, Class, Section, Subject
from apps.students.models import Guardian, Student
from apps.tenancy.models import School

URL = "/api/v1/core/setup-guide/"


def signed_in(school, **more):
    user = get_user_model().objects.create_user(username=f"u{school.pk}{len(more)}", password="x-Office-9", school=school, **more)
    client = APIClient()
    client.force_authenticate(user)
    return client


def read(client):
    data = client.get(URL).data
    return data, {step["key"]: step for part in data["parts"] for step in part["steps"]}, {one["key"]: one for one in data["checks"]}


@pytest.fixture
def grade(school):
    AcademicYear.objects.create(school=school, name="2026-2027", start_date="2026-06-01", end_date="2027-04-30", is_current=True)
    return Class.objects.create(school=school, name="Grade 2")


def child(school, name, **more):
    return Student.objects.create(school=school, admission_no=f"A{Student.objects.count()}", first_name=name, gender="male", **more)


def test_steps_are_ticked_by_the_records_and_say_what_is_missing(school, grade):
    office = signed_in(school, is_school_admin=True)
    data, steps, _ = read(office)
    assert steps["year"]["done"] and steps["classes"]["have"] == "1 class"
    assert not steps["sections"]["done"] and data["next"] == "info"

    first = Section.objects.create(school_class=grade, name="A", capacity=1)
    Section.objects.create(school_class=grade, name="B", capacity=1)
    Class.objects.create(school=school, name="Grade 3")
    ClassSubjectEntry.objects.create(school=school, school_class=grade, name="Maths", code="M")
    teacher = get_user_model().objects.create_user(username="t", password="x-Office-9", school=school)
    ClassTeacherAssignment.objects.create(school=school, school_class=grade, section=first, teacher=teacher)
    # A slot for the whole class counts for both sections.
    ClassRoutineSlot.objects.create(school=school, school_class=grade, day="monday", start_time="09:00", end_time="09:40",
                                    subject=Subject.objects.create(school=school, name="Maths"))
    _, steps, _ = read(office)
    assert steps["sections"]["left"] == "1 class without a section" and not steps["sections"]["done"]
    assert steps["subjects"]["left"] == "1 class without subjects"
    assert (steps["class_teachers"]["have"], steps["class_teachers"]["left"]) == ("1 section ready", "1 section without a class teacher")
    assert steps["timetable"]["done"] and steps["timetable"]["have"] == "2 sections ready"


def test_records_to_correct_are_named_and_only_from_this_school(school, grade):
    other = School.objects.create(name="Other", code="OTH")
    section = Section.objects.create(school_class=grade, name="A", capacity=1)
    parent = Guardian.objects.create(school=school, full_name="Ravi Rao", relation="Father", phone="9876500001", email="r@example.com")
    Guardian.objects.create(school=school, full_name="Ravi Rao", relation="Father", phone="+91 98765 00001")
    place = {"current_class": grade, "current_section": section, "guardian": parent}
    child(school, "Asha", date_of_birth="2019-01-01", roll_no="1", **place)
    child(school, "Asha", date_of_birth="2019-01-01", roll_no="1", **place)
    child(school, "Gone", is_active=False)
    child(other, "Elsewhere")

    _, _, checks = read(signed_in(school, is_school_admin=True))
    assert {key: one["count"] for key, one in checks.items()} == {"twice": 2, "roll_twice": 2, "no_login": 2, "full": 1, "parents_twice": 1}
    assert checks["twice"]["people"][0]["name"] == "Asha (Grade 2 A)" and checks["full"]["people"][0]["name"] == "Grade 2 A: 2 students, 1 seats"
    assert set(read(signed_in(other, is_school_admin=True))[2]) == {"no_place", "no_parent"}


def test_only_those_who_manage_the_school_see_it(school):
    assert signed_in(school).get(URL).status_code == 403


def test_a_subject_cannot_be_added_to_another_schools_class(school, grade):
    other = signed_in(School.objects.create(name="Other", code="OTH"), is_school_admin=True)
    answer = other.post("/api/v1/academics/class-subject-entries/", {"class_ids": [grade.pk], "name": "Maths"}, format="json")
    assert answer.status_code == 400 and not ClassSubjectEntry.objects.exists()
