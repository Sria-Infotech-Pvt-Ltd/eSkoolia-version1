"""What a report card shows besides the marks, following the school's Report Card Setup.

Used by the office PDF, the parent's report card and the teacher's, so a child has one report card.
"""
from django.utils import timezone

from apps.attendance.models import StudentAttendance
from apps.attendance.rates import attended_percent, count_types
from apps.competitions.models import Competition, Result
from apps.core.models import AcademicYear

from .marks import results_of
from .models import ReportCardComment, ReportCardSetting

WEAK_BELOW = 60  # percent; the lowest subjects under this are the ones to work on
WEAK_SHOWN = 3


def setting_for(school_id):
    """This year's choices, else the last ones made, else the defaults."""
    rows = ReportCardSetting.objects.filter(school_id=school_id)
    return rows.filter(academic_year__is_current=True).first() or rows.order_by("-id").first() or ReportCardSetting(school_id=school_id)


def teacher_may_open(user, student):
    """A class teacher sees their own class, a subject teacher the classes they teach, if the school allows it."""
    from apps.teacher_portal.utils import get_attendance_scope, get_student_view_scope

    setting, place = setting_for(student.school_id), (student.current_class_id, student.current_section_id)
    if place in get_attendance_scope(user):
        return setting.visible_to_class_teacher
    return setting.visible_to_subject_teacher and place in get_student_view_scope(user)


def _percent(row):
    return row["obtained"] * 100 / row["full_marks"] if row["full_marks"] and not row["absent"] else None


def _attendance(student, year, until):
    if not year:
        return None
    came = StudentAttendance.objects.filter(
        school_id=student.school_id, student=student, attendance_date__range=(year.start_date, until),
    ).aggregate(**count_types())
    percent = attended_percent(**came)
    if percent is None:
        return None
    marked = came["present"] + came["late"] + came["half_day"] + came["absent"]
    return {"days": marked, "attended": came["present"] + came["late"] + came["half_day"] / 2, "percent": percent, "until": until.isoformat()}


def _activities(student, year):
    found = []
    if student.student_group_id:
        found.append(student.student_group.name)
    for member in student.club_memberships.select_related("club"):
        found.append(member.club.name if member.role == "member" else f"{member.club.name} ({member.get_role_display()})")
    if year:
        for result in Result.objects.filter(
            student=student, competition__school_id=student.school_id, competition__status=Competition.STATUS_FINAL,
            competition__date__range=(year.start_date, year.end_date),
        ).exclude(position__in=("", "not_participated")).select_related("competition").order_by("competition__date"):
            found.append(f"{result.competition.name}: {result.get_position_display()}")
    return found


def _notes(name, rows, attendance):
    scored = [(row["subject"], percent) for row in rows if (percent := _percent(row)) is not None]
    if not scored:
        return ""
    whole = sum(row["full_marks"] for row in rows if _percent(row) is not None)
    overall = sum(row["obtained"] for row in rows if _percent(row) is not None) * 100 / whole
    said = [f"{name} scored {overall:.1f}% overall in {len(scored)} subject{'' if len(scored) == 1 else 's'}."]
    if len(scored) > 1:
        best = max(percent for _, percent in scored)
        said.append(f"Best result: {' and '.join([subject for subject, percent in scored if percent == best][:2])} ({best:.0f}%).")
    missed = [row["subject"] for row in rows if row["absent"]]
    if missed:
        said.append(f"Absent for {', '.join(missed)}.")
    if attendance:
        said.append(f"Attendance is {attendance['percent']:g}%.")
    return " ".join(said)


def _improvement(rows):
    weak = sorted(((percent, row) for row in rows if (percent := _percent(row)) is not None and (percent < WEAK_BELOW or row["pass_fail"] == "Fail")),
                  key=lambda pair: pair[0])
    return [f"{row['subject']}: {percent:.0f}%" + (", below the pass mark" if row["pass_fail"] == "Fail" else "") for percent, row in weak[:WEAK_SHOWN]]


def suggested(student, rows):
    """(overall, improvement) as the marks tell them, ready for the class teacher to change."""
    year = AcademicYear.objects.filter(school_id=student.school_id, is_current=True).first()
    attendance = _attendance(student, year, min(timezone.localdate(), year.end_date)) if year else None
    return _notes(student.first_name.strip() or "The student", rows, attendance), "; ".join(_improvement(rows))


def _comment(student, rows):
    if not rows:
        return None
    return ReportCardComment.objects.filter(
        student=student, exam_term_id=rows[0]["exam_term_id"], academic_year_id=rows[0]["academic_year_id"]).first()


def card_of(student, rows, setting=None):
    """The parts the school chose, for the marks of one exam (rows of ``results_of``)."""
    setting, written = setting or setting_for(student.school_id), _comment(student, rows)
    year = AcademicYear.objects.filter(school_id=student.school_id, pk=rows[0]["academic_year_id"]).first() if rows else None
    year = year or AcademicYear.objects.filter(school_id=student.school_id, is_current=True).first()
    until = timezone.localdate()
    if year:
        until = min(until, year.end_date)
    attendance = _attendance(student, year, until)
    return {
        "template": setting.template,
        "photo": (student.photo or None) if setting.include_photo else None,
        "comments": setting.include_comments,
        "attendance": attendance if setting.include_attendance else None,
        "activities": _activities(student, year) if setting.include_co_scholastic else None,
        "notes": (written and written.overall) or _notes(student.first_name.strip() or "The student", rows, attendance) if setting.include_overall_notes else None,
        "improvement": ([written.improvement] if written and written.improvement else _improvement(rows)) if setting.include_improvement else None,
    }


def whole_card(student, *, published_only):
    """Every exam of the child, newest first, each with its own summary."""
    rows, setting = results_of(student, published_only=published_only), setting_for(student.school_id)
    terms = {}
    for row in rows:
        terms.setdefault(row["term"], []).append(row)
    if not setting.include_comments:
        for row in rows:
            row["remarks"] = ""
    return {
        "child_id": student.id, "name": f"{student.first_name} {student.last_name}".strip(), "admission_no": student.admission_no,
        "roll_no": student.roll_no, "class_name": " ".join(filter(None, [
            student.current_class.name if student.current_class_id else "", student.current_section.name if student.current_section_id else ""])),
        "rows": rows, "cards": {term: card_of(student, marks, setting) for term, marks in terms.items()},
    }
