"""Applies the rules of Settings > Leave Policy to a leave request.

Everything here answers in words a staff member can act on, because the text
goes straight to the person filing the leave.
"""
from datetime import timedelta
from decimal import Decimal

from django.db.models import Q
from django.utils import timezone
from rest_framework import serializers

from .holiday_utils import compute_leave_days, compute_leave_days_by_year, is_day_off
from .models import LeaveRequest, LeaveType, Offboarding

# How far back HR may file leave for someone else.
ON_BEHALF_BACKDATE_LIMIT = 365


def _plural(count, word="day"):
    count = Decimal(str(count)).normalize()
    return f"{count:f} {word}" if count == 1 else f"{count:f} {word}s"


def entitled_days(staff, leave_type):
    """Days a year this staff member gets: the number set for their role, else
    the leave type's own. None when neither is set."""
    from apps.core.models import AcademicYear
    from apps.settings.leave_seed import resolve_entitlements_for_staff

    years = AcademicYear.objects.filter(school_id=staff.school_id)
    academic_year = years.filter(is_current=True).first() or years.filter(is_active=True).order_by("-start_date").first()
    days = resolve_entitlements_for_staff(staff.school_id, academic_year, staff.role_id).get(leave_type.id)
    return leave_type.max_days_per_year or None if days is None else days


def available_balance(staff, leave_type, year, exclude_request_id=None):
    """Days still free in this year, with requests awaiting approval already
    taken off. None when the school has set no yearly number for this type."""
    from apps.settings.models import LeaveBalance

    balance = LeaveBalance.objects.filter(staff=staff, leave_type=leave_type, year=year).first()
    if balance and balance.total_days:
        available = balance.available_days
    else:
        entitled = entitled_days(staff, leave_type)
        if not entitled:
            return None
        available = Decimal(str(entitled))
        if balance:
            available += balance.carried_forward - balance.used_days

    waiting = LeaveRequest.objects.filter(
        staff=staff, leave_type=leave_type, status=LeaveRequest.STATUS_PENDING,
        from_date__year__lte=year, to_date__year__gte=year,
    ).exclude(pk=exclude_request_id)
    for request in waiting:
        available -= compute_leave_days_by_year(
            staff.school_id, leave_type, request.from_date, request.to_date, request.half_day_type, staff,
        ).get(year, 0)
    return available


def unpaid_days(staff, leave_type, from_date, to_date, half_day_type="", exclude_request_id=None):
    """Days of this request that go beyond the balance."""
    over = Decimal("0")
    days = compute_leave_days_by_year(staff.school_id, leave_type, from_date, to_date, half_day_type, staff)
    for year, count in days.items():
        available = available_balance(staff, leave_type, year, exclude_request_id)
        if available is not None:
            over += max(Decimal("0"), count - max(available, Decimal("0")))
    return over


def _joined_leave(staff, from_date, to_date, exclude_request_id):
    """Other leave that runs into this one with only days off in between."""
    others = list(
        LeaveRequest.objects.filter(
            staff=staff, status__in=[LeaveRequest.STATUS_PENDING, LeaveRequest.STATUS_APPROVED],
            to_date__gte=from_date - timedelta(days=60), from_date__lte=to_date + timedelta(days=60),
        ).exclude(pk=exclude_request_id).select_related("leave_type")
    )
    joined, start, end, growing = [], from_date, to_date, True
    while growing:
        growing = False
        before, after = start - timedelta(days=1), end + timedelta(days=1)
        while start - before < timedelta(days=30) and is_day_off(staff.school_id, before, staff):
            before -= timedelta(days=1)
        while after - end < timedelta(days=30) and is_day_off(staff.school_id, after, staff):
            after += timedelta(days=1)
        for other in list(others):
            if other.from_date <= after and other.to_date >= before:
                others.remove(other)
                joined.append(other)
                start, end, growing = min(start, other.from_date), max(end, other.to_date), True
    return joined


