from django.db.models import Q

from apps.core.models import Holiday


def holidays_for(school_id, staff=False):
    """Days off for students, or for staff. Optional (restricted) holidays are a personal choice, and school events on working days are not days off."""
    qs = Holiday.objects.filter(Q(school_id=school_id) | Q(school__isnull=True), active_status=True, is_optional=False, is_day_off=True)
    if staff:
        return qs.exclude(staff_exclusions__school_id=school_id)
    return qs.filter(audience=Holiday.AUDIENCE_ALL)


def get_calendar_holiday(school_id, target_date, staff=False):
    """Return the active core.Holiday covering target_date for this school
    (school-specific, or a platform-wide/global one), or None.

    Shared by every attendance write path — the class-marking endpoint, the
    single-record serializer, the bulk file import, and the chatbot
    quick-mark tool — so "this date is a holiday" means the same thing
    everywhere the calendar is consulted.
    """
    if not school_id or not target_date:
        return None
    base_qs = holidays_for(school_id, staff).filter(
        Q(date=target_date) | Q(date__lte=target_date, end_date__gte=target_date)
    )
    return base_qs.filter(school_id=school_id).first() or base_qs.filter(school__isnull=True).first()
