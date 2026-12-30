"""Moving a school into its next year.

One plan per year lists every student who is studying in it. Staff decide who moves up and who
repeats the class, then confirm once: everyone decided on gets the new year, class, section and a
roll number nobody else has there, and the move is written to the student's history.
"""
import re
from collections import Counter

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.models import Class, Section
from apps.students.roll_order import by_roll

from .models import PromotionBatch, PromotionRecord, Student, StudentPromotionHistory

OPEN = (PromotionBatch.STATUS_DRAFT, PromotionBatch.STATUS_IN_PROGRESS)


def must_be_open(batch):
    if batch.status not in OPEN:
        raise ValidationError({"detail": "This year has already been promoted, so the list can no longer be changed."})


class _Ladder:
    """Which class comes next, and which of its sections a student goes to."""

    def __init__(self, school_id):
        years = {}
        for grade in Class.objects.filter(school_id=school_id, is_active=True).order_by("numeric_order", "id"):
            years.setdefault(grade.numeric_order, []).append(grade)
        steps = list(years.values())
        self.above = {grade.id: self._next(grade, up) for here, up in zip(steps, steps[1:]) for grade in here}
        self.sections = {}
        for section in Section.objects.filter(school_class__school_id=school_id).order_by("name", "id"):
            self.sections.setdefault(section.school_class_id, []).append(section)

    @staticmethod
    def _next(grade, up):
        """The one class of the next year. Of several ("Class 12 Science", "Class 12 Arts"), the one that goes on
        from this class; otherwise staff choose."""
        def branch(name):
            return re.sub(r"\b(\d+|[ivx]+)\b", "", name.lower()).split()

        same = [other for other in up if branch(other.name) == branch(grade.name)]
        found = up if len(up) == 1 else same
        return found[0].id if len(found) == 1 else None

    def section(self, class_id, name):
        """The section with the same name, or the only one there is; otherwise staff choose."""
        there = self.sections.get(class_id, [])
        same = [section for section in there if section.name.strip().lower() == (name or "").strip().lower()]
        found = same or (there if len(there) == 1 else [])
        return found[0].id if found else None


def refresh(batch):
    """Bring an open plan in line with the school: new students join, those who left or moved on drop out."""
    if batch.status not in OPEN:
        return
    ladder = _Ladder(batch.school_id)
    studying = {
        student.id: student
        for student in Student.objects.filter(
            school_id=batch.school_id, academic_year_id=batch.academic_year_id, is_active=True, is_deleted=False, status="active",
        ).select_related("current_section")
    }

    def places(student):
        above = ladder.above.get(student.current_class_id)
        section = student.current_section
        return {
            "from_class_id": student.current_class_id, "from_section_id": student.current_section_id,
            "to_class_id": above, "to_section_id": ladder.section(above, section.name if section else ""),
        }

    known, changed = set(), []
    for record in batch.records.all():
        student = studying.get(record.student_id)
        if student is None:
            continue
        known.add(student.id)
        moved = (record.from_class_id, record.from_section_id) != (student.current_class_id, student.current_section_id)
        # A section or class added after the plan was made fills the gap; a choice made by staff stays.
        if moved or not record.to_class_id or not record.to_section_id:
            wanted = places(student)
            if any(getattr(record, key) != value for key, value in wanted.items()):
                for key, value in wanted.items():
                    setattr(record, key, value)
                changed.append(record)
    batch.records.exclude(student_id__in=studying).delete()
    PromotionRecord.objects.bulk_update(changed, ["from_class", "from_section", "to_class", "to_section"], batch_size=200)
    PromotionRecord.objects.bulk_create(
        [PromotionRecord(batch=batch, student=student, **places(student)) for student in studying.values() if student.id not in known],
        ignore_conflicts=True, batch_size=200,
    )
    if batch.status == PromotionBatch.STATUS_DRAFT and studying:
        batch.status = PromotionBatch.STATUS_IN_PROGRESS
        batch.save(update_fields=["status"])


def _names(records, limit=5):
    names = [f"{record.student.first_name} {record.student.last_name}".strip() for record in records[:limit]]
    return ", ".join(names) + (f" and {len(records) - limit} more" if len(records) > limit else "")


