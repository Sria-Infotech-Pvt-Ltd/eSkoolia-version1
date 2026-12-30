"""The exam timetable drafted by the system: it keeps clear of everything the office would otherwise have to remember."""
from datetime import date, time, timedelta

import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone

from apps.access_control.models import UserRole
from apps.core.models import Class, ClassRoom, Holiday, Section, Subject
from apps.exams import clashes
from apps.exams.models import AdmitCard, ExamFeeGate, ExamRoutine, ExamSetup, ExamType
from apps.hr.models import LeaveRequest, LeaveType, Staff
from apps.students.models import Student
from apps.tenancy.models import School

from .test_exam_marks import World, signed_in

pytestmark = pytest.mark.django_db
DRAFT, CARDS, SEATS = "/api/v1/exams/exam-schedule/draft/", "/api/v1/exams/exam-plan/admit-card/make-all/", "/api/v1/exams/exam-schedule/seating/"


def monday():
    today = timezone.localdate()
    return today + timedelta(days=7 - today.weekday())


class Plan(World):
    """Two classes, three subjects, one exam that is set up for all of them."""

    def __init__(self, school):
        super().__init__(school)
        self.exam = ExamType.objects.create(school=school, title="Annual", academic_year=self.year)
        self.senior = Class.objects.create(school=school, name="Grade 4", numeric_order=7)
        self.c = Section.objects.create(school_class=self.senior, name="A")
        self.maths, self.hindi = (Subject.objects.create(school=school, name=name, code=name[:3]) for name in ("Maths", "Hindi"))
        for grade, section in ((self.grade, self.a), (self.grade, self.b), (self.senior, self.c)):
            for subject in (self.subject, self.maths, self.hindi):
                ExamSetup.objects.create(school=school, academic_year=self.year, exam_term=self.exam, school_class=grade, section=section, subject=subject, exam_title="Written", exam_mark=100)
        self.rooms = [ClassRoom.objects.create(school=school, room_no=str(n), capacity=40, section=section) for n, section in ((101, self.a), (102, self.b), (103, self.c))]

    def ask(self, user=None, **more):
        body = {"exam": self.exam.pk, "first": monday().isoformat(), "rest": 0, "groups": [{"class_ids": [self.grade.pk, self.senior.pk], "start": "09:00", "end": "11:00"}], **more}
        return signed_in(user or self.admin).post(DRAFT, body, format="json")


@pytest.fixture
def world(school):
    return Plan(school)


def days(answer, name=None):
    return sorted({one["date"] for one in answer.data["papers"] if name in (None, one["class_name"])})


def test_every_subject_gets_its_day_and_the_saved_timetable_has_no_clash(world):
    shown = world.ask()
    assert shown.status_code == 200, shown.data
    assert len(shown.data["papers"]) == 9 and not ExamRoutine.objects.filter(exam_term=world.exam).exists()  # only a draft
    assert days(shown) == [(monday() + timedelta(days=n)).isoformat() for n in range(3)]
    assert {one["section_id"]: one["room"] for one in shown.data["papers"]} == {world.a.pk: "101", world.b.pk: "102", world.c.pk: "103"}  # their own classrooms
    stored = world.ask(save=True, token=shown.data["token"])
    assert stored.status_code == 200 and stored.data["saved"] == 9
    assert clashes.find(world.school.pk, exam_term_id=world.exam.pk) == []
    for slot in ExamRoutine.objects.filter(exam_term=world.exam):
        slot.clean()  # the same rules a single slot has to meet
    assert world.ask().data["papers"] == []  # nothing is left to plan


