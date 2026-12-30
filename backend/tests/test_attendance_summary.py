"""The attendance pages: real percentages, a real count of low attendance, and lists in roll number order."""
from datetime import date, timedelta

import pytest
from rest_framework.test import APIClient

from apps.attendance.models import StudentAttendance
from apps.core.models import AcademicYear, Class, Section
from apps.students.models import Student
from apps.students.roll_order import by_roll
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
TODAY = date.today()


@pytest.fixture
def room(django_user_model):
    school = School.objects.create(name="Attendance School", code="ATT")
    year = AcademicYear.objects.create(
        school=school, name="2026-27", start_date=TODAY - timedelta(days=30), end_date=TODAY + timedelta(days=300), is_current=True)
    grade = Class.objects.create(school=school, name="Grade 1")
    section = Section.objects.create(school_class=grade, name="A")
    children = [
        Student.objects.create(school=school, admission_no=f"A{roll or 'x'}", first_name=f"Child{roll}", last_name="Rao", gender="female",
                               academic_year=year, current_class=grade, current_section=section, roll_no=roll)
        for roll in ("10", "2", "", "1")
    ]
    admin = django_user_model.objects.create_user(username="att_admin", password="x12345678", school=school, is_school_admin=True)
    client = APIClient()
    client.force_authenticate(admin)
    return {"school": school, "grade": grade, "section": section, "children": children, "client": client}


def mark(room, child, day, kind):
    StudentAttendance.objects.create(
        school=room["school"], student=child, attendance_date=day, attendance_type=kind, class_id=room["grade"].pk, section_id=room["section"].pk)


def test_roll_numbers_count_up_and_missing_ones_come_last(room):
    assert list(Student.objects.order_by(*by_roll(), "id").values_list("roll_no", flat=True)) == ["1", "2", "10", ""]


def test_summary_counts_late_and_half_days_and_finds_low_attendance(room):
    ten, two, none, one = room["children"]
    for child, kinds in ((ten, "PPPP"), (two, "LPPP"), (none, "FPPP"), (one, "AAPP")):
        for back, kind in enumerate(kinds):
            mark(room, child, TODAY - timedelta(days=back), kind)
    mark(room, ten, TODAY - timedelta(days=40), "A")  # last year does not count

    answer = room["client"].get(f"/api/v1/attendance/student-attendance/daily-summary/?date={TODAY}").json()
    assert (answer["present"], answer["late"], answer["half_day"], answer["absent"], answer["unmarked"]) == (1, 1, 1, 1, 0)
    assert answer["present_pct"] == 62  # present, late and half of the half day, out of four
    assert answer["rte_at_risk"] == 1  # only the child who came on two of four days