def check_leave_request(staff, leave_type, from_date, to_date, half_day_type="", on_behalf=False, exclude_request_id=None):
    """Raises a ValidationError naming the first rule the request breaks.

    `on_behalf` is HR recording leave for someone else, often after the fact,
    so the limits on how early or late to apply do not hold it back.
    """
    def refuse(field, message):
        raise serializers.ValidationError({field: message})

    name = leave_type.name
    today = timezone.localdate()
    ahead = (from_date - today).days

    # Who may take it
    if leave_type.applicable_gender != LeaveType.GENDER_ALL and staff.gender != leave_type.applicable_gender:
        refuse("leave_type", f"{name} is only available to {leave_type.get_applicable_gender_display().lower()} staff.")
    if leave_type.applicable_departments and str(staff.department_id) not in map(str, leave_type.applicable_departments):
        refuse("leave_type", f"{name} is not applicable to your department.")
    if leave_type.applicable_designations and str(staff.designation_id) not in map(str, leave_type.applicable_designations):
        refuse("leave_type", f"{name} is not applicable to your designation.")
    if leave_type.applicable_employment_types and staff.contract_type not in leave_type.applicable_employment_types:
        refuse("leave_type", f"{name} is not applicable to your employment type.")
    if leave_type.minimum_service_period and staff.join_date:
        joined_on = staff.join_date
        served = (today.year - joined_on.year) * 12 + today.month - joined_on.month - (today.day < joined_on.day)
        if served < leave_type.minimum_service_period:
            refuse("leave_type", f"{name} requires at least {leave_type.minimum_service_period} months of service (you have {max(served, 0)}).")
    if not leave_type.allow_notice_period_leave and Offboarding.objects.filter(
        staff=staff, last_working_day__gte=today,
    ).exists():
        refuse("leave_type", f"{name} cannot be taken during the notice period.")

    # When it may be taken
    if on_behalf:
        if ahead < -ON_BEHALF_BACKDATE_LIMIT:
            refuse("from_date", "From date is more than a year ago. Please check it.")
    else:
        if ahead < 0:
            if not leave_type.allow_backdated_leave:
                refuse("from_date", f"From date cannot be in the past for {name}. Ask HR to record it for you.")
            if leave_type.maximum_backdated_days and -ahead > leave_type.maximum_backdated_days:
                refuse("from_date", f"{name} can be applied for at most {_plural(leave_type.maximum_backdated_days)} after it was taken.")
        elif leave_type.minimum_notice_period and ahead < leave_type.minimum_notice_period:
            refuse("from_date", f"{name} requires at least {leave_type.minimum_notice_period} days' notice.")
        if ahead > 0 and not leave_type.allow_future_leave:
            refuse("from_date", f"{name} cannot be applied for in advance.")
        if ahead > 0 and leave_type.maximum_future_days and ahead > leave_type.maximum_future_days:
            refuse("from_date", f"{name} can be applied for at most {_plural(leave_type.maximum_future_days)} in advance.")
    if ahead > 366:
        refuse("from_date", "From date is more than a year away. Please check it.")

    # How long it may be
    if half_day_type:
        if from_date != to_date:
            refuse("half_day_type", "A half day must start and end on the same date.")
        if not leave_type.allow_half_day:
            refuse("half_day_type", f"{name} cannot be taken as a half day.")
    days = compute_leave_days(staff.school_id, leave_type, from_date, to_date, half_day_type, staff)
    if not days:
        refuse("from_date", "Every day you chose is already a holiday or a weekly off, so no leave is needed.")
    if leave_type.minimum_leave_duration and days < leave_type.minimum_leave_duration:
        refuse("to_date", f"{name} must be at least {_plural(leave_type.minimum_leave_duration)} long.")
    if leave_type.maximum_leave_duration and days > leave_type.maximum_leave_duration:
        refuse("to_date", f"{name} can be at most {_plural(leave_type.maximum_leave_duration)} in one request. You asked for {_plural(days)}.")

    # How it sits with other leave
    clashes = LeaveRequest.objects.filter(
        staff=staff, status__in=[LeaveRequest.STATUS_PENDING, LeaveRequest.STATUS_APPROVED],
        from_date__lte=to_date, to_date__gte=from_date,
    ).exclude(pk=exclude_request_id)
    if half_day_type:  # the other half of the same day is free
        clashes = clashes.filter(Q(half_day_type="") | Q(half_day_type=half_day_type))
    clash = clashes.select_related("leave_type").first()
    if clash:
        refuse("from_date", f"There is already {clash.leave_type.name} on these dates ({clash.from_date:%d-%m-%Y} to {clash.to_date:%d-%m-%Y}, {clash.get_status_display().lower()}).")
    if leave_type.maximum_consecutive_days or not leave_type.allow_leave_combination:
        joined = _joined_leave(staff, from_date, to_date, exclude_request_id)
        other = next((r for r in joined if r.leave_type_id != leave_type.id), None)
        if other and not leave_type.allow_leave_combination:
            refuse("from_date", f"{name} cannot be joined with other leave. You have {other.leave_type.name} from {other.from_date:%d-%m-%Y} to {other.to_date:%d-%m-%Y}.")
        in_a_row = days + sum(
            compute_leave_days(staff.school_id, leave_type, r.from_date, r.to_date, r.half_day_type, staff)
            for r in joined if r.leave_type_id == leave_type.id
        )
        if leave_type.maximum_consecutive_days and in_a_row > leave_type.maximum_consecutive_days:
            refuse("to_date", f"{name} can be at most {_plural(leave_type.maximum_consecutive_days)} in a row. This would make {_plural(in_a_row)}.")

    # Whether there is enough of it left
    if leave_type.allow_negative_balance:
        return
    if leave_type.max_days_per_year and days > leave_type.max_days_per_year:
        refuse("to_date", f"Leave limit exceeded: {name} is {_plural(leave_type.max_days_per_year)} a year.")
    if not leave_type.convert_to_lop:
        for year, count in compute_leave_days_by_year(staff.school_id, leave_type, from_date, to_date, half_day_type, staff).items():
            available = available_balance(staff, leave_type, year, exclude_request_id)
            if available is not None and count > available:
                refuse("to_date", f"Not enough {name} left in {year}: {_plural(max(available, 0))} free, {_plural(count)} asked for.")
