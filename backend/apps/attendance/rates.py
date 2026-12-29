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
