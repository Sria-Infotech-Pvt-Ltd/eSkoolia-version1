"""Holidays and weekly offs on the attendance pages: students and staff each have their own calendar."""
from datetime import date, time

import pytest
from rest_framework.test import APIClient

from apps.access_control.models import Role
from apps.attendance.absence import school_day
from apps.core.models import AcademicYear, Class, Holiday, LevelScheduleConfig
from apps.settings.models import SchoolAttendancePolicy, StaffHolidayExclusion
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
STUDENTS, STAFF = "/api/v1/attendance/days-off/", "/api/v1/hr/staff-attendance/days-off/"
WEEK = {"from": "2026-12-21", "to": "2026-12-27"}  # Monday to Sunday


@pytest.fixture
def place(django_user_model):
    school = School.objects.create(name="Calendar School", code="CAL")
    year = AcademicYear.objects.create(school=school, name="2026-27", start_date=date(2026, 4, 1), end_date=date(2027, 3, 31), is_current=True)
    lkg = Class.objects.create(school=school, name="LKG", numeric_order=2)
    five = Class.objects.create(school=school, name="Grade 5", numeric_order=8)
    admin = django_user_model.objects.create_user(username="cal_admin", password="x12345678", school=school, is_school_admin=True)
    client = APIClient()
    client.force_authenticate(admin)
    return {"school": school, "year": year, "lkg": lkg, "five": five, "client": client}


def ask(place, url, **more):
    answer = place["client"].get(url, {**WEEK, **more})
    assert answer.status_code == 200, answer.data
    return {day: off["name"] for day, off in answer.json()["days"].items()}


def week_of(place, grade, days):
    LevelScheduleConfig.objects.create(
        school=place["school"], academic_year=place["year"], level_group=grade.level, start_time=time(9), end_time=time(15),
        period_duration_minutes=40, periods_per_day=8, working_days=days)


def test_a_new_school_has_sunday_off(place):
    assert ask(place, STUDENTS) == {"2026-12-27": "Weekly off"}


def test_each_class_follows_its_own_working_days(place):
    week_of(place, place["lkg"], ["mon", "tue", "wed", "thu", "fri"])
    week_of(place, place["five"], ["mon", "tue", "wed", "thu", "fri", "sat"])
    assert list(ask(place, STUDENTS, class_id=place["lkg"].pk)) == ["2026-12-26", "2026-12-27"]
    assert list(ask(place, STUDENTS, class_id=place["five"].pk)) == ["2026-12-27"]
    assert list(ask(place, STUDENTS)) == ["2026-12-27"]  # some class works on Saturday, so the school is open
    offs = place["client"].get(STUDENTS, WEEK).json()["week_offs"]
    assert offs == {str(place["lkg"].pk): [5, 6], str(place["five"].pk): [6]}
    saturday = date(2026, 12, 26)
    assert not school_day(place["school"].pk, saturday, place["lkg"]) and school_day(place["school"].pk, saturday, place["five"])


def test_students_and_staff_have_their_own_holidays(place):
    school = place["school"]

    def make(name, day, **more):
        return Holiday.objects.create(school=school, name=name, date=day, **more)

    make("Christmas", date(2026, 12, 25))
    make("Staff Day", date(2026, 12, 22), audience=Holiday.AUDIENCE_STAFF_ONLY)
    students_only = make("Exam Break", date(2026, 12, 23), end_date=date(2026, 12, 24))
    StaffHolidayExclusion.objects.create(school=school, holiday=students_only)
    make("Sports Week", date(2026, 12, 21), is_day_off=False)
    make("Optional Feast", date(2026, 12, 21), is_optional=True)
    SchoolAttendancePolicy.objects.create(school=school, name="All staff", is_default=True, weekly_off_sat=False)

    assert ask(place, STUDENTS) == {
        "2026-12-23": "Exam Break", "2026-12-24": "Exam Break", "2026-12-25": "Christmas", "2026-12-27": "Weekly off"}
    assert ask(place, STAFF) == {"2026-12-22": "Staff Day", "2026-12-25": "Christmas", "2026-12-27": "Weekly off"}


def test_a_role_with_its_own_rules_has_its_own_weekly_off(place):
    school = place["school"]
    SchoolAttendancePolicy.objects.create(school=school, name="All staff", is_default=True, weekly_off_sat=False)
    guards = Role.objects.create(school=school, name="Guard")
    rules = SchoolAttendancePolicy.objects.create(school=school, name="Guards", weekly_off_sat=False, weekly_off_sun=False, weekly_off_wed=True)
    rules.applies_to_roles.add(guards)
    assert place["client"].get(STAFF, WEEK).json()["week_offs"] == {"usual": [6], str(guards.pk): [2]}


def test_another_schools_calendar_is_never_shown(place):
    other = School.objects.create(name="Other School", code="OTH")
    Holiday.objects.create(school=other, name="Founders Day", date=date(2026, 12, 22))
    grade = Class.objects.create(school=other, name="Grade 1", numeric_order=4)
    assert "2026-12-22" not in ask(place, STUDENTS) and "2026-12-22" not in ask(place, STAFF)
    assert place["client"].get(STUDENTS, {**WEEK, "class_id": grade.pk}).status_code == 404


@pytest.mark.parametrize("asked", [{}, {"from": "2026-02-30", "to": "2026-03-01"}, {"from": "2026-01-01", "to": "2026-12-31"}, {"from": "2026-12-27", "to": "2026-12-21"}])
def test_wrong_dates_are_explained(place, asked):
    assert place["client"].get(STUDENTS, asked).status_code == 400
