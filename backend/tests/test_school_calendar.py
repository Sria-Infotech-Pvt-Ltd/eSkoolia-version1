"""The school calendar: days off, events on working days, who sees them, reminders and fees due."""
from datetime import date, time, timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.attendance.holiday_utils import get_calendar_holiday
from apps.communication.broadcast import remind_about_events
from apps.communication.models import BroadcastMessage, CommunicationNotification
from apps.core.models import AcademicYear, Class, Holiday, Section
from apps.students.models import Guardian, Student

pytestmark = pytest.mark.django_db
URL, FEED = "/api/v1/core/holidays/", "/api/v1/core/academic-calendar/"


@pytest.fixture
def people(school, django_user_model):
    from apps.access_control.models import Role, UserRole

    year = AcademicYear.objects.create(school=school, name="2026-27", start_date=date(2026, 4, 1), end_date=date(2027, 3, 31), is_current=True)
    grades = [Class.objects.create(school=school, name=name) for name in ("Grade 5", "Grade 6")]
    parent_role = Role.objects.create(school=school, name="Parent", portal_type="parent")
    parents, children = [], []
    for n, grade in enumerate(grades):
        user = django_user_model.objects.create_user(f"parent{n}", password="x12345678", school=school)
        UserRole.objects.create(user=user, role=parent_role)
        guardian = Guardian.objects.create(school=school, full_name=f"Parent {n}", phone=f"900000000{n}", user=user)
        section = Section.objects.create(school_class=grade, name="A")
        children.append(Student.objects.create(
            school=school, admission_no=f"C{n}", first_name=f"Child{n}", current_class=grade, current_section=section, academic_year=year,
            guardian=guardian, date_of_birth=date(2016, 1, 1), gender="female", status="active"))
        parents.append(user)
    admin = django_user_model.objects.create_superuser("cal-admin", password="x12345678", school=school)
    return {"admin": admin, "parents": parents, "children": children, "grades": grades, "year": year}


