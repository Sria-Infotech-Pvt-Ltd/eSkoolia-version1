"""Changing how an exam is marked (its parts, such as Theory 80 + Practical 20) without losing marks already entered."""
from rest_framework.exceptions import ValidationError

from .models import ExamMarkRegisterPart, ExamSetup


def set_parts(school, academic_year, user, exam_term_id, class_id, section_id, subject_id, parts):
    """Make `parts` ([(title, highest mark)]) the exam's parts for one class and subject. Call inside a transaction.

    Marks hang on these rows, so a part that stays is updated in place. A part that has marks can neither
    be removed nor be given a highest mark below one already entered.
    """
    titles = [title for title, _ in parts]
    if len(set(titles)) != len(titles):
        raise ValidationError({"exam_title": "Give each part of the exam a different name."})
    scope = dict(school=school, exam_term_id=exam_term_id, school_class_id=class_id, section_id=section_id, subject_id=subject_id)
    now = {row.exam_title: row for row in ExamSetup.objects.select_for_update().filter(**scope).select_related("subject", "school_class")}

    gone = [row for title, row in now.items() if title not in titles]
    marked = ExamMarkRegisterPart.objects.filter(exam_setup__in=gone).select_related("exam_setup__subject", "exam_setup__school_class").first()
    if marked:
        raise ValidationError({"exam_title": _why(marked.exam_setup, "cannot be removed, because marks are already entered for it.")})
    ExamSetup.objects.filter(pk__in=[row.pk for row in gone]).delete()

    for title, highest in parts:
        row = now.get(title)
        if row is None:
            ExamSetup.objects.create(**scope, academic_year=academic_year, exam_title=title, exam_mark=highest, created_by=user)
        elif row.exam_mark != highest:
            if row.mark_register_parts.filter(marks__gt=highest).exists():
                raise ValidationError({"exam_mark": _why(row, f"cannot be out of {highest:g}, because a higher mark is already entered.")})
            row.exam_mark = highest
            row.save(update_fields=["exam_mark", "updated_at"])


def remove_setup(rows):
    if ExamMarkRegisterPart.objects.filter(exam_setup__in=rows).exists():
        raise ValidationError({"detail": "This exam's setup cannot be deleted, because marks are already entered for it."})
    rows.delete()


def _why(row, reason):
    return f"{row.exam_title} in {row.subject.name}, {row.school_class.name}, {reason}"
