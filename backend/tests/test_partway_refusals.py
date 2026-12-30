"""A refused save must leave what was already stored exactly as it was."""
from datetime import date, time

import pytest

from apps.attendance.models import StudentAttendance
from apps.core.models import AcademicYear, Subject
from apps.fees.services import school_today
from apps.exams.models import ExamRoutine, ExamType
from apps.fees.models import TermSettings
from tests.test_sick_bay import Place

pytestmark = pytest.mark.django_db
STORE = "/api/v1/attendance/student-attendance/store/"


@pytest.fixture
def one():
    place = Place("ONE")
    place.year = AcademicYear.objects.create(school=place.school, name="Y", start_date=date(2026, 4, 1), end_date=date(2027, 3, 31), is_current=True)
    return place


def store(place, **maps):
    kid = str(place.kid.pk)
    body = {name: {kid: value} for name, value in maps.items()}
    return place.api.post(STORE, {"date": str(school_today()), "id": [place.kid.pk], "class_id": place.kid.current_class_id,
                                  "section_id": place.kid.current_section_id, **body}, format="json")


def test_attendance_survives_a_refused_change(one):
    assert store(one, attendance="P", sign_in_time="08:40").status_code == 200
    assert store(one, sign_out_time="late").status_code == 400
    assert store(one, attendance="Z").status_code == 400
    assert store(one, note="x" * 1001).status_code == 400
    row = StudentAttendance.objects.get(student=one.kid)
    assert (row.attendance_type, row.sign_in_time) == ("P", time(8, 40))


def test_a_mark_can_be_taken_back(one):
    assert store(one, attendance="A", note="Fever").status_code == 200
    assert store(one, attendance="").status_code == 200
    assert not StudentAttendance.objects.filter(student=one.kid).exists()


def test_lunch_for_an_unmarked_child_is_not_silently_dropped(one):
    answer = store(one, lunch=True)
    assert answer.status_code == 400 and "Mark attendance first" in answer.data["message"]


def test_exam_timetable_survives_a_refused_change(one):
    subject = Subject.objects.create(school=one.school, name="Maths", code="M")
    exam = ExamType.objects.create(school=one.school, title="Term 1", academic_year=one.year)
    kept = ExamRoutine.objects.create(school=one.school, exam_term=exam, school_class=one.kid.current_class, subject=subject,
                                      exam_date=date(2026, 9, 1), start_time=time(9), end_time=time(10))
    row = {"subject": 999999, "date": "2026-09-02", "start_time": "09:00", "end_time": "10:00"}
    url = "/api/v1/exams/exam-schedule/store/"
    answer = one.api.post(url, {"class_id": one.kid.current_class_id, "exam_type_id": exam.pk, "routine": [row]}, format="json")
    assert answer.status_code == 400, answer.data
    assert ExamRoutine.objects.filter(pk=kept.pk).exists()


def test_fee_terms_are_saved_together_or_not_at_all(one):
    good = {"academic_year": one.year.pk, "term_number": 1, "term_name": "One", "start_date": "2026-04-01", "end_date": "2026-08-31",
            "default_due_date": "2026-05-01"}
    answer = one.api.post("/api/v1/fees/term-settings/", [good, {**good, "term_number": 2, "start_date": "never"}], format="json")
    assert answer.status_code == 400, answer.data
    assert not TermSettings.objects.exists()
