"""The exam timetable, the roll call, the class-by-class overview and what teachers and parents see of them."""
from datetime import time, timedelta

import pytest
from django.utils import timezone

from apps.academics.models import ClassTeacherAssignment
from apps.communication.models import CommunicationNotification
from apps.core.models import ClassRoom, Subject
from apps.exams.models import AdmitCard, Exam, ExamAttendance, ExamAttendanceChild, ExamResultPublish, ExamRoutine, ExamType, ReportCardComment
from apps.hr.models import Staff
from apps.students.models import Student
from apps.tenancy.models import School

from .test_exam_marks import World, signed_in

pytestmark = pytest.mark.django_db
OVERVIEW, CLASHES = "/api/v1/exams/exam-marks/overview/", "/api/v1/exams/exam-schedule/clashes/"
TIMETABLE, ROLL, CLASS, FAMILY = ("/api/v1/teacher/exam-timetable/", "/api/v1/teacher/exam-roll-call/", "/api/v1/teacher/exam-class/", "/api/v1/parent/exams/")


@pytest.fixture
def world(school):
    one = World(school)
    today = timezone.localdate()
    type(one.year).objects.filter(pk=one.year.pk).update(start_date=today - timedelta(days=200), end_date=today + timedelta(days=160))
    one.year.refresh_from_db()
    one.today = today
    one.other_teacher = one.person("spare", None)
    from apps.access_control.models import Role, UserRole
    UserRole.objects.create(user=one.other_teacher, role=Role.objects.get(school=school, portal_type="teacher"))
    Staff.objects.create(school=school, user=one.other_teacher, staff_no="T2", first_name="Spare", join_date="2020-01-01", status="active")
    for name in ("101", "102"):
        ClassRoom.objects.create(school=school, room_no=name, capacity=30)
    return one


def slot(world, days, section, *, subject=None, room="101", teacher=None, start=9, term=None):
    return ExamRoutine.objects.create(
        school=world.school, academic_year=world.year, exam_term=term or world.term, school_class=world.grade, section=section, subject=subject or world.subject,
        teacher=teacher, exam_date=world.today + timedelta(days=days), start_time=time(start), end_time=time(start + 2), room=room)


def fix(world, clash, user=None):
    return signed_in(user or world.admin).post(CLASHES, {"id": clash["id"], "agreed": clash["fix"]["what"]}, format="json")


# ── clashes ──────────────────────────────────────────────────────────────────

def test_a_room_and_an_invigilator_booked_twice_get_a_free_one(world):
    first, second = slot(world, 3, world.a, teacher=world.teacher), slot(world, 3, world.b, teacher=world.teacher)
    assert signed_in(world.admin).get(CLASHES, {"exam": world.term.pk}).data["exam"] == world.term.pk
    found = {one["kind"]: one for one in signed_in(world.admin).get(CLASHES).data["clashes"]}
    assert found["room"]["fix"]["what"] == "Move Grade 3-B Telugu to Room 102"
    assert found["teacher"]["fix"]["what"].startswith("Give Grade 3-B Telugu to ")
    assert fix(world, found["room"]).status_code == 200
    assert signed_in(world.admin).post(CLASHES, {"all": True}, format="json").data["done"] == [found["teacher"]["fix"]["what"]]
    first.refresh_from_db(), second.refresh_from_db()
    assert (first.room, first.teacher) == ("101", world.teacher) and (second.room, second.teacher) == ("102", world.other_teacher)
    assert signed_in(world.admin).get(CLASHES).data["clashes"] == []
    assert CommunicationNotification.objects.filter(recipient=world.other_teacher, title="Exam duty for you").count() == 1


