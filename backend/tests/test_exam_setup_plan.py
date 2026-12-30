"""Setting up an exam in one go: every class is filled in already, and one save makes it so or changes nothing."""
from datetime import timedelta
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone

from apps.core.models import Subject
from apps.exams.models import ExamMarkRegister, ExamMarkRegisterPart, ExamRoutine, ExamSetup, ExamType
from apps.tenancy.models import School

from .test_exam_marks import World, signed_in

pytestmark = pytest.mark.django_db
PLAN, SUMMARY = "/api/v1/exams/exam-setup/plan/", "/api/v1/exams/exam-command-center/summary/"


@pytest.fixture
def world(school):
    return World(school)


def get(world, exam, **more):
    answer = signed_in(world.admin).get(PLAN, {"exam": exam.pk, **more})
    assert answer.status_code == 200, answer.data
    return answer.data


def save(world, exam, classes, token=None, user=None):
    return signed_in(user or world.admin).post(PLAN, {
        "exam": exam.pk, "token": token if token is not None else get(world, exam)["token"], "classes": classes}, format="json")


def block(world, sections, parts, subject=None):
    return {"class_id": world.grade.pk, "section_ids": [one.pk for one in sections], "subjects": [
        {"subject_id": (subject or world.subject).pk, "parts": [{"name": name, "marks": marks} for name, marks in parts]}]}


def rows(exam):
    return sorted((s.section.name, s.subject.name, s.exam_title, s.exam_mark) for s in ExamSetup.objects.filter(exam_term=exam))


def new_exam(world, title="Half Yearly"):
    return ExamType.objects.create(school=world.school, title=title, academic_year=world.year)


def test_a_new_exam_comes_filled_in_from_the_last_one_and_is_saved_as_it_stands(world):
    exam = new_exam(world)
    plan = get(world, exam)
    assert plan["saved"] == [] and plan["source"]["title"] == "Unit Test"
    ready = [one for one in plan["suggested"] if one["sits"]]
    assert {tuple(one["section_ids"]): [(p["name"], p["marks"]) for p in one["subjects"][0]["parts"]] for one in ready} == {
        (world.a.pk,): [("Theory", "80"), ("Oral", "20")], (world.b.pk,): [("Theory", "80")]}  # the two sections differ, and stay so
    assert save(world, exam, ready).status_code == 200
    assert rows(exam) == [("A", "Telugu", "Oral", 20), ("A", "Telugu", "Theory", 80), ("B", "Telugu", "Theory", 80)]
    assert [one["section_ids"] for one in get(world, exam)["saved"]] == [[world.a.pk], [world.b.pk]]


def test_a_first_exam_starts_from_the_subjects_each_class_studies(world):
    exam = new_exam(world)
    plan = get(world, exam, like=0)
    assert plan["source"] is None
    assert [(one["section_ids"], one["subjects"], one["sits"]) for one in plan["suggested"]] == [
        ([world.a.pk, world.b.pk], [{"subject_id": world.subject.pk, "parts": [{"name": "Written", "marks": "100"}]}], True)]


def test_the_exam_becomes_exactly_what_was_sent(world):
    exam, hindi = new_exam(world), Subject.objects.create(school=world.school, name="Hindi", code="HIN")
    both = [world.a, world.b]
    assert save(world, exam, [block(world, both, [("Written", 100)])]).status_code == 200
    kept = ExamSetup.objects.get(exam_term=exam, section=world.a).pk
    changed = [block(world, [world.a], [("Written", 80), ("Oral", "20.5")])]
    changed[0]["subjects"] += block(world, [], [("Written", 50)], hindi)["subjects"]
    assert save(world, exam, changed).status_code == 200
    assert rows(exam) == [("A", "Hindi", "Written", 50), ("A", "Telugu", "Oral", Decimal("20.5")), ("A", "Telugu", "Written", 80)]
    assert ExamSetup.objects.filter(pk=kept, exam_mark=80).exists()  # changed in place


def test_marks_already_entered_stop_the_whole_save(world):
    register = ExamMarkRegister.objects.create(school=world.school, academic_year=world.year, exam_term=world.term, school_class=world.grade, section=world.a,
                                               subject=world.subject, student=world.asha, total_marks=70)
    ExamMarkRegisterPart.objects.create(register=register, exam_setup=world.theory, marks=70)
    before = rows(world.term)
    lower = save(world, world.term, [block(world, [world.a], [("Theory", 60), ("Oral", 20)]), block(world, [world.b], [("Theory", 50)])])
    gone = save(world, world.term, [block(world, [world.b], [("Theory", 80)])])
    assert (lower.status_code, gone.status_code) == (400, 400) and "marks are already entered" in str(gone.data)
    assert rows(world.term) == before
    assert save(world, world.term, [block(world, [world.a], [("Theory", 90), ("Oral", 10)])]).status_code == 200  # still allowed
    assert get(world, world.term)["has_marks"] is True


