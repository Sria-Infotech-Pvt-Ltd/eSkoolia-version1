"""The marks of one subject in one class, whoever types them, and how they are read back.

The office and the teachers save through `save_marks`, and every page that shows a child's marks
reads `results_of`, so a mark means the same everywhere. An empty box is "not entered yet": it is
never turned into a zero.
"""
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.db.models import Count
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.students.models import Student

from .models import (
    ExamAttendanceChild,
    ExamGradeScale,
    ExamGradeScaleGroup,
    ExamMarkRegister,
    ExamMarkRegisterPart,
    ExamResultPublish,
    ExamRoutine,
    ExamSetup,
)

HUNDRED, CENT = Decimal("100"), Decimal("0.01")


def scales_of(school_id):
    """The school's default grade table, or every band when none is marked as default."""
    bands = list(ExamGradeScale.objects.filter(school_id=school_id).select_related("group").order_by("-min_percent"))
    return [band for band in bands if band.group_id and band.group.is_default] or bands


def grade_for(scales, percent):
    """The highest band the mark reaches. Tables often jump from 89 to 90, so 89.5 belongs to the lower one."""
    return max((band for band in scales if band.min_percent <= percent), key=lambda band: band.min_percent, default=None)


def students_in(school_id, class_id, section_id=None):
    found = Student.objects.filter(school_id=school_id, current_class_id=class_id, is_active=True, is_deleted=False)
    return found.filter(current_section_id=section_id) if section_id else found


def in_roll_order(students):
    """1, 2, 10 rather than 1, 10, 2; students without a number come last, by name."""
    def place(student):
        roll = (student.roll_no or "").strip()
        return (not roll, int(roll) if roll.isdecimal() else float("inf"), roll, student.first_name.lower(), student.id)
    return sorted(students, key=place)


def absent_on_exam_day(school_id, exam_term_id, class_id, subject_id):
    """Students the exam-day register marked absent; the marks sheet starts with them already absent."""
    return set(ExamAttendanceChild.objects.filter(
        attendance__school_id=school_id, attendance__exam_term_id=exam_term_id, attendance__school_class_id=class_id,
        attendance__subject_id=subject_id, attendance_type="A",
    ).values_list("student_id", flat=True))


def _setups(school_id, exam_term_id, class_id, subject_id):
    return list(ExamSetup.objects.filter(school_id=school_id, exam_term_id=exam_term_id, school_class_id=class_id, subject_id=subject_id).order_by("id"))


def _read(raw, name, setup):
    """A typed mark, None when the box was left empty."""
    text = "" if raw is None else str(raw).strip()
    if not text:
        return None
    try:
        mark = Decimal(text)
    except InvalidOperation:
        mark = Decimal("NaN")
    if not mark.is_finite() or not 0 <= mark <= setup.exam_mark:
        raise ValidationError({"detail": f"{name}: marks for {setup.exam_title} must be between 0 and {setup.exam_mark.normalize():f}. Nothing was saved."})
    return mark.quantize(CENT)