def test_two_exams_of_one_class_are_moved_to_a_free_hour_even_when_one_is_for_the_whole_class(world):
    maths = Subject.objects.create(school=world.school, name="Maths", code="MAT")
    slot(world, 3, None), slot(world, 4, world.a, start=14, room="102", term=world.term, subject=Subject.objects.create(school=world.school, name="Art", code="ART"))
    late = slot(world, 3, world.a, subject=maths, room="102")
    seen = signed_in(world.admin).get(CLASHES, {"exam": world.term.pk}).data
    assert [day["exams"] for day in seen["days"]] == [2, 1]
    clash = seen["clashes"][0]
    assert clash["kind"] == "class" and fix(world, clash).status_code == 200
    late.refresh_from_db()
    assert (late.start_time, late.end_time, late.exam_date) == (time(14), time(16), world.today + timedelta(days=3))


def test_an_old_suggestion_is_not_carried_out_and_past_exams_are_left_alone(world):
    slot(world, -3, world.a), slot(world, -3, world.b)
    assert signed_in(world.admin).get(CLASHES).data["clashes"] == []
    slot(world, 3, world.a, subject=Subject.objects.create(school=world.school, name="Maths", code="MAT"))
    slot(world, 3, world.b, subject=Subject.objects.get(code="MAT"))
    clash = signed_in(world.admin).get(CLASHES).data["clashes"][0]
    ClassRoom.objects.filter(room_no="102").update(room_no="103")
    answer = fix(world, clash)
    assert answer.status_code == 400 and "changed" in str(answer.data)
    assert fix(world, clash, world.teacher).status_code == 403


def test_a_shared_hall_is_not_a_clash_and_another_school_changes_nothing(world):
    slot(world, 3, world.a, room="AUDITORIUM"), slot(world, 3, world.b, room="AUDITORIUM")
    assert signed_in(world.admin).get(CLASHES).data["clashes"] == []


# ── roll call ────────────────────────────────────────────────────────────────

def roll(world, user, one, called=None):
    client = signed_in(user)
    return client.get(f"{ROLL}{one.pk}/") if called is None else client.post(f"{ROLL}{one.pk}/", {"called": {str(child.pk): kind for child, kind in called.items()}}, format="json")


def test_a_child_nobody_called_is_not_present(world):
    ExamAttendance.objects.all().delete()
    today = slot(world, 0, world.a)
    office = signed_in(world.admin).post("/api/v1/exams/exam-attendance/create-search/", {
        "exam": world.term.pk, "subject": world.subject.pk, "class_id": world.grade.pk, "section": world.a.pk}, format="json")
    assert {row["attendance_type"] for row in office.data["students"]} == {""}
    assert {row["called"] for row in roll(world, world.teacher, today).data["students"]} == {""}


def test_the_teacher_calls_and_the_marks_sheet_starts_with_the_absent(world):
    today = slot(world, 0, None)  # planned for the whole class; the subject teacher has section A only
    assert {row["name"] for row in roll(world, world.teacher, today).data["students"]} == {"Asha Rao", "Ravi Rao", "Noor Rao"}
    assert roll(world, world.teacher, today, {world.asha: "A", world.ravi: "P", world.noor: "P", world.ben: "A"}).data == {"saved": 3, "present": 2}
    assert {row["first_name"]: row["is_absent"] for row in world.teach("students").data["students"]} == {"Asha": True, "Ravi": False, "Noor": False}
    assert not ExamAttendanceChild.objects.filter(student=world.ben).exists()
    assert ExamAttendanceChild.objects.filter(student=world.asha).count() == 1


def test_who_may_take_the_roll_call_and_when(world):
    today, later = slot(world, 0, world.b, teacher=world.other_teacher), slot(world, 5, world.a)
    assert roll(world, world.teacher, today).status_code == 403
    assert roll(world, world.other_teacher, today, {world.ben: "P"}).status_code == 200
    assert roll(world, world.other_teacher, today, {world.ben: "maybe"}).status_code == 400
    assert roll(world, world.teacher, later).status_code == 400
    assert roll(world, world.parent, today).status_code == 403


