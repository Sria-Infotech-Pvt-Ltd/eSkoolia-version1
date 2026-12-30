"""An absent or late mark needs a reason, keeps it, and lets it be changed later."""
from datetime import date, time, timedelta

import pytest

from apps.attendance.models import AbsenceReport, StudentAttendance
from apps.attendance.reasons import most_common, readable, reason_of
from apps.core.models import AcademicYear
from apps.fees.services import school_today
from apps.hr.models import StaffAttendance
from apps.settings.models import SchoolAttendancePolicy
from tests.test_partway_refusals import store
from tests.test_sick_bay import Place
from tests.test_staff_on_leave import DAY, Place as StaffPlace

pytestmark = pytest.mark.django_db
STAFF_STORE = "/api/v1/hr/staff-attendance/bulk-store/"
CHATBOT = "/api/v1/attendance/student-attendance/chatbot-mark/"


@pytest.fixture
def one():
    place = Place("ONE")
    place.year = AcademicYear.objects.create(school=place.school, name="Y", start_date=date(2026, 4, 1), end_date=date(2027, 3, 31), is_current=True)
    return place


@pytest.fixture
def office(django_user_model):
    return StaffPlace(django_user_model, "ONE")


def register(place):
    return StudentAttendance.objects.get(student=place.kid)


def staff_rows(place, *rows):
    return place.client.post(STAFF_STORE, {"rows": [{"attendance_date": str(DAY), **row} for row in rows]}, format="json")


def test_the_reason_and_the_notes_after_it_are_told_apart():
    assert reason_of("Fever|||Called the mother") == "Fever" and reason_of(None) == ""
    assert readable("Fever|||Called the mother") == "Fever; Called the mother"
    assert most_common(["Fever", "fever |||x", "", "Bus delay"]) == [{"reason": "Fever", "count": 2}, {"reason": "Bus delay", "count": 1}]


@pytest.mark.parametrize("mark", ["A", "L"])
def test_a_student_is_not_marked_absent_or_late_without_a_reason(one, mark):
    assert store(one, attendance="P").status_code == 200
    for note in ({}, {"note": "  "}):
        answer = store(one, attendance=mark, **note)
        assert answer.status_code == 400 and "Give a reason why" in answer.data["message"]
    assert register(one).attendance_type == "P"
    assert store(one, attendance=mark, note="Overslept").status_code == 200
    assert (register(one).attendance_type, register(one).notes) == (mark, "Overslept")


def test_the_reason_can_be_changed_but_not_emptied(one):
    store(one, attendance="A", note="No intimation")
    assert store(one, attendance="A", note="Fever|||Doctor's note seen").status_code == 200
    assert register(one).notes == "Fever|||Doctor's note seen"
    assert store(one, note="").status_code == 400
    assert store(one, attendance="P", note="").status_code == 200
    assert register(one).notes == ""


def test_an_old_day_without_a_reason_can_still_be_saved(one):
    StudentAttendance.objects.create(
        school=one.school, academic_year=one.year, student=one.kid, attendance_date=school_today(), attendance_type="L")
    assert store(one, attendance="L").status_code == 200
    assert store(one, attendance="A").status_code == 400  # a new mark


def test_what_the_parent_reported_is_the_reason(one):
    AbsenceReport.objects.create(school=one.school, student=one.kid, reason="sick", from_date=school_today(), to_date=school_today())
    assert store(one, attendance="A").status_code == 200
    assert register(one).notes.startswith("Reported by parent")


def test_the_assistant_asks_for_a_reason_too(one):
    body = {"student_id": one.kid.pk, "attendance_type": "A"}
    assert one.api.post(CHATBOT, body, format="json").status_code == 400
    assert one.api.post(CHATBOT, {**body, "notes": "Fever"}, format="json").status_code == 201


def test_staff_need_a_reason_and_one_refused_row_saves_nothing(office):
    asha, bala = office.person("asha", "PRT Teacher"), office.person("bala", "Bus Driver")
    answer = staff_rows(office, {"staff": asha.pk, "attendance_type": "P"}, {"staff": bala.pk, "attendance_type": "A"})
    assert answer.status_code == 400 and "bala X is absent" in str(answer.json())
    assert not StaffAttendance.objects.exists()
    assert staff_rows(office, {"staff": bala.pk, "attendance_type": "A", "note": "Fever"}).status_code == 200
    assert staff_rows(office, {"staff": bala.pk, "attendance_type": "A", "note": "Dengue"}).status_code == 200
    assert StaffAttendance.objects.get(staff=bala).note == "Dengue"
    assert office.summary()["absent_with_reason"] == 1


def test_staff_who_come_after_the_grace_time_need_a_reason(office):
    SchoolAttendancePolicy.objects.create(
        school=office.school, name="Usual", shift_start=time(9), shift_end=time(16), grace_period_minutes=10, is_default=True, is_active=True)
    asha = office.person("asha", "PRT Teacher")
    assert office.summary()["late_after"] == {"usual": "09:10", "roles": {}}
    row = {"staff": asha.pk, "attendance_type": "P", "sign_in_time": "09:11", "arrival_time": "09:11"}
    assert staff_rows(office, row).status_code == 400
    assert staff_rows(office, {**row, "sign_in_time": "09:10", "arrival_time": "09:10"}).status_code == 200
    assert staff_rows(office, {**row, "note": "Bus broke down"}).status_code == 200
    assert office.summary()["late_arrivals"] == 1


def test_a_staff_mark_can_be_taken_back_and_only_in_the_own_school(office, django_user_model):
    asha, other = office.person("asha", "PRT Teacher"), StaffPlace(django_user_model, "TWO")
    theirs = other.person("zoya", "PRT Teacher")
    StaffAttendance.objects.create(school=other.school, staff=theirs, attendance_date=DAY)
    office.mark(asha, "A")
    assert staff_rows(office, {"staff": asha.pk, "clear": True}, {"staff": theirs.pk, "clear": True}).status_code == 200
    assert list(StaffAttendance.objects.values_list("staff", flat=True)) == [theirs.pk]
    assert staff_rows(office, {"staff": theirs.pk, "attendance_type": "P"}).status_code == 400
