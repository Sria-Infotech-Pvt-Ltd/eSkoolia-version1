"""Why someone was absent or late.

The reason is the first part of the day's note; notes added later follow it, joined with "|||".
Every new absent or late mark needs one. A day saved without a reason in the past can still be saved again.
"""
from collections import Counter

SEPARATOR = "|||"
ABSENT_OR_LATE = {"A": "absent", "L": "late"}


def parts(note):
    return [part.strip() for part in (note or "").split(SEPARATOR) if part.strip()]


def reason_of(note):
    return next(iter(parts(note)), "")


def readable(note):
    """The reason and the notes on one line, for files and reports."""
    return "; ".join(parts(note))


def is_missing(needed, note, saved_like_this_without_one=False):
    return needed and not reason_of(note) and not saved_like_this_without_one


def student_reason(student, day, mark, note, existing=None):
    """(note to save, problem). A parent who already told the school is not asked for again."""
    if mark not in ABSENT_OR_LATE:
        return note, ""
    if mark == "A" and not reason_of(note):
        from .models import AbsenceReport

        report = AbsenceReport.objects.filter(
            student=student, cancelled_at__isnull=True, from_date__lte=day, to_date__gte=day).order_by("-id").first()
        note = report.register_note() if report else note
    old = existing is not None and existing.attendance_type == mark and not reason_of(existing.notes)
    if is_missing(True, note, old):
        name = f"{student.first_name} {student.last_name}".strip()
        return note, f"Give a reason why {name} is {ABSENT_OR_LATE[mark]}."
    return note, ""


def most_common(notes, limit=10):
    """[{reason, count}], the most frequent first. The same reason typed in another case counts together."""
    counts, wording = Counter(), {}
    for note in notes:
        reason = reason_of(note)
        if reason:
            counts[reason.lower()] += 1
            wording.setdefault(reason.lower(), reason)
    return [{"reason": wording[key], "count": count} for key, count in sorted(counts.items(), key=lambda c: (-c[1], c[0]))[:limit]]