def test_holidays_events_rest_days_and_the_chosen_order_are_kept(world):
    Holiday.objects.create(school=world.school, name="Diwali", date=monday() + timedelta(days=1))
    sports = Holiday.objects.create(school=world.school, name="Sports Day", date=monday() + timedelta(days=2), is_day_off=False)
    Holiday.objects.create(school=world.school, name="Teacher workshop", date=monday() + timedelta(days=3), audience="staff_only")
    answer = world.ask(order=[world.hindi.pk, world.maths.pk])
    assert days(answer) == [(monday() + timedelta(days=n)).isoformat() for n in (0, 4, 5)]
    assert [one["subject"] for one in answer.data["papers"] if one["section_id"] == world.a.pk] == ["Hindi", "Maths", "Telugu"]
    assert [(one["why"], one["can_use"]) for one in answer.data["skipped"]] == [("Diwali", False), ("Sports Day", True), ("Teacher workshop", True)]
    used = world.ask(use=[(monday() + timedelta(days=n)).isoformat() for n in (1, 2)])
    assert days(used)[1] == (monday() + timedelta(days=2)).isoformat()  # the event may be used, the holiday may not
    sports.classes.add(world.senior)
    only = world.ask()
    assert (monday() + timedelta(days=2)).isoformat() in days(only, "Grade 3") and (monday() + timedelta(days=2)).isoformat() not in days(only, "Grade 4")
    Holiday.objects.create(school=world.school, name="Reading Week", date=monday(), end_date=monday() + timedelta(days=5), is_day_off=False)
    assert days(world.ask()) == days(only)  # a theme week does not stop an exam
    assert days(world.ask(rest=1), "Grade 3") == [(monday() + timedelta(days=n)).isoformat() for n in (0, 2, 4)]


def test_sundays_are_free_and_small_rooms_are_not_used(world):
    ClassRoom.objects.filter(school=world.school).exclude(room_no="103").delete()
    ClassRoom.objects.filter(room_no="103").update(capacity=1)
    Student.objects.create(school=world.school, admission_no="M9", first_name="Mina", current_class=world.senior, current_section=world.c)
    Student.objects.create(school=world.school, admission_no="M10", first_name="Mia", current_class=world.senior, current_section=world.c)
    answer = world.ask(first=(monday() + timedelta(days=5)).isoformat())
    assert all(date.fromisoformat(one).weekday() != 6 for one in days(answer))
    assert all(not one["room"] for one in answer.data["papers"] if one["section_id"] == world.c.pk)
    assert any("no free room" in one for one in answer.data["problems"])


def test_invigilators_are_free_present_and_shared(world):
    def teacher(name):
        user = get_user_model().objects.create_user(username=name, password="TestPass@123", school=world.school, first_name=name)
        UserRole.objects.create(user=user, role=world.teacher.user_roles.get().role)
        return user, Staff.objects.create(school=world.school, user=user, staff_no=name, first_name=name, join_date="2020-01-01")
    ravi, staff = teacher("Ravi")
    teacher("Sita"), teacher("Uma"), teacher("Zoya")
    kind = LeaveType.objects.create(school=world.school, name="Casual", max_days_per_year=12)
    LeaveRequest.objects.create(school=world.school, staff=staff, leave_type=kind, from_date=monday(), to_date=monday(), status=LeaveRequest.STATUS_APPROVED, reason="x")
    papers = world.ask().data["papers"]
    first = [one for one in papers if one["date"] == monday().isoformat()]
    assert ravi.pk not in {one["teacher_id"] for one in first}
    for one_day in days(world.ask()):
        on = [one["teacher_id"] for one in papers if one["date"] == one_day]
        assert None not in on and len(set(on)) == len(on)  # nobody is in two rooms
    per_person = [sum(one["teacher_id"] == pk for one in papers) for pk in {one["teacher_id"] for one in papers}]
    assert max(per_person) - min(per_person) <= 1


def test_drafting_again_moves_the_same_exams_and_a_stale_draft_is_refused(world):
    shown = world.ask()
    world.ask(save=True, token=shown.data["token"])
    before = set(ExamRoutine.objects.filter(exam_term=world.exam).values_list("pk", flat=True))
    later = world.ask(first=(monday() + timedelta(days=14)).isoformat(), again=True)
    assert len(later.data["papers"]) == 9 and days(later)[0] == (monday() + timedelta(days=14)).isoformat()
    assert world.ask(first=(monday() + timedelta(days=14)).isoformat(), again=True, save=True, token="old").status_code == 400
    assert world.ask(first=(monday() + timedelta(days=14)).isoformat(), again=True, save=True, token=later.data["token"]).data["moved"] == 9
    assert set(ExamRoutine.objects.filter(exam_term=world.exam).values_list("pk", flat=True)) == before


