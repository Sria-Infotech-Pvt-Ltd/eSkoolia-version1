"""Due dates (decision D3, rules R4 and R5).

Students: the class's next library period after today, because they can only come with their class. A
school that lends for longer raises `student_min_due_days`. Holidays and weekly offs are passed over. If
the class has no library period, the flat period. Teachers and staff: always the flat period.

Library periods are the active rows of `library_period_slots` (`PeriodSlot`): `class_slot_weekdays`
reads the weekdays on which the class (or its section) has one, and a class with none gets the flat period.
"""
from dataclasses import dataclass
from datetime import date, timedelta

from django.db.models import Q

from apps.attendance.days_off import days_off, student_week_offs
from apps.library.models import PeriodSlot

DAY_INDEX = {"Mon": 0, "Tue": 1, "Wed": 2, "Thu": 3, "Fri": 4, "Sat": 5}
LOOK_AHEAD_DAYS = 62  # far enough to pass the summer holidays


@dataclass(frozen=True)
class DueDate:
    due_date: date
    snapped: bool  # True when it landed on the class's library period
    note: str


def class_slot_weekdays(school, school_class_id, section_id=None):
    """Weekday numbers (Monday is 0) on which the class has an active library period. Empty when none."""
    if not school_class_id:
        return set()
    slots = PeriodSlot.objects.filter(school=school, school_class_id=school_class_id, is_active=True).filter(
        Q(section__isnull=True) | Q(section_id=section_id)
    )
    return {DAY_INDEX[day] for day in slots.values_list("day", flat=True) if day in DAY_INDEX}


def class_days_off(school_id, school_class, first: date):
    """The days from `first` on which this class has no school, as far as we look ahead."""
    return days_off(school_id, first, first + timedelta(days=LOOK_AHEAD_DAYS), student_week_offs(school_id, school_class))


def next_slot_date(earliest: date, weekdays, off=()) -> date | None:
    """The first date on or after `earliest` whose weekday is in `weekdays` and that is not in `off`, else None."""
    if not weekdays:
        return None
    for offset in range(LOOK_AHEAD_DAYS + 1):
        candidate = earliest + timedelta(days=offset)
        if candidate.weekday() in weekdays and candidate not in off:
            return candidate
    return None


def compute_due_date(school, member, settings, issue_date: date) -> DueDate:
    """Due date for `member` borrowing on `issue_date` (R4). `member` needs member_type and, for students, the student."""
    flat = issue_date + timedelta(days=int(settings.flat_loan_days))
    if member.member_type != "student":
        return DueDate(flat, False, f"Flat loan period of {settings.flat_loan_days} days.")
    student = member.student
    weekdays = class_slot_weekdays(
        school, getattr(student, "current_class_id", None), getattr(student, "current_section_id", None)
    )
    # Never the day of borrowing itself: a book issued in the library period comes back in the next one.
    earliest = issue_date + timedelta(days=max(1, int(settings.student_min_due_days)))
    slot = next_slot_date(earliest, weekdays, class_days_off(school.pk, student.current_class, earliest)) if weekdays else None
    if slot is None:
        return DueDate(flat, False, f"No library period for this class: flat loan period of {settings.flat_loan_days} days.")
    return DueDate(slot, True, "Due in the class's next library period." if settings.student_min_due_days <= 1
                   else f"Due in the class's library period, at least {settings.student_min_due_days} days away.")
