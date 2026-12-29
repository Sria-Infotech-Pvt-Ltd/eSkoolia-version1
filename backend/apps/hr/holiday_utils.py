from datetime import date as date_cls, timedelta
from decimal import Decimal

from django.db.models import Q

from apps.attendance.holiday_utils import get_calendar_holiday, holidays_for

from .attendance_policy import PolicyLookup, weekly_off_days

HALF_DAY = Decimal("0.5")


def _days_between(first, last):
    return [first + timedelta(days=n) for n in range((last - first).days + 1)]


def _week_offs(school_id, staff):
    return weekly_off_days(PolicyLookup(school_id).for_role(getattr(staff, "role_id", None)))


def is_day_off(school_id, day, staff=None):
    """A weekly off or a holiday for this staff member."""
    return day.weekday() in _week_offs(school_id, staff) or get_calendar_holiday(school_id, day, staff=True) is not None


def leave_dates(school_id, leave_type, from_date, to_date, staff=None):
    """The dates in from_date..to_date (inclusive) that use up leave.

    Holidays and weekly offs are free, unless the leave type counts them
    (count_holidays_as_leave / count_weekoffs_as_leave), or has the sandwich
    rule on and the day off lies between two days of this leave.

    This is the same policy choice resolve_staff_holiday_attendance() uses to
    decide whether a holiday inside an approved leave shows as "H" or "L" on
    the attendance record; here it decides whether that day is deducted.
    """
    free = set()
    if not leave_type.count_holidays_as_leave:
        holidays = holidays_for(school_id, staff=True).filter(date__lte=to_date).filter(
            Q(end_date__isnull=True, date__gte=from_date) | Q(end_date__gte=from_date)
        )
        for h in holidays:
            free.update(_days_between(max(h.date, from_date), min(h.end_date or h.date, to_date)))
    if not leave_type.count_weekoffs_as_leave:
        offs = _week_offs(school_id, staff)
        free.update(d for d in _days_between(from_date, to_date) if d.weekday() in offs)

    counted = [d for d in _days_between(from_date, to_date) if d not in free]
    if leave_type.sandwich_leave_enabled and counted:
        return _days_between(counted[0], counted[-1])
    return counted


def compute_leave_days(school_id, leave_type, from_date, to_date, half_day_type="", staff=None):
    """How many days a leave request uses up (see leave_dates). A half day is 0.5."""
    return sum(compute_leave_days_by_year(school_id, leave_type, from_date, to_date, half_day_type, staff).values())


def compute_leave_days_by_year(school_id, leave_type, from_date, to_date, half_day_type="", staff=None):
    """Same day-count as compute_leave_days, returned as {calendar year: days}.
    LeaveBalance is keyed per (staff, leave_type, year), so a leave request
    straddling New Year's Eve (e.g. Dec 28 -> Jan 3) must deduct from two
    separate balance rows rather than bucketing the whole request into
    from_date.year.
    """
    by_year: dict[int, int | Decimal] = {}
    for day in leave_dates(school_id, leave_type, from_date, to_date, staff):
        by_year[day.year] = by_year.get(day.year, 0) + 1
    if half_day_type and from_date == to_date and by_year:
        by_year = {from_date.year: HALF_DAY}
    return by_year


def request_days(leave_request):
    """Days used up by a saved leave request."""
    return compute_leave_days(
        leave_request.school_id, leave_request.leave_type, leave_request.from_date, leave_request.to_date,
        leave_request.half_day_type, leave_request.staff,
    )


def resolve_staff_holiday_attendance(school_id, staff_id, target_date):
    """Decide how a staff member's attendance for target_date should be
    auto-marked when it falls on a core.Holiday.

    Returns None if target_date is not a holiday for this school (caller
    should leave attendance_type untouched). Otherwise returns
    (attendance_type, holiday_name) where attendance_type is:

      - "L" (Leave) if the staff has an APPROVED LeaveRequest covering this
        date AND that leave type's count_holidays_as_leave is True — the
        holiday is absorbed into their leave and consumes their balance,
        per the school's policy choice for that leave type.
      - "H" (Holiday) otherwise — the default free pass every other
        attendance surface already uses, including when the staff is on
        approved leave but count_holidays_as_leave is False (or unset).
    """
    from .models import LeaveRequest, StaffAttendance

    holiday = get_calendar_holiday(school_id, target_date, staff=True)
    if holiday is None:
        return None

    covering_leave = (
        LeaveRequest.objects.filter(
            staff_id=staff_id,
            status=LeaveRequest.STATUS_APPROVED,
            from_date__lte=target_date,
            to_date__gte=target_date,
        )
        .select_related("leave_type")
        .first()
    )
    if covering_leave is not None and covering_leave.leave_type.count_holidays_as_leave:
        return StaffAttendance.STATUS_LEAVE, holiday.name
    return StaffAttendance.STATUS_HOLIDAY, holiday.name