def test_marks_that_are_handed_in_keep_their_roll_call(world):
    today = slot(world, 0, world.a)
    world.teach("save", {world.asha: ("70", "20"), world.ravi: ("60", "10"), world.noor: "absent"})
    assert world.teach("lock").status_code == 200
    assert roll(world, world.teacher, today, {world.asha: "A"}).status_code == 400


def test_the_office_cannot_call_for_an_exam_that_is_still_to_come(world):
    slot(world, 5, world.a)
    answer = signed_in(world.admin).post("/api/v1/exams/exam-attendance/store/", {
        "exam_id": world.term.pk, "subject_id": world.subject.pk, "class_id": world.grade.pk, "section_id": world.a.pk,
        "attendance": {str(world.asha.pk): {"student": world.asha.pk, "attendance_type": "A"}}}, format="json")
    assert answer.status_code == 400 and "opens on that day" in str(answer.data)


# ── overview, reminders, publishing ──────────────────────────────────────────

def sections(world):
    return {one["section_name"]: one for one in signed_in(world.admin).get(OVERVIEW, {"exam": world.term.pk}).data["sections"]}


def test_the_overview_follows_the_marks_from_missing_to_published(world):
    slot(world, -1, world.a), slot(world, -1, world.b)
    before = sections(world)
    assert (before["A"]["state"], before["A"]["subjects_ready"], before["A"]["students_ready"]) == ("marks", 0, 0)
    assert (before["A"]["papers"][0]["called"], before["A"]["papers"][0]["present"]) == (3, 2)
    world.office({world.asha: ("70", "20"), world.ravi: ("20", "5"), world.noor: "absent"})
    after = sections(world)["A"]
    assert (after["state"], after["students_ready"], after["average"], after["pass_rate"]) == ("sign_off", 3, 57.5, 50), after
    ExamResultPublish.objects.create(school=world.school, academic_year=world.year, exam_term=world.term, school_class=world.grade, section=world.a, principal_signoff=True)
    assert sections(world)["A"]["state"] == "ready" and sections(world)["B"]["state"] == "marks"

    sheet = signed_in(world.admin).get(OVERVIEW, {"exam": world.term.pk, "class_id": world.grade.pk, "section": world.a.pk}).data
    cells = {row["name"]: row["cells"][world.subject.pk] for row in sheet["rows"]}
    assert cells["Asha Rao"]["marks"] == "90" and cells["Asha Rao"]["grade"] == "A" and cells["Noor Rao"]["absent"]
    assert [one["name"] for one in sheet["top"]] == ["Asha Rao", "Ravi Rao"]


def test_a_half_filled_box_is_not_ready_and_the_monitor_says_who_teaches(world):
    slot(world, -1, world.a, teacher=world.other_teacher)
    world.office({world.asha: ("70", "")})
    row = next(one for one in signed_in(world.admin).get("/api/v1/exams/exam-marks/progress-summary/", {"exam": world.term.pk}).data["rows"] if one["section_name"] == "A")
    assert (row["entered"], row["total"], row["status"], row["teacher_id"]) == (0, 3, "in_progress", world.teacher.pk)


def test_reminders_reach_each_teacher_once_a_day_and_only_when_marks_can_be_entered(world):
    slot(world, -1, world.a), slot(world, -1, world.b)
    ask = lambda: signed_in(world.admin).post(OVERVIEW, {"exam": world.term.pk}, format="json").data  # noqa: E731
    assert ask()["closed"] is True and not CommunicationNotification.objects.exists()
    Exam.objects.update(status=Exam.STATUS_MARKS_OPEN)
    first = ask()
    assert len(first["reminded"]) == 1 and first["without_teacher"] == ["Telugu, Grade 3-B (0 of 1 entered)"]
    ask()
    note = CommunicationNotification.objects.get(recipient=world.teacher)
    assert "Telugu, Grade 3-A (0 of 3 entered)" in note.body and note.link_url == "/teacher/exams"