def _settle_rolls(students):
    """Give a new number to whoever arrives where theirs is taken. Those listed first keep theirs."""
    sections = {student.current_section_id for student in students if student.current_section_id}
    taken = {}
    for section_id, roll in (
        Student.objects.filter(current_section_id__in=sections, is_deleted=False)
        .exclude(pk__in=[student.pk for student in students]).exclude(roll_no="").values_list("current_section_id", "roll_no")
    ):
        taken.setdefault(section_id, set()).add(roll)
    clashing = []
    for student in students:
        here = taken.setdefault(student.current_section_id, set())
        if student.roll_no and student.roll_no in here:
            clashing.append(student)
        elif student.roll_no:
            here.add(student.roll_no)
    for student in clashing:
        here = taken[student.current_section_id]
        student.roll_no = str(max((int(roll) for roll in here if roll.isdigit()), default=0) + 1)
        here.add(student.roll_no)
    return len(clashing)


@transaction.atomic
def confirm(batch, by):
    """Move everyone at once, or nobody. Returns how many moved up, repeat, wait and got a new roll number."""
    batch = PromotionBatch.objects.select_for_update().get(pk=batch.pk)
    must_be_open(batch)
    refresh(batch)
    records = list(batch.records.select_related("student", "to_class", "to_section", "from_class").order_by(*by_roll("student__"), "student_id"))
    kinds = Counter(record.status for record in records)

    # The last class has nowhere to go: those students pass out through "Leaving School".
    undecided = [record for record in records if record.status == PromotionRecord.STATUS_PENDING and record.to_class_id]
    if undecided:
        raise ValidationError({"detail": f"{len(undecided)} student(s) still need a decision: {_names(undecided)}."})
    up = [record for record in records if record.status == PromotionRecord.STATUS_PROMOTE]
    nowhere = [record for record in up if not record.to_class_id]
    if nowhere:
        raise ValidationError({"detail": f"There is no class after {nowhere[0].from_class}: {_names(nowhere)}. Use Leaving School for students who pass out."})
    no_section = [record for record in up if not record.to_section_id]
    if no_section:
        raise ValidationError({"detail": f"Choose the new section for {len(no_section)} student(s): {_names(no_section)}. Add the section in Foundation if it is missing."})

    # Students who repeat are listed first, so they keep their roll number.
    moving = [record for record in records if record.status == PromotionRecord.STATUS_NOT_PROMOTED] + up
    if not moving:
        raise ValidationError({"detail": "There is nobody to move yet."})
    history, students, now = [], [], timezone.now()
    for record in moving:
        student, going_up = record.student, record.status == PromotionRecord.STATUS_PROMOTE
        reason = record.get_retention_reason_display() or "no reason given"
        move = StudentPromotionHistory(
            student=student, from_class_id=student.current_class_id, from_section_id=student.current_section_id,
            to_class_id=record.to_class_id if going_up else student.current_class_id,
            to_section_id=record.to_section_id if going_up else student.current_section_id,
            from_academic_year_id=batch.academic_year_id, to_academic_year_id=batch.target_year_id,
            note="Promoted" if going_up else f"Repeats the class: {reason}", promoted_by=by,
        )
        history.append(move)
        student.current_class_id, student.current_section_id = move.to_class_id, move.to_section_id
        student.academic_year_id, student.updated_at = batch.target_year_id, now
        students.append(student)
    new_rolls = _settle_rolls(students)
    StudentPromotionHistory.objects.bulk_create(history, batch_size=200)
    Student.objects.bulk_update(students, ["current_class", "current_section", "academic_year", "roll_no", "updated_at"], batch_size=200)
    batch.status, batch.confirmed_at, batch.confirmed_by = PromotionBatch.STATUS_CONFIRMED, now, by
    batch.save(update_fields=["status", "confirmed_at", "confirmed_by"])
    return {"promoted": len(up), "repeat": len(moving) - len(up), "waiting": kinds[PromotionRecord.STATUS_PENDING], "new_rolls": new_rolls}
