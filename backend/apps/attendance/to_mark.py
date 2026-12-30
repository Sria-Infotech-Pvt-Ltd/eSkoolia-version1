"""Which sections need student attendance on a day, and reminding the class teachers of those not marked."""
from datetime import timedelta

from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.models import Section
from apps.students.models import Student

from .days_off import class_week_offs, days_off
from .models import StudentAttendance

REMINDER = "Attendance not marked yet"


def sections_to_mark(school_id, day):
    """Sections with students and school on this day: [{section_id, name, marked}]. None on a holiday."""
    if not school_id or days_off(school_id, day, day, set()):
        return []
    levels, usual = class_week_offs(school_id)
    used = Student.objects.filter(school_id=school_id, status="active", current_section__isnull=False).values("current_section")
    marked = set(StudentAttendance.objects.filter(school_id=school_id, attendance_date=day).values_list("section_id", flat=True))
    sections = Section.objects.filter(school_class__school_id=school_id, pk__in=used).select_related("school_class")
    return [
        {"section_id": s.pk, "name": f"{s.school_class.name} {s.name}", "marked": s.pk in marked}
        for s in sections.order_by("school_class__numeric_order", "school_class__name", "name")
        if s.pk in marked or day.weekday() not in levels.get(s.school_class.level, usual)
    ]


def remind_class_teachers(user):
    """Bell for the class teachers whose section is not marked today, at most once an hour each."""
    from apps.academics.models import ClassTeacherAssignment
    from apps.communication.events import ring_many
    from apps.communication.models import CommunicationNotification

    waiting = {s["section_id"]: s["name"] for s in sections_to_mark(user.school_id, timezone.localdate()) if not s["marked"]}
    if not waiting:
        raise ValidationError({"detail": "Every section is marked for today."})
    rows = ClassTeacherAssignment.objects.filter(
        Q(academic_year__is_current=True) | Q(academic_year__isnull=True),
        school_id=user.school_id, section_id__in=waiting, active_status=True, teacher__is_active=True,
    ).select_related("teacher")
    told = set(CommunicationNotification.objects.filter(
        school_id=user.school_id, title=REMINDER, created_at__gte=timezone.now() - timedelta(hours=1),
    ).values_list("recipient_id", flat=True))
    mine = {}
    for row in rows:
        mine.setdefault(row.teacher, set()).add(waiting[row.section_id])
    for teacher, names in mine.items():
        if teacher.pk not in told:
            ring_many(user.school, [teacher], REMINDER, f"Please mark today's attendance for {', '.join(sorted(names))}.",
                      link_url="/teacher/attendance", created_by=user)
    has_teacher = {row.section_id for row in rows}
    return {
        "reminded": sum(1 for teacher in mine if teacher.pk not in told),
        "already_told": sum(1 for teacher in mine if teacher.pk in told),
        "without_class_teacher": [name for pk, name in waiting.items() if pk not in has_teacher],
    }
