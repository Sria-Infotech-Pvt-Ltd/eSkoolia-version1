"""The second look a mark gets before parents see it.

A mark is flagged when it is a zero, or far from the same child's last result in that subject. The office
approves it, or gives it back: the sheet opens again for the teacher, and the result waits until that mark
has been saved once more. The report card setup decides when marks are checked: as they come in, all at
once before publishing, or never.
"""
from decimal import Decimal

from django.db.models import Count, F, Q
from django.utils import timezone

from . import marks
from .models import ExamMarkRegister, ExamResultModerationFlag as Flag, ExamSetup, ReportCardSetting
from .report_card import setting_for

FAR = 35  # percentage points between two exams that deserve a second look


def _full_marks(school_id, terms, classes):
    """{(exam, class, section, subject): (full marks, number of columns)}"""
    full = {}
    for setup in ExamSetup.objects.filter(school_id=school_id, exam_term_id__in=terms, school_class_id__in=classes):
        key = (setup.exam_term_id, setup.school_class_id, setup.section_id, setup.subject_id)
        total, columns = full.get(key, (Decimal("0"), 0))
        full[key] = (total + setup.exam_mark, columns + 1)
    return full


def _key(register):
    return (register.exam_term_id, register.school_class_id, register.section_id, register.subject_id)


def _percent(register, full):
    total, _ = full.get(_key(register), (0, 0))
    return register.total_marks * 100 / total if total else None


def check(school_id, registers):
    """Flag what looks odd in these mark rows. A mark that was already looked at is not flagged again."""
    registers = list(registers.filter(is_absent=False).select_related("subject").annotate(entered=Count("parts")))
    if not registers:
        return
    before = list(ExamMarkRegister.objects.filter(
        school_id=school_id, is_absent=False, student_id__in={r.student_id for r in registers},
        subject_id__in={r.subject_id for r in registers}, exam_term_id__lt=max(r.exam_term_id for r in registers),
    ).select_related("exam_term").order_by("exam_term_id", "id"))
    full = _full_marks(school_id, {r.exam_term_id for r in registers + before}, {r.school_class_id for r in registers + before})
    earlier = {}
    for one in before:
        earlier.setdefault((one.student_id, one.subject_id), []).append(one)
    seen = {}
    for flag in Flag.objects.filter(mark_register__in=registers):
        seen.setdefault(flag.mark_register_id, []).append(flag)

    new, settled = [], []
    for register in registers:
        out_of, columns = full.get(_key(register), (0, 0))
        percent, flags = _percent(register, full), seen.get(register.pk, [])
        reason = detail = ""
        if percent is not None and not 0 < register.entered < columns:
            last = next((one for one in reversed(earlier.get((register.student_id, register.subject_id), []))
                         if one.exam_term_id < register.exam_term_id and _percent(one, full) is not None), None)
            if register.total_marks == 0:
                reason, detail = "Zero marks", f"{register.subject.name}: 0 of {out_of.normalize():f}. Was the student absent?"
            elif last is not None and abs(percent - _percent(last, full)) >= FAR:
                reason = "Far from the last result"
                detail = f"{register.subject.name}: {percent:.0f}% now, {_percent(last, full):.0f}% in {last.exam_term.title}"
        detail = detail[:255]
        settled += [flag.pk for flag in flags if flag.status == Flag.STATUS_PENDING and flag.detail != detail]
        known = any(
            flag.detail == detail and (flag.status != Flag.STATUS_REJECTED or register.updated_at <= flag.resolved_at) for flag in flags)
        if reason and not known:
            new.append(Flag(
                school_id=school_id, exam_term_id=register.exam_term_id, school_class_id=register.school_class_id,
                section_id=register.section_id, student_id=register.student_id, mark_register=register, reason=reason, detail=detail))
    Flag.objects.filter(pk__in=settled).delete()  # the mark was changed, so the question is gone
    Flag.objects.bulk_create(new)


def _marks_of(school_id, exam_term_id, class_id, section_id):
    rows = ExamMarkRegister.objects.filter(school_id=school_id, exam_term_id=exam_term_id, school_class_id=class_id)
    return rows.filter(section_id=section_id) if section_id else rows


def after_saving(school_id, registers):
    if setting_for(school_id).moderation_workflow == ReportCardSetting.WORKFLOW_AS_YOU_GO:
        check(school_id, registers)


def before_publishing(school_id, exam_term_id, class_id, section_id=None):
    """(flags to decide, "Name (Subject)" of marks given back and not saved again yet)"""
    if setting_for(school_id).moderation_workflow == ReportCardSetting.WORKFLOW_BULK:
        check(school_id, _marks_of(school_id, exam_term_id, class_id, section_id))
    flags = Flag.objects.filter(school_id=school_id, exam_term_id=exam_term_id, school_class_id=class_id)
    if section_id:
        flags = flags.filter(section_id=section_id)
    back = flags.filter(Q(mark_register__updated_at__lte=F("resolved_at")), status=Flag.STATUS_REJECTED).select_related("student", "mark_register__subject")
    names = dict.fromkeys(f"{f.student.first_name} {f.student.last_name}".strip() + f" ({f.mark_register.subject.name})" for f in back)
    return flags.filter(status=Flag.STATUS_PENDING).count(), list(names)


def decide(flag, *, approved, by):
    flag.status = Flag.STATUS_APPROVED if approved else Flag.STATUS_REJECTED
    flag.resolved_by, flag.resolved_at = by, timezone.now()
    flag.save(update_fields=["status", "resolved_by", "resolved_at", "updated_at"])
    register = flag.mark_register
    if approved or register is None:
        return
    teacher = register.submitted_by or register.created_by
    marks.unlock(school=flag.school, exam_term_id=register.exam_term_id, class_id=register.school_class_id,
                 section_id=register.section_id, subject_id=register.subject_id)
    from apps.communication import events
    events.mark_given_back(flag, teacher)