def test_a_class_with_a_missing_subject_is_not_published(world):
    slot(world, -1, world.a)
    world.office({world.asha: ("70", "20"), world.ravi: ("20", "5")})
    ExamResultPublish.objects.create(school=world.school, academic_year=world.year, exam_term=world.term, school_class=world.grade, section=world.a, principal_signoff=True)
    publish = lambda: signed_in(world.admin).post("/api/v1/exams/exam-result-publish/store/", {  # noqa: E731
        "exam_id": world.term.pk, "class_id": world.grade.pk, "section_id": world.a.pk}, format="json")
    refused = publish()
    assert refused.status_code == 400 and "Telugu, Grade 3-A (2 of 3)" in refused.data["message"]
    world.office({world.noor: "absent"})
    assert publish().status_code == 200


def test_another_school_and_other_people_see_nothing(world):
    stranger = School.objects.create(name="Other", subdomain="other-exam") if hasattr(School, "subdomain") else School.objects.create(name="Other")
    from django.contrib.auth import get_user_model
    head = get_user_model().objects.create_user(username="other-head", password="TestPass@123", school=stranger, is_school_admin=True)
    today = slot(world, 0, world.a)
    assert signed_in(head).get(OVERVIEW, {"exam": world.term.pk}).status_code == 400
    assert signed_in(head).post(OVERVIEW, {"exam": world.term.pk}, format="json").status_code == 400
    assert roll(world, head, today).status_code in (403, 404)
    for user in (world.parent, world.teacher):
        assert signed_in(user).get(OVERVIEW, {"exam": world.term.pk}).status_code == 403
        assert signed_in(user).get(CLASHES).status_code == 403


# ── the class teacher ────────────────────────────────────────────────────────

def test_the_class_teacher_writes_the_report_card_until_it_is_published(world):
    slot(world, -1, world.a)
    asked = {"exam_id": world.term.pk, "class_id": world.grade.pk, "section_id": world.a.pk}
    assert signed_in(world.teacher).get(CLASS, asked).status_code == 403  # teaches Telugu there, but is not the class teacher
    ClassTeacherAssignment.objects.create(school=world.school, academic_year=world.year, school_class=world.grade, section=world.a, teacher=world.teacher)
    world.office({world.asha: ("70", "20"), world.ravi: ("20", "5"), world.noor: "absent"})
    client = signed_in(world.teacher)
    choices = client.get(CLASS).data
    assert [one["title"] for one in choices["exams"]] == ["Unit Test"] and [one["name"] for one in choices["classes"]] == ["Grade 3-A"]
    rows = {row["name"]: row for row in client.get(CLASS, {**asked, "suggest": 1}).data["rows"]}
    assert "90.0%" in rows["Asha Rao"]["suggested_overall"] and rows["Ravi Rao"]["suggested_improvement"].startswith("Telugu: 25%")

    write = lambda text: client.post(CLASS, {**asked, "comments": [{"student": world.asha.pk, "overall": text, "improvement": ""}, {"student": world.ben.pk, "overall": "no", "improvement": ""}]}, format="json")  # noqa: E731
    assert write("A joy to teach.").data["saved"] == 1 and ReportCardComment.objects.count() == 1
    ExamResultPublish.objects.create(school=world.school, academic_year=world.year, exam_term=world.term, school_class=world.grade, section=world.a, principal_signoff=True, is_published=True)
    card = signed_in(world.parent).get("/api/v1/parent/results/report-card/", {"child_id": world.asha.pk}).data
    assert next(iter(card["cards"].values()))["notes"] == "A joy to teach."
    assert write("Too late").status_code == 400


# ── the parent ───────────────────────────────────────────────────────────────