def client_for(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


def feed(user, child=None, start="2026-06-01", end="2027-03-31"):
    answer = client_for(user).get(FEED, {"from": start, "to": end, **({"child_id": child.id} if child else {})})
    assert answer.status_code == 200, answer.data
    return answer.data


def test_an_event_on_a_working_day_does_not_stop_attendance(people, school):
    client = client_for(people["admin"])
    week = client.post(URL, {"name": "Sports Week", "date": "2026-12-07", "end_date": "2026-12-11", "holiday_type": "school", "is_day_off": False,
                             "category": "Sports", "start_time": "09:00", "end_time": "12:30", "description": "Bring sports shoes"}, format="json")
    assert week.status_code == 201, week.data
    assert get_calendar_holiday(school.id, date(2026, 12, 8)) is None and get_calendar_holiday(school.id, date(2026, 12, 8), staff=True) is None
    client.post(URL, {"name": "Founders Day", "date": "2026-12-14", "holiday_type": "school"}, format="json")
    assert get_calendar_holiday(school.id, date(2026, 12, 14)).name == "Founders Day"

    shown = {i["title"]: i for i in feed(people["parents"][0], people["children"][0])}
    assert shown["Sports Week"]["kind"] == "event" and shown["Sports Week"]["no_school"] is False
    assert shown["Sports Week"]["detail"] == "09:00 AM to 12:30 PM. Bring sports shoes"
    assert shown["Founders Day"]["no_school"] is True
    assert client.get(f"{URL}categories/").data == ["Sports"]
    names = [row["name"] for row in client.get("/api/v1/settings/staff-holiday-calendar/").data["results"]]
    assert names == ["Founders Day"]


def test_a_class_event_reaches_only_those_parents(people):
    client = client_for(people["admin"])
    trip = {"name": "Museum Trip", "date": "2026-12-09", "holiday_type": "school", "is_day_off": False, "classes": [people["grades"][0].id], "tell": ["push"]}
    saved = client.post(URL, trip, format="json")
    assert saved.status_code == 201, saved.data
    assert "tell" not in saved.data["data"] and saved.data["data"]["classes"] == [people["grades"][0].id]
    first, second = people["parents"]
    assert [i["title"] for i in feed(first, people["children"][0])] == ["Museum Trip"] and feed(second, people["children"][1]) == []
    told = CommunicationNotification.objects.get()
    assert told.recipient == first and "Museum Trip" in told.body and "9 December 2026" in told.body and "For Grade 5" in told.body
    # Someone else's child is never shown.
    assert "Museum Trip" not in [i["title"] for i in feed(second, people["children"][0])]


@pytest.mark.parametrize("change, field", [
    ({"is_day_off": True}, "classes"), ({"end_time": "08:00", "start_time": "09:00"}, "end_time"), ({"end_time": "08:00"}, "start_time"),
    ({"end_date": "2026-12-01"}, "end_date"), ({"tell": ["sms"]}, "tell"), ({"remind_days": 90}, "remind_days"),
])
def test_what_cannot_be_right_is_refused(people, change, field):
    body = {"name": "Museum Trip", "date": "2026-12-09", "holiday_type": "school", "is_day_off": False, "classes": [people["grades"][0].id], **change}
    answer = client_for(people["admin"]).post(URL, body, format="json")
    assert answer.status_code == 400 and field in answer.data["errors"] and not Holiday.objects.exists()


def test_other_schools_classes_are_refused_and_staff_entries_stay_with_staff(people):
    from apps.tenancy.models import School

    elsewhere = Class.objects.create(school=School.objects.create(name="Elsewhere", code="ELS"), name="Grade 1")
    client = client_for(people["admin"])
    body = {"name": "Trip", "date": "2026-12-09", "holiday_type": "school", "is_day_off": False}
    assert client.post(URL, {**body, "classes": [elsewhere.id]}, format="json").status_code == 400
    assert client.post(URL, {**body, "name": "Staff training", "audience": "staff_only"}, format="json").status_code == 201
    parent = people["parents"][0]
    assert feed(parent, people["children"][0]) == [] and client_for(parent).get(URL).data["count"] == 0
    assert client_for(parent).post(URL, body, format="json").status_code == 403
    assert [i["title"] for i in feed(people["admin"])] == ["Staff training"]


def test_a_reminder_goes_out_once_even_after_a_missed_day(people, school):
    today = date(2026, 12, 5)
    event = Holiday.objects.create(school=school, name="Olympiad", date=today + timedelta(days=2), is_day_off=False, holiday_type="school", remind_days=3, start_time=time(9))
    Holiday.objects.create(school=school, name="Later", date=today + timedelta(days=9), is_day_off=False, remind_days=3)
    Holiday.objects.create(school=school, name="Over", date=today - timedelta(days=1), is_day_off=False, remind_days=3)
    assert remind_about_events(today) == 1 and remind_about_events(today) == 0
    assert BroadcastMessage.objects.get().message.startswith("Reminder: Olympiad\n7 December 2026, 09:00 AM")
    assert set(CommunicationNotification.objects.values_list("recipient_id", flat=True)) == {u.id for u in people["parents"]}
    # Moved to another day: the families hear about it again.
    client_for(people["admin"]).patch(f"{URL}{event.id}/", {"date": "2026-12-20"}, format="json")
    assert remind_about_events(date(2026, 12, 18)) == 1


def test_fees_due_are_on_the_parents_calendar_until_they_are_paid(people, school):
    from decimal import Decimal
    from apps.fees.models import FeeAssignment, FeesGroup, FeesType, Payment

    child, admin = people["children"][0], people["admin"]
    group = FeesGroup.objects.create(academic_year=people["year"], name="Term", created_by=admin)
    tuition = FeesType.objects.create(academic_year=people["year"], fees_group=group, gl_code="4001-TUITION", name="Tuition", amount=5000, created_by=admin)
    fee = FeeAssignment.objects.create(academic_year=people["year"], student=child, fees_type=tuition, amount=Decimal("5000"), due_date=date(2026, 12, 10), created_by=admin)
    due = feed(people["parents"][0], child)
    assert [(i["kind"], i["detail"]) for i in due] == [("fee", "Tuition (December 2026): \u20b95,000.00")]
    Payment.objects.create(assignment=fee, student=child, amount_paid=Decimal("5000"), status="posted", collected_by=admin, paid_at=timezone.now(), method="cash")
    assert feed(people["parents"][0], child) == []
