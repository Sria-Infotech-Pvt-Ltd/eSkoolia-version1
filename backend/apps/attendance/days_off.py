"""Days off for students and for staff: holidays from the school calendar, and weekly offs.

Students: holidays for everyone, and the weekdays their class does not work (School Setup, working days).
Staff: staff holidays, and the weekly offs of the Attendance Rules set that applies to them.
"""
from datetime import timedelta

from django.db.models import Q
from django.utils.dateparse import parse_date
from rest_framework.exceptions import ValidationError

from .holiday_utils import holidays_for

WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
SUNDAY = {6}
MAX_DAYS = 62


def staff_week_offs(school_id, role_id=None):
    """Weekday numbers (Monday = 0) off for a role; for staff in general without one."""
    from apps.hr.attendance_policy import PolicyLookup, weekly_off_days

    return weekly_off_days(PolicyLookup(school_id).for_role(role_id))


def class_week_offs(school_id):
    """({level: weekday numbers off}, weekday numbers off where a level has no working days set)."""
    from apps.core.models import LevelScheduleConfig
    from apps.hr.attendance_policy import PolicyLookup, weekly_off_days

    levels = {
        row.level_group: {n for n, day in enumerate(WEEKDAYS) if day not in row.working_days}
        for row in LevelScheduleConfig.objects.filter(school_id=school_id, academic_year__is_current=True)
        if row.working_days
    }
    policy = PolicyLookup(school_id).for_role(None)
    return levels, weekly_off_days(policy) if policy else SUNDAY


def student_week_offs(school_id, school_class=None):
    """Weekday numbers off for a class. Without a class: only the days on which no class works."""
    levels, usual = class_week_offs(school_id)
    if school_class is not None:
        return levels.get(school_class.level, usual)
    return set.intersection(*levels.values()) if levels else usual


def days_off(school_id, first, last, week_offs, staff=False):
    """{day: {"name", "kind"}} from first to last. A holiday's name wins over the weekly off it falls on."""
    days = {}
    for n in range((last - first).days + 1):
        day = first + timedelta(days=n)
        if day.weekday() in week_offs:
            days[day] = {"name": "Weekly off", "kind": "weekly_off"}
    holidays = holidays_for(school_id, staff).filter(date__lte=last).filter(
        Q(end_date__isnull=True, date__gte=first) | Q(end_date__gte=first)
    )
    # The school's own holidays come last, so their names win over the platform-wide ones.
    for holiday in sorted(holidays, key=lambda h: h.school_id is not None):
        day, end = max(holiday.date, first), min(holiday.end_date or holiday.date, last)
        while day <= end:
            days[day] = {"name": holiday.name, "kind": "holiday"}
            day += timedelta(days=1)
    return days


def asked_range(request):
    """The from and to dates of a request, checked."""
    first, last = (_date(request.query_params.get(name)) for name in ("from", "to"))
    if not first or not last or last < first or (last - first).days >= MAX_DAYS:
        raise ValidationError({"detail": f"Give from and to dates (YYYY-MM-DD), at most {MAX_DAYS} days."})
    return first, last


def _date(text):
    try:
        return parse_date(text or "")
    except ValueError:  # a date that does not exist, such as 30 February
        return None