def save_marks(*, school, academic_year, exam_term_id, class_id, subject_id, rows, by, section_id=None, change_locked=False):
    """Save `rows` ([{student, marks: {setup id: mark}, absent, remarks}]). Everything is checked before anything is written.

    A sheet that was handed in is refused unless `change_locked`, which only the office uses.
    """
    setups = _setups(school.id, exam_term_id, class_id, subject_id)
    if not setups:
        raise ValidationError({"detail": "This exam has no marks set up for this class and subject yet. Set it up in Exam Setup first."})
    title_of = {str(setup.id): setup.exam_title for setup in setups}
    own_setups = {}
    for setup in setups:
        own_setups.setdefault(setup.section_id, {})[setup.exam_title] = setup
    students = {student.id: student for student in students_in(school.id, class_id, section_id)}

    plan = []
    for row in rows:
        student = students.get(int(row["student"])) if str(row.get("student") or "").isdigit() else None
        if student is None:
            continue
        # The sheet for a whole class shows one section's columns; each mark goes to the child's own section.
        own, name, entered = own_setups.get(student.current_section_id, {}), f"{student.first_name} {student.last_name}".strip(), {}
        absent = bool(row.get("absent"))
        for key, raw in ({} if absent else row.get("marks") or {}).items():
            title = title_of.get(str(key))
            if title is None or raw in (None, ""):
                continue
            if title not in own:
                raise ValidationError({"detail": f"{name}: {title} is not set up for this section. Nothing was saved."})
            mark = _read(raw, name, own[title])
            if mark is not None:
                entered[own[title]] = mark
        plan.append((student, own, entered, absent, str(row.get("remarks") or "").strip()[:255]))

    scales, saved, waiting, partly = scales_of(school.id), 0, 0, 0
    with transaction.atomic():
        before, spare = {}, []
        for register in ExamMarkRegister.objects.select_for_update().filter(
            school=school, exam_term_id=exam_term_id, school_class_id=class_id, subject_id=subject_id, student_id__in=[one[0].id for one in plan],
        ).order_by("id"):
            if register.student_id in before:
                spare.append(before[register.student_id].pk)  # left over from another section; one sheet per student
            before[register.student_id] = register
        if not change_locked and any(register.is_locked for register in before.values()):
            raise ValidationError({"detail": "These marks are already handed in. Ask the office to give them back to you first."})
        ExamMarkRegister.objects.filter(pk__in=spare).delete()
        filled = set(ExamMarkRegisterPart.objects.filter(register__in=before.values()).values_list("register_id", flat=True))
        parts = []
        for student, own, entered, absent, remarks in plan:
            register = before.get(student.id)
            if not (absent or entered):
                if register and register.total_marks and register.pk not in filled:
                    saved += 1  # brought in from elsewhere as a total only: there are no boxes to read, so keep it
                    continue
                waiting += 1
                if register:
                    register.delete()  # the boxes were emptied again
                continue
            if register is None:
                register = ExamMarkRegister(school=school, exam_term_id=exam_term_id, school_class_id=class_id, subject_id=subject_id, student=student)
            full, total = sum(setup.exam_mark for setup in own.values()), sum(entered.values(), Decimal("0"))
            complete = bool(own) and len(entered) == len(own) and full > 0
            partly += not (absent or complete)
            grade = grade_for(scales, total * HUNDRED / full) if complete else None  # half a mark sheet has no grade
            register.section_id, register.academic_year, register.student_record_id = student.current_section_id, academic_year, student.id
            register.is_absent, register.total_marks, register.teacher_remarks, register.created_by = absent, total, remarks, by
            register.total_gpa_point, register.total_gpa_grade = (grade.gpa, grade.name) if grade else (Decimal("0"), "")
            register.save()
            parts += [ExamMarkRegisterPart(register=register, exam_setup=setup, marks=mark) for setup, mark in entered.items()]
            saved += 1
        ExamMarkRegisterPart.objects.filter(register__in=[one for one in before.values() if one.pk]).delete()
        ExamMarkRegisterPart.objects.bulk_create(parts, batch_size=500)
        from . import moderation  # reads this module too
        moderation.after_saving(school.id, ExamMarkRegister.objects.filter(
            school=school, exam_term_id=exam_term_id, school_class_id=class_id, subject_id=subject_id, student_id__in=[one[0].id for one in plan]))
    return {"saved": saved, "not_entered": waiting, "partly_entered": partly}


def sheet(school_id, exam_term_id, class_id, subject_id, section_id=None):
    """What the marks page shows: the columns, and per student the marks, absence and whether it is locked."""
    setups = _setups(school_id, exam_term_id, class_id, subject_id)
    columns = {}
    for setup in setups:
        if not section_id or setup.section_id == section_id:
            columns.setdefault(setup.exam_title, setup)
    absent = absent_on_exam_day(school_id, exam_term_id, class_id, subject_id)
    students = students_in(school_id, class_id, section_id)
    registers = {
        register.student_id: register
        for register in ExamMarkRegister.objects.filter(
            school_id=school_id, exam_term_id=exam_term_id, school_class_id=class_id, subject_id=subject_id, student__in=students,
        ).prefetch_related("parts__exam_setup").order_by("id")
    }
    rows = {}
    for student in students:
        register = registers.get(student.id)
        marks = {
            str(columns[part.exam_setup.exam_title].id): str(part.marks)
            for part in register.parts.all() if part.exam_setup.exam_title in columns
        } if register else {}
        rows[student.id] = {
            "register": register, "marks": marks,
            "is_absent": register.is_absent if register else student.id in absent,
            "is_locked": bool(register and register.is_locked),
        }
    return list(columns.values()), rows


def half_done(school, exam_term_id, class_id, section_id=None):
    """Who has only some of their marks in a subject, as "Name (Subject)". Such a result must not go out to parents."""
    size = {}
    for setup in ExamSetup.objects.filter(school=school, exam_term_id=exam_term_id, school_class_id=class_id):
        size[(setup.section_id, setup.subject_id)] = size.get((setup.section_id, setup.subject_id), 0) + 1
    registers = ExamMarkRegister.objects.filter(
        school=school, exam_term_id=exam_term_id, school_class_id=class_id, is_absent=False,
    ).select_related("student", "subject").annotate(entered=Count("parts"))
    return [
        f"{one.student.first_name} {one.student.last_name}".strip() + f" ({one.subject.name})"
        for one in (registers.filter(section_id=section_id) if section_id else registers)
        if 0 < one.entered < size.get((one.section_id, one.subject_id), 0)
    ]


