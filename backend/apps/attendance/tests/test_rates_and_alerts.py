from datetime import timedelta

import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone

from apps.attendance.models import StudentAttendance
from apps.attendance.rates import attended_percent
from apps.communication.models import CommunicationNotification
from apps.students.models import Guardian, Student

User = get_user_model()


def test_attended_percent():
    assert attended_percent(present=8, late=1, half_day=0, absent=1) == 90
    assert attended_percent(present=0, half_day=2) == 50
    assert attended_percent() is None


@pytest.fixture
def child(school, academic_year, school_class, section):
    parent = User.objects.create_user(username="absent_parent", password="TestPass@123", school=school)
    guardian = Guardian.objects.create(school=school, full_name="Parent", relation="Mother", phone="9000000000", user=parent)
    return Student.objects.create(
        school=school, admission_no="ABS-1", first_name="Asha", last_name="Rao", gender="female", status="active",
        guardian=guardian, current_class=school_class, current_section=section, academic_year=academic_year,
    )


def mark(child, day, kind):
    row, _ = StudentAttendance.objects.update_or_create(
        school=child.school, student=child, attendance_date=day,
        defaults={"attendance_type": kind, "class_id": child.current_class_id, "section_id": child.current_section_id},
    )
    return row


@pytest.mark.django_db
def test_parent_is_told_once_and_only_about_today(child, django_capture_on_commit_callbacks):
    today = timezone.localdate()
    bells = CommunicationNotification.objects.filter(recipient=child.guardian.user, title="Absent today")
    with django_capture_on_commit_callbacks(execute=True):
        mark(child, today - timedelta(days=3), "A")
        mark(child, today, "P")
    assert bells.count() == 0
    for _ in range(2):
        with django_capture_on_commit_callbacks(execute=True):
            mark(child, today, "A")
    assert bells.count() == 1
