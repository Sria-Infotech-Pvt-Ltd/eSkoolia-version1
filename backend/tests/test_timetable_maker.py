"""The timetable maker: every subject gets its share, nobody is in two rooms, nothing already there changes."""
from collections import Counter
from datetime import date, time

import pytest
from rest_framework.test import APIClient

from apps.academics.models import ClassRoutineSlot, ClassSubjectAssignment, ClassSubjectEntry, ClassTeacherAssignment
from apps.admissions.models import AdmissionInquiry
from apps.core.models import AcademicYear, Class, ClassPeriod, Section, Subject
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
URL = "/api/v1/academics/class-routines/"
WEEKLY = {"Mathematics": 7, "English": 7, "Science": 6, "Social Studies": 5, "Telugu": 5, "Hindi": 4, "Computer Science": 2, "Physical Education": 2, "Art and Craft": 2}


@pytest.fixture
def world(school, django_user_model):
    admin = django_user_model.objects.create_user(username="head", password="x", school=school, is_school_admin=True)
    client = APIClient()
    client.force_authenticate(admin)
    old = AcademicYear.objects.create(school=school, name="Old", start_date=date(2025, 4, 1), end_date=date(2026, 3, 31))
    year = AcademicYear.objects.create(school=school, name="Now", start_date=date(2026, 4, 1), end_date=date(2027, 3, 31), is_current=True)
    grade = Class.objects.create(school=school, name="Grade 6")
    sections = [Section.objects.create(school_class=grade, name=n, capacity=30) for n in "AB"]
    for n in range(8):
        ClassPeriod.objects.create(school=school, period=f"Period {n + 1}", start_time=time(8 + n, 0), end_time=time(8 + n, 45))
    ClassPeriod.objects.create(school=school, period="Lunch", start_time=time(11, 45), end_time=time(12, 0), is_break=True)
    teachers = {}
    for name, weekly in WEEKLY.items():
        subject = Subject.objects.create(school=school, name=name, code=name[:3].upper())
        ClassSubjectEntry.objects.create(school=school, school_class=grade, name=name, code=subject.code, periods_per_week=weekly,
                                         subject_type="co_curricular" if weekly == 2 and name != "Computer Science" else "core")
        teachers[name] = django_user_model.objects.create_user(username=name, password="x", school=school)
        for section in sections:
            ClassSubjectAssignment.objects.create(school=school, academic_year=year, school_class=grade, section=section, subject=subject, teacher=teachers[name])
    ClassTeacherAssignment.objects.create(school=school, academic_year=year, school_class=grade, section=sections[0], teacher=teachers["English"])
    return {"client": client, "school": school, "old": old, "year": year, "grade": grade, "sections": sections, "teachers": teachers}


def make(world, section, year=None):
    return world["client"].post(f"{URL}auto-generate/", {"section_id": section.pk, "academic_year_id": (year or world["year"]).pk}, format="json")


def test_a_full_week_for_two_sections_that_share_their_teachers(world):
    for section in world["sections"]:
        answer = make(world, section)
        assert answer.status_code == 200, answer.data
        assert answer.data["data"]["created_count"] == 40 and answer.data["data"]["empty"] == []
    lessons = list(ClassRoutineSlot.objects.select_related("subject"))
    assert max(Counter((s.teacher_id, s.day, s.start_time) for s in lessons).values()) == 1
    for section in world["sections"]:
        mine = [s for s in lessons if s.section_id == section.pk]
        assert Counter(s.subject.name for s in mine) == WEEKLY
        a_day = Counter((s.day, s.subject.name) for s in mine)
        assert max(count for (_day, name), count in a_day.items() if WEEKLY[name] <= 5) == 1  # not twice on one day
        assert max(a_day.values()) <= 2
    first = [s.teacher_id for s in lessons if s.section_id == world["sections"][0].pk and s.start_time == time(8)]
    assert first.count(world["teachers"]["English"].pk) >= 4


