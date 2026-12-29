"""The rules of Settings > Leave Policy and Attendance Rules, checked where they take effect."""
import datetime
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APIClient

from apps.access_control.models import Permission, Role, RolePermission, UserRole
from apps.core.models import Holiday
from apps.hr.models import LeaveRequest, LeaveType, Offboarding, Staff, StaffAttendance
from apps.settings.models import LeaveBalance, SchoolAttendancePolicy

pytestmark = pytest.mark.django_db

URL = "/api/v1/hr/leave-requests/"


def next_monday(weeks=1):
    today = timezone.localdate()
    return today + datetime.timedelta(days=7 * weeks - today.weekday())


@pytest.fixture
def sunday_off(school):
    return SchoolAttendancePolicy.objects.create(
        school=school, name="All staff", is_default=True, weekly_off_sat=False, weekly_off_sun=True,
    )


@pytest.fixture
def staff(school):
    user = get_user_model().objects.create_user(username="own_leave", email="own@example.com", password="TestPass@123", school=school)
    return Staff.objects.create(school=school, user=user, staff_no="S-1", first_name="Asha", gender="female", join_date="2020-01-01", status="active")


@pytest.fixture
def casual(school):
    return LeaveType.objects.create(school=school, name="Casual Leave", max_days_per_year=12)


@pytest.fixture
def own(staff):
    """The staff member, signed in, with just the permission to apply for leave."""
    permission, _ = Permission.objects.get_or_create(
        code="human_resource.apply_leave.view", defaults={"name": "Apply leave", "module": "human_resource"},
    )
    role = Role.objects.create(school=staff.school, name="Applies for leave")
    RolePermission.objects.create(role=role, permission=permission)
    UserRole.objects.create(user=staff.user, role=role)
    client = APIClient()
    client.force_authenticate(staff.user)
    return client


def apply(client, leave_type, start, end=None, **extra):
    return client.post(URL, {"leave_type": leave_type.id, "from_date": start, "to_date": end or start, **extra}, format="json")


def behalf(client, staff, leave_type, start, end=None, **extra):
    return client.post(f"{URL}apply-on-behalf/", {
        "staff": staff.id, "leave_type": leave_type.id, "from_date": start, "to_date": end or start, **extra,
    }, format="json")


def test_half_day_uses_half_a_day(admin_client, staff, casual):
    response = behalf(admin_client, staff, casual, next_monday(), half_day_type="AM", bypass_chain=True, approval_note="Ok")
    assert response.status_code == 201, response.data
    assert response.data["duration"] == 0.5
    assert LeaveBalance.objects.get(staff=staff).used_days == Decimal("0.5")


def test_weekly_off_and_holiday_are_not_counted(own, school, casual, sunday_off):
    monday = next_monday(2)
    Holiday.objects.create(school=school, name="Festival", date=monday + datetime.timedelta(days=1))
    response = apply(own, casual, monday - datetime.timedelta(days=2), monday + datetime.timedelta(days=2))  # Sat to Wed
    assert response.status_code == 201, response.data
    assert response.data["duration"] == 3


def test_sandwich_rule_counts_days_off_only_when_inside(own, casual, sunday_off):
    casual.sandwich_leave_enabled = True
    casual.save()
    monday = next_monday(2)
    saturday, sunday = monday - datetime.timedelta(days=2), monday - datetime.timedelta(days=1)
    assert apply(own, casual, saturday, monday).data["duration"] == 3
    LeaveRequest.objects.all().delete()
    assert apply(own, casual, saturday, sunday).data["duration"] == 1


def test_leave_only_on_days_off_is_refused(own, casual, sunday_off):
    assert apply(own, casual, next_monday(2) - datetime.timedelta(days=1)).status_code == 400


def test_eligibility_holds_for_ones_own_leave(own, casual):
    casual.applicable_gender = "male"
    casual.save()
    response = apply(own, casual, next_monday())
    assert response.status_code == 400 and "male staff" in str(response.data)


def test_past_dates(own, admin_client, staff, casual):
    past = timezone.localdate() - datetime.timedelta(days=5)
    assert apply(own, casual, past).status_code == 400
    casual.allow_backdated_leave, casual.maximum_backdated_days = True, 3
    casual.save()
    assert apply(own, casual, past).status_code == 400
    casual.maximum_backdated_days = 7
    casual.save()
    assert apply(own, casual, past).status_code == 201
    # HR records it afterwards whatever the staff rule says.
    casual.allow_backdated_leave = False
    casual.save()
    assert behalf(admin_client, staff, casual, past - datetime.timedelta(days=5), absence_type="retroactive").status_code == 201