def test_what_cannot_be_right_is_refused_in_words(world):
    exam, a = new_exam(world), [world.a]
    good = block(world, a, [("Written", 100)])
    for bad, word in (
        ([], "at least one class"), ([{**good, "section_ids": []}], "section for Grade 3"), ([{**good, "subjects": []}], "subject for Grade 3"),
        ([block(world, a, [])], "marked out of"), ([block(world, a, [("", 10)])], "short name"), ([block(world, a, [("W", 0)])], "1 to 1000"),
        ([block(world, a, [("W", "x")])], "could not be read"), ([block(world, a, [("W", 10), ("w", 10)])], "different name"), ([good, good], "not right"), ("x", "at least one class"),
    ):
        answer = save(world, exam, bad)
        assert answer.status_code == 400 and word in str(answer.data), (bad, answer.data)
    assert not rows(exam)


def test_an_old_page_cannot_overwrite_newer_work(world):
    exam = new_exam(world)
    old = get(world, exam)["token"]
    assert save(world, exam, [block(world, [world.a], [("Written", 100)])]).status_code == 200
    late = save(world, exam, [block(world, [world.b], [("Written", 100)])], token=old)
    assert late.status_code == 400 and "Somebody changed" in str(late.data)


def test_another_school_and_people_without_the_right_are_refused(world):
    other = School.objects.create(name="Other")
    head = get_user_model().objects.create_user(username="other-head", password="TestPass@123", school=other, is_school_admin=True)
    for person in (head, world.teacher, world.parent):
        assert signed_in(person).get(PLAN, {"exam": world.term.pk}).status_code in (400, 403)
        assert save(world, world.term, [block(world, [world.a], [("X", 1)])], token="x", user=person).status_code in (400, 403)
    theirs = ExamType.objects.create(school=other, title="Theirs")
    mixed = signed_in(head).post(PLAN, {"exam": theirs.pk, "token": "0-", "classes": [block(world, [world.a], [("X", 1)])]}, format="json")
    assert mixed.status_code == 400 and not ExamSetup.objects.filter(exam_term=theirs).exists()


def test_saving_a_whole_school_needs_few_questions_to_the_database(world, django_assert_max_num_queries):
    exam, everything = new_exam(world), []
    subjects = [Subject.objects.create(school=world.school, name=f"S{n}", code=f"S{n}") for n in range(8)]
    for n in range(6):
        grade = type(world.grade).objects.create(school=world.school, name=f"Class {n}")
        sections = [type(world.a).objects.create(school_class=grade, name=name) for name in "ABC"]
        everything.append({"class_id": grade.pk, "section_ids": [s.pk for s in sections],
                           "subjects": [{"subject_id": s.pk, "parts": [{"name": "Written", "marks": 80}, {"name": "Oral", "marks": 20}]} for s in subjects]})
    token = get(world, exam)["token"]
    with django_assert_max_num_queries(40):
        assert save(world, exam, everything, token=token).status_code == 200
    assert ExamSetup.objects.filter(exam_term=exam).count() == 6 * 3 * 8 * 2


# ── the way through an exam ──────────────────────────────────────────────────

def steps(world, exam):
    answer = signed_in(world.admin).get(SUMMARY, {"exam": exam.pk})
    assert answer.status_code == 200, answer.data
    return {one["key"]: one["state"] for one in answer.data["steps"]}, answer.data


def test_the_steps_follow_the_exam(world):
    exam = new_exam(world)
    states, data = steps(world, exam)
    assert states == {"setup": "now", "timetable": "later", "cards": "later", "roll": "later", "marks": "later", "results": "later"} and data["next"] == "setup"
    save(world, exam, [block(world, [world.a], [("Written", 100)])])
    assert steps(world, exam)[1]["next"] == "timetable"
    slot = ExamRoutine.objects.create(school=world.school, academic_year=world.year, exam_term=exam, school_class=world.grade, section=world.a, subject=world.subject,
                                      exam_date=timezone.localdate() + timedelta(days=5), start_time="09:00", end_time="11:00", room="1", teacher=world.teacher)
    states, data = steps(world, exam)
    assert (states["timetable"], data["next"], states["marks"]) == ("done", "cards", "later")
    ExamRoutine.objects.filter(pk=slot.pk).update(exam_date=timezone.localdate() - timedelta(days=1))
    states, data = steps(world, exam)
    assert (states["cards"], states["roll"], states["marks"], data["next"]) == ("done", "now", "now", "roll")


def test_without_a_choice_the_nearest_exam_is_shown(world):
    exam = new_exam(world)
    ExamRoutine.objects.create(school=world.school, academic_year=world.year, exam_term=exam, school_class=world.grade, section=world.a, subject=world.subject,
                               exam_date=timezone.localdate() + timedelta(days=5), start_time="09:00", end_time="11:00")
    data = signed_in(world.admin).get(SUMMARY).data
    assert data["exam"]["title"] == "Half Yearly" and len(data["exams"]) == 2


def test_a_school_without_exams_gets_an_empty_answer(school):
    head = get_user_model().objects.create_user(username="head", password="TestPass@123", school=school, is_school_admin=True)
    assert signed_in(head).get(SUMMARY).data == {"exam": None, "exams": [], "steps": [], "next": None, "needs_attention": [], "board": [], "days": []}