def test_an_exam_of_another_kind_is_kept_clear_of(world):
    ExamRoutine.objects.create(school=world.school, academic_year=world.year, exam_term=world.term, school_class=world.grade, section=world.a, subject=world.subject,
                               exam_date=monday(), start_time=time(9), end_time=time(10), room="103")
    papers = world.ask().data["papers"]
    assert not [one for one in papers if one["date"] == monday().isoformat() and (one["class_name"] == "Grade 3" or one["room"] == "103")]


def test_wrong_wishes_other_schools_and_people_without_the_right_are_refused(world):
    group = {"class_ids": [world.grade.pk], "start": "09:00", "end": "11:00"}
    for more in ({"first": "x"}, {"first": timezone.localdate().isoformat()}, {"groups": []}, {"groups": [group, group]}, {"groups": [{**group, "end": "08:00"}]}, {"groups": "x"}, {"groups": [{**group, "class_ids": [999]}]}, {"exam": 999}):
        assert world.ask(**more).status_code == 400, more
    head = get_user_model().objects.create_user(username="o", password="TestPass@123", school=School.objects.create(name="Other"), is_school_admin=True)
    assert world.ask(user=head).status_code == 400
    assert world.ask(user=world.teacher).status_code == 403 and world.ask(user=world.parent).status_code == 403


def test_admit_cards_for_everybody_at_once(world):
    assert "timetable first" in str(signed_in(world.admin).post(CARDS, {"exam": world.exam.pk}, format="json").data)
    world.ask(save=True, token=world.ask().data["token"])
    everybody = Student.objects.filter(school=world.school, is_active=True, current_section__in=[world.a, world.b, world.c]).count()
    made = signed_in(world.admin).post(CARDS, {"exam": world.exam.pk}, format="json")
    assert made.status_code == 200 and made.data == {"made": everybody, "already": 0, "held_back": 0, "without_days": 0}
    assert signed_in(world.admin).post(CARDS, {"exam": world.exam.pk}, format="json").data == {"made": 0, "already": everybody, "held_back": 0, "without_days": 0}
    assert signed_in(world.teacher).post(CARDS, {"exam": world.exam.pk}, format="json").status_code == 403


def test_unpaid_fees_hold_a_card_back_and_say_so(world, monkeypatch):
    ExamFeeGate.objects.create(school=world.school, is_enabled=True)
    monkeypatch.setattr("apps.fees.services.FeeService.student_balance", staticmethod(lambda student: 500 if student.pk == world.asha.pk else 0))
    world.ask(save=True, token=world.ask().data["token"])
    made = signed_in(world.admin).post(CARDS, {"exam": world.exam.pk}, format="json").data
    assert made["held_back"] == 1 and not AdmitCard.objects.filter(student=world.asha).exists()


def test_neighbours_in_a_shared_hall_write_different_papers(world):
    for n in range(3):
        Student.objects.create(school=world.school, admission_no=f"H{n}", first_name=f"H{n}", roll_no=str(n + 1), current_class=world.senior, current_section=world.c)
    for section, grade, subject in ((world.a, world.grade, world.subject), (world.c, world.senior, world.maths)):
        ExamRoutine.objects.create(school=world.school, academic_year=world.year, exam_term=world.exam, school_class=grade, section=section, subject=subject, exam_date=monday(),
                                   start_time=time(9), end_time=time(11), room="EXAM-HALL")
    rooms = signed_in(world.admin).get(SEATS, {"exam": world.exam.pk, "date": monday().isoformat()}).data
    assert len(rooms) == 1 and [one["seat"] for one in rooms[0]["seats"]] == list(range(1, len(rooms[0]["seats"]) + 1))
    assert rooms[0]["seats"][0]["subject"] != rooms[0]["seats"][1]["subject"]
    assert signed_in(world.admin).get(SEATS, {"exam": world.exam.pk, "date": "x"}).status_code == 400