def lock(*, school, exam_term_id, class_id, section_id, subject_id, by):
    """Hand the finished sheet in. Refused while a student has neither a full set of marks nor an absence."""
    columns, rows = sheet(school.id, exam_term_id, class_id, subject_id, section_id)
    open_ids = [key for key, row in rows.items() if not (row["register"] and (row["is_absent"] or len(row["marks"]) == len(columns)))]
    if open_ids:
        names = [f"{one.first_name} {one.last_name}".strip() for one in in_roll_order(Student.objects.filter(pk__in=open_ids))[:5]]
        more = f" and {len(open_ids) - 5} more" if len(open_ids) > 5 else ""
        raise ValidationError({"detail": f"Save marks or tick Absent for {', '.join(names)}{more} first."})
    return ExamMarkRegister.objects.filter(pk__in=[row["register"].pk for row in rows.values()]).update(
        is_locked=True, locked_at=timezone.now(), submitted_by=by)


def unlock(*, school, exam_term_id, class_id, section_id, subject_id):
    sheets = ExamMarkRegister.objects.filter(school=school, exam_term_id=exam_term_id, school_class_id=class_id, subject_id=subject_id, is_locked=True)
    return (sheets.filter(section_id=section_id) if section_id else sheets).update(is_locked=False, locked_at=None, submitted_by=None)


def average_percents(school_id, class_id, student_ids, *, academic_year=None, subject_ids=None):
    """{student id: average percent of the marks entered this year}; absences and half-filled sheets do not count."""
    registers = ExamMarkRegister.objects.filter(
        school_id=school_id, school_class_id=class_id, student_id__in=student_ids, is_absent=False).annotate(entered=Count("parts"))
    if academic_year:
        registers = registers.filter(academic_year=academic_year)
    if subject_ids is not None:
        registers = registers.filter(subject_id__in=subject_ids)
    full = {}
    for setup in ExamSetup.objects.filter(school_id=school_id, school_class_id=class_id):
        total, columns = full.get((setup.exam_term_id, setup.section_id, setup.subject_id), (Decimal("0"), 0))
        full[(setup.exam_term_id, setup.section_id, setup.subject_id)] = (total + setup.exam_mark, columns + 1)
    percents = {}
    for register in registers:
        out_of, columns = full.get((register.exam_term_id, register.section_id, register.subject_id), (0, 0))
        if out_of and not 0 < register.entered < columns:
            percents.setdefault(register.student_id, []).append(register.total_marks * HUNDRED / out_of)
    return {student_id: round(float(sum(all_) / len(all_)), 1) for student_id, all_ in percents.items()}


def results_of(student, *, published_only):
    """Every subject mark of a student, newest exam first. Parents only see exams whose result is published."""
    registers = list(ExamMarkRegister.objects.filter(student=student, school_id=student.school_id).select_related(
        "exam_term", "subject", "academic_year").prefetch_related("parts__exam_setup").order_by("-exam_term_id", "subject__name"))
    if published_only:
        out = set(ExamResultPublish.objects.filter(school_id=student.school_id, is_published=True).values_list("exam_term_id", "school_class_id", "section_id"))
        registers = [r for r in registers if {(r.exam_term_id, r.school_class_id, r.section_id), (r.exam_term_id, r.school_class_id, None)} & out]
    if not registers:
        return []
    terms, classes = {r.exam_term_id for r in registers}, {r.school_class_id for r in registers}
    full = {}
    for setup in ExamSetup.objects.filter(school_id=student.school_id, exam_term_id__in=terms, school_class_id__in=classes):
        key = (setup.exam_term_id, setup.school_class_id, setup.section_id, setup.subject_id)
        full[key] = full.get(key, Decimal("0")) + setup.exam_mark
    dates = {}
    for routine in ExamRoutine.objects.filter(school_id=student.school_id, exam_term_id__in=terms, school_class_id__in=classes).order_by("-exam_date"):
        dates[(routine.exam_term_id, routine.school_class_id, routine.section_id, routine.subject_id)] = routine.exam_date
    group = ExamGradeScaleGroup.objects.filter(school_id=student.school_id).order_by("-is_default", "id").first()
    pass_percent = group.min_pass_percent if group else Decimal("33")
    scales, rows = scales_of(student.school_id), []
    for register in registers:
        key = (register.exam_term_id, register.school_class_id, register.section_id, register.subject_id)
        out_of = full.get(key) or sum((part.exam_setup.exam_mark for part in register.parts.all()), Decimal("0"))
        need = (out_of * pass_percent / HUNDRED).quantize(CENT)
        grade = grade_for(scales, register.total_marks * HUNDRED / out_of) if out_of and not register.is_absent else None
        term = register.exam_term.title
        if register.academic_year_id and register.academic_year_id != student.academic_year_id:
            term = f"{term} ({register.academic_year.name})"
        rows.append({
            "subject": register.subject.name, "term": term, "exam_name": term,
            "obtained": float(register.total_marks), "full_marks": float(out_of), "pass_marks": float(need),
            "absent": register.is_absent, "exam_date": dates[key].isoformat() if key in dates else None,
            "grade": register.total_gpa_grade or (grade.name if grade else ""),
            "pass_fail": "Absent" if register.is_absent else "Pass" if register.total_marks >= need else "Fail",
            "remarks": register.teacher_remarks, "exam_term_id": register.exam_term_id, "academic_year_id": register.academic_year_id,
        })
    return rows
