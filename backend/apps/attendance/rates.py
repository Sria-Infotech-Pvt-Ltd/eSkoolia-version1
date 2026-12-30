"""One rule for every attendance percentage in the system.

Present and late children attended the day; a half day counts as half. Holidays are left out.
"""
from django.db.models import Count, Q


def count_types():
    """Arguments for .aggregate() / .annotate(): one count per attendance type."""
    return {
        "present": Count("id", filter=Q(attendance_type="P")),
        "late": Count("id", filter=Q(attendance_type="L")),
        "half_day": Count("id", filter=Q(attendance_type="F")),
        "absent": Count("id", filter=Q(attendance_type="A")),
        "holiday": Count("id", filter=Q(attendance_type="H")),
    }


def attended_percent(present=0, late=0, half_day=0, absent=0, *, digits=1, **_ignored):
    """None when nobody was marked, so a holiday is never shown as 0%."""
    present, late, half_day, absent = (value or 0 for value in (present, late, half_day, absent))
    marked = present + late + half_day + absent
    if not marked:
        return None
    percent = (present + late + half_day / 2) * 100 / marked
    return round(percent, digits) if digits else round(percent)


LOW_ATTENDANCE = 75  # percent


def this_year(school_id):
    """Filter that keeps attendance to the school's current academic year; everything when none is set."""
    from apps.core.models import AcademicYear

    year = AcademicYear.objects.filter(school_id=school_id, is_current=True).first()
    return {"attendance_date__gte": year.start_date} if year and year.start_date else {}


def low_attendance_count(rows, person):
    """How many people in these attendance rows came on fewer than 75% of the days they were marked.

    `person` is the field that names them: "student_id" or "staff_id".
    """
    percents = (attended_percent(**counts) for counts in rows.order_by().values(person).annotate(**count_types()).values(*count_types()))
    return sum(percent is not None and percent < LOW_ATTENDANCE for percent in percents)
