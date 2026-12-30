"""Absences that parents report themselves: who hears about them, and how they reach the register."""
from datetime import timedelta

from django.db.models import F, Q
from django.utils import timezone

from .holiday_utils import get_calendar_holiday
from .models import AbsenceReport, StudentAttendance

MAX_DAYS_AHEAD = 60


def school_day(school_id, day):
    """Not a holiday for students, nor a weekly off (Sunday, unless Attendance Rules say otherwise)."""
    from apps.hr.attendance_policy import PolicyLookup, weekly_off_days

    policy = PolicyLookup(school_id).for_role(None)
    off = weekly_off_days(policy) if policy else {6}
    return day.weekday() not in off and get_calendar_holiday(school_id, day) is None


def days_of(report, last=None):
    end = min(report.to_date, last) if last else report.to_date
    return [report.from_date + timedelta(days=n) for n in range((end - report.from_date).days + 1)]


def reported(student_id, day):
    return AbsenceReport.objects.filter(
        student_id=student_id, cancelled_at__isnull=True, from_date__lte=day, to_date__gte=day,
    ).exists()


def mark_reported_absences(school_id=None):
    """Put reported days that have arrived into the register. A day the school already marked is left alone.

    Runs when a parent reports, every morning, and when an attendance page opens. Safe to repeat.
    """
    from apps.core.models import AcademicYear

    today = timezone.localdate()
    waiting = AbsenceReport.objects.filter(
        Q(marked_until__isnull=True) | (Q(marked_until__lt=today) & Q(marked_until__lt=F("to_date"))),
        cancelled_at__isnull=True, from_date__lte=today, student__status="active",
    ).select_related("student")
    if school_id:
        waiting = waiting.filter(school_id=school_id)
    for report in waiting:
        student = report.student
        days = [d for d in days_of(report, today) if not report.marked_until or d > report.marked_until]
        marked = set(StudentAttendance.objects.filter(
            student=student, attendance_date__in=days).values_list("attendance_date", flat=True))
        years = AcademicYear.objects.filter(school_id=report.school_id).order_by("-is_current", "-start_date")
        # bulk_create sends no "marked absent" message: the parent is the one who told us.
        StudentAttendance.objects.bulk_create([
            StudentAttendance(
                school_id=report.school_id, academic_year=years.first(), student=student, attendance_date=day,
                attendance_type="A", notes=report.register_note(), class_id=student.current_class_id,
                section_id=student.current_section_id, marked_by=report.reported_by,
            )
            for day in days if day not in marked and school_day(report.school_id, day)
        ], ignore_conflicts=True)
        AbsenceReport.objects.filter(pk=report.pk).update(marked_until=min(today, report.to_date))


def take_back(report):
    """The parent withdraws it: days from today on that only the report had marked are cleared again."""
    report.cancelled_at = timezone.now()
    report.save(update_fields=["cancelled_at"])
    StudentAttendance.objects.filter(
        student_id=report.student_id, attendance_type="A", is_locked=False, marked_by=report.reported_by,
        attendance_date__gte=timezone.localdate(), attendance_date__lte=report.to_date,
    ).delete()


def reports_for(school_id, sections=None):
    """Current and coming absences. `sections`: (class, section) pairs, for a class teacher."""
    rows = AbsenceReport.objects.filter(
        school_id=school_id, cancelled_at__isnull=True, to_date__gte=timezone.localdate(), student__status="active",
    ).select_related("student__current_class", "student__current_section", "reported_by")
    if sections is not None:
        wanted = Q(pk__in=[])
        for class_id, section_id in sections:
            wanted |= Q(student__current_class_id=class_id, student__current_section_id=section_id)
        rows = rows.filter(wanted)
    rows = list(rows.order_by("from_date", "student__first_name")[:200])
    # The school marked these children as here today, though a parent wrote that they are not: someone should look.
    here = set(StudentAttendance.objects.filter(
        student__in=[r.student_id for r in rows], attendance_date=timezone.localdate(), attendance_type__in=("P", "L", "F"),
    ).values_list("student_id", flat=True))
    return [{**as_row(r), "marked_present": r.from_date <= timezone.localdate() and r.student_id in here} for r in rows]


def as_row(report):
    student, today = report.student, timezone.localdate()
    return {
        "id": report.pk,
        "student_id": student.pk,
        "student_name": f"{student.first_name} {student.last_name}".strip(),
        "class_name": " ".join(filter(None, [
            student.current_class.name if student.current_class else "",
            student.current_section.name if student.current_section else ""])),
        "from_date": report.from_date.isoformat(),
        "to_date": report.to_date.isoformat(),
        "reason": report.get_reason_display(),
        "note": report.note,
        "reported_by": report.reported_by.get_full_name() or report.reported_by.username if report.reported_by else "",
        "reported_at": report.created_at.isoformat(),
        "is_today": report.from_date <= today <= report.to_date,
        "can_cancel": report.cancelled_at is None and report.to_date >= today,
    }