def test_what_is_there_stays_and_last_year_does_not_count(world, school):
    section, maths = world["sections"][0], Subject.objects.get(name="Mathematics")
    common = dict(school=school, school_class=world["grade"], section=section, subject=maths, teacher=world["teachers"]["Mathematics"], start_time=time(8), end_time=time(8, 45))
    ClassRoutineSlot.objects.bulk_create([ClassRoutineSlot(academic_year=world["old"], day="tuesday", **common)])
    kept = ClassRoutineSlot.objects.create(academic_year=world["year"], day="monday", **common)
    assert make(world, section).data["data"]["created_count"] == 39
    kept.refresh_from_db()
    assert kept.subject_id == maths.pk
    assert ClassRoutineSlot.objects.filter(academic_year=world["year"], subject=maths).count() == 7
    assert make(world, section).data["message"] == "Every period of this section is already filled."
    assert world["client"].get(f"{URL}clashes/").data["data"]["count"] == 0


def test_a_busy_teacher_is_never_doubled_and_the_gap_is_named(world, school):
    ClassSubjectAssignment.objects.exclude(subject__name="Hindi").delete()
    ClassSubjectEntry.objects.exclude(name="Hindi").delete()
    ClassRoutineSlot.objects.create(  # half an hour later: the lessons overlap although they start at different times
        school=school, academic_year=world["year"], school_class=world["grade"], section=world["sections"][1], day="monday",
        subject=Subject.objects.get(name="Hindi"), teacher=world["teachers"]["Hindi"], start_time=time(8, 30), end_time=time(8, 50))
    answer = make(world, world["sections"][0]).data
    assert answer["data"]["empty"] == ["Monday, Period 1"] and "every teacher is busy then" in answer["message"]


def test_subjects_without_a_teacher_keep_their_place_in_the_week(world):
    section = world["sections"][0]
    ClassSubjectAssignment.objects.filter(section=section, subject__name="Science").update(teacher=None)
    ClassSubjectAssignment.objects.filter(section=section, subject__name="Telugu").delete()
    answer = make(world, section).data
    lessons = ClassRoutineSlot.objects.filter(section=section)
    assert Counter(lessons.values_list("subject__name", flat=True)) == {k: v for k, v in WEEKLY.items() if k not in ("Science", "Telugu")}
    assert sorted(answer["data"]["waiting"]) == ["Science", "Telugu"] and len(answer["data"]["empty"]) == 11
    assert "no teacher yet" in answer["message"]
    ClassSubjectAssignment.objects.filter(section=section, subject__name="Science").update(teacher=world["teachers"]["Science"])
    assert make(world, section).data["data"]["created_count"] == 6  # the week is completed, nothing moves


def test_what_is_missing_is_explained_and_other_schools_stay_out(world):
    other = School.objects.create(name="Other", code="OTHER")
    theirs = Section.objects.create(school_class=Class.objects.create(school=other, name="Grade 6"), name="A", capacity=1)
    foreign_year = AcademicYear.objects.create(school=other, name="X", start_date=date(2026, 4, 1), end_date=date(2027, 3, 31))
    assert make(world, theirs).status_code == 400
    assert make(world, world["sections"][0], foreign_year).status_code == 400
    ClassSubjectAssignment.objects.all().delete()
    assert "Staff Assignment" in make(world, world["sections"][0]).data["message"]
    assert not ClassRoutineSlot.objects.exists()


def test_enquiry_messages_use_the_family_s_own_details(world, school):
    lead = AdmissionInquiry.objects.create(school=school, full_name="Meera Rao", child_name="Ravi", school_class=world["grade"], status="visited")
    write = lambda **more: world["client"].post("/api/v1/admissions/ai/generate/", {"lead_id": lead.pk, **more}, format="json").data["data"]  # noqa: E731
    first = write()
    assert first["variant_a"].startswith("Dear Meera Rao,") and school.name in first["variant_a"]
    assert "Ravi" in first["variant_a"] + first["variant_b"] and "{" not in first["variant_a"] + first["variant_b"]
    assert write(turn=1) != first == write()