@pytest.mark.parametrize("rule, days, half", [
    ({"minimum_leave_duration": 3}, 2, ""),
    ({"maximum_leave_duration": 2}, 3, ""),
    ({"maximum_consecutive_days": 2}, 3, ""),
    ({"allow_half_day": False}, 1, "AM"),
    ({"allow_future_leave": False}, 1, ""),
    ({"maximum_future_days": 1}, 1, ""),
    ({"minimum_notice_period": 60}, 1, ""),
    ({"max_days_per_year": 2}, 3, ""),
])
def test_limits(own, casual, rule, days, half):
    start = next_monday(2)
    end = start + datetime.timedelta(days=days - 1)
    for key, value in rule.items():
        setattr(casual, key, value)
    casual.save()
    assert apply(own, casual, start, end, half_day_type=half).status_code == 400
    LeaveType.objects.filter(pk=casual.pk).update(**{
        key: LeaveType._meta.get_field(key).default for key in rule if key != "max_days_per_year"
    } or {"max_days_per_year": 12})
    assert apply(own, casual, start, end, half_day_type=half).status_code == 201


def test_same_dates_cannot_be_booked_twice(own, casual):
    day = next_monday()
    assert apply(own, casual, day, half_day_type="AM").status_code == 201
    assert apply(own, casual, day, half_day_type="PM").status_code == 201
    assert apply(own, casual, day, half_day_type="PM").status_code == 400
    assert apply(own, casual, day).status_code == 400


def test_joining_leave_across_a_weekend(own, school, casual, sunday_off):
    sick = LeaveType.objects.create(school=school, name="Sick Leave", max_days_per_year=12, allow_leave_combination=False)
    monday = next_monday(2)
    assert apply(own, casual, monday - datetime.timedelta(days=2)).status_code == 201  # Saturday
    assert apply(own, sick, monday).status_code == 400
    assert apply(own, sick, monday + datetime.timedelta(days=1)).status_code == 201


def test_balance(own, staff, casual):
    LeaveBalance.objects.create(school=staff.school, staff=staff, leave_type=casual, year=next_monday().year, total_days=2, used_days=1)
    start, end = next_monday(), next_monday() + datetime.timedelta(days=1)
    if start.year != end.year:
        pytest.skip("Falls across New Year")
    check = {"leave_type": casual.id, "from_date": start, "to_date": end}
    answer = own.post(f"{URL}check/", check, format="json").data
    assert answer == {
        "days": 2, "unpaid_days": 1, "available_days": 1, "problem": "",
        "approvers": [{"level": 1, "role": "", "name": "School admin"}],
    }
    casual.convert_to_lop = False
    casual.save()
    response = apply(own, casual, start, end)
    assert response.status_code == 400 and "Not enough" in str(response.data)
    assert "Not enough" in own.post(f"{URL}check/", check, format="json").data["problem"]
    casual.allow_negative_balance = True
    casual.save()
    assert apply(own, casual, start, end).status_code == 201


def test_check_answers_oddly_filled_forms(own, staff, casual):
    for body in ({}, {"leave_type": "x"}, {"leave_type": casual.id, "from_date": "2026-02-31", "to_date": "z"}):
        response = own.post(f"{URL}check/", body, format="json")
        assert response.status_code == 200 and response.data["days"] is None and response.data["problem"]
    assert own.post(f"{URL}check/", {"staff": staff.id}, format="json").status_code == 403


def test_notice_period(own, staff, casual):
    Offboarding.objects.create(
        school=staff.school, staff=staff, exit_type="Resignation", last_working_day=timezone.localdate() + datetime.timedelta(days=30),
    )
    casual.allow_notice_period_leave = False
    casual.save()
    assert apply(own, casual, next_monday()).status_code == 400


def test_late_means_after_the_shift_start_and_grace(admin_client, staff, sunday_off):
    day = timezone.localdate()
    record = StaffAttendance.objects.create(school=staff.school, staff=staff, attendance_date=day, attendance_type="P", arrival_time=datetime.time(9, 15))
    summary = f"/api/v1/hr/staff-attendance/daily-summary/?date={day}"
    assert admin_client.get(summary).data["late_arrivals"] == 0
    record.arrival_time = datetime.time(9, 16)
    record.save()
    assert admin_client.get(summary).data["late_arrivals"] == 1


def test_carry_forward_years_and_expiry(admin_client, staff, casual):
    run = "/api/v1/settings/leave-carry-forward/run/"
    assert admin_client.post(run, {"from_year": 2026, "to_year": 2026}, format="json").status_code == 400
    balance = LeaveBalance(staff=staff, leave_type=casual, total_days=Decimal(10), carried_forward=Decimal(5), used_days=Decimal(2))
    assert balance.available_days == 13
    balance.carry_forward_expiry_date = timezone.localdate() - datetime.timedelta(days=1)
    assert balance.available_days == 10