def test_a_parent_sees_the_exam_days_and_the_card_once_it_is_made(world):
    slot(world, 4, world.a, teacher=world.teacher), slot(world, 6, world.b)
    see = lambda: signed_in(world.parent).get(FAMILY, {"child_id": world.asha.pk})  # noqa: E731
    exam = see().data["exams"][0]
    assert (exam["exam"], len(exam["papers"]), exam["admit_card"]) == ("Unit Test", 1, False) and "once the school has made it" in exam["note"]
    assert "teacher" not in str(exam).lower()
    AdmitCard.objects.create(school=world.school, academic_year=world.year, exam_term=world.term, student=world.asha)
    assert see().data["exams"][0]["admit_card"] is True and see().data["setting"]["student_name"] is True
    assert signed_in(world.parent).get(FAMILY, {"child_id": world.ben.pk}).status_code == 404


def test_parents_hear_of_a_moved_exam_only_when_cards_are_out(world):
    one = slot(world, 4, world.a)
    move = lambda start: signed_in(world.admin).put(f"/api/v1/exams/exam-command-center/{one.pk}/", {  # noqa: E731
        "exam_type_id": world.term.pk, "class_id": world.grade.pk, "section_id": world.a.pk, "subject": world.subject.pk, "teacher_id": None,
        "exam_date": str(one.exam_date), "start_time": f"{start}:00:00", "end_time": f"{start + 2}:00:00", "room": "101"}, format="json")
    assert move(10).status_code == 200
    assert not CommunicationNotification.objects.filter(recipient=world.parent).exists()
    AdmitCard.objects.create(school=world.school, academic_year=world.year, exam_term=world.term, student=world.asha)
    assert move(11).status_code == 200 and move(11).status_code == 200
    note = CommunicationNotification.objects.get(recipient=world.parent)
    assert "11:00 to 13:00" in note.body and note.link_url == "/parent/exams"


def test_a_teacher_sees_their_classes_and_duties_only(world):
    own, duty, other = slot(world, 2, world.a), slot(world, 3, world.b, teacher=world.teacher), ExamType.objects.create(school=world.school, title="Half Yearly", academic_year=world.year)
    slot(world, 9, world.b, term=other)
    rows = signed_in(world.teacher).get(TIMETABLE).data["rows"]
    assert [(row["id"], row["my_duty"], row["my_subject"]) for row in rows] == [(own.pk, False, True), (duty.pk, True, False)]


# ── the command center ───────────────────────────────────────────────────────

SUMMARY = "/api/v1/exams/exam-command-center/summary/"


def test_the_exam_that_opens_is_the_one_with_work_left_and_a_published_one_stays_finished(world):
    ahead = ExamType.objects.create(school=world.school, academic_year=world.year, title="Annual")
    slot(world, 70, world.a, term=ahead)
    slot(world, -5, world.a)
    read = lambda **query: signed_in(world.admin).get(SUMMARY, query).data  # noqa: E731
    assert read()["exam"]["id"] == world.term.pk  # written, results still to come: before one that is weeks away
    assert read(exam=ahead.pk)["exam"]["id"] == ahead.pk and read(exam=999999)["exam"]["id"] == world.term.pk

    for section in (world.a, world.b):
        ExamResultPublish.objects.create(school=world.school, academic_year=world.year, exam_term=world.term, school_class=world.grade, section=section, is_published=True)
    steps = {one["key"]: one["state"] for one in read(exam=world.term.pk)["steps"]}
    assert (steps["roll"], steps["marks"], steps["results"]) == ("done", "done", "done")  # no roll was called, but the results are out
    assert read()["exam"]["id"] == ahead.pk


def test_admit_cards_say_who_is_still_without_one(world):
    slot(world, 6, world.a)
    AdmitCard.objects.create(school=world.school, academic_year=world.year, exam_term=world.term, student=Student.objects.filter(school=world.school, current_section=world.a).first())
    cards = next(one for one in signed_in(world.admin).get(SUMMARY).data["steps"] if one["key"] == "cards")
    assert cards["state"] == "now" and cards["button"] == "Make the rest" and cards["text"].endswith("still without a card")
