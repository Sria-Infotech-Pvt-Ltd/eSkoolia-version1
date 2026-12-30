"""Who sat an exam. The office and the teachers read and save it here, one register per section."""
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.models import Class, Subject

from .marks import in_roll_order, students_in
from .models import ExamAttendance, ExamAttendanceChild, ExamRoutine, ExamType


def _children(school_id, exam_term_id, class_id, subject_id):
    return ExamAttendanceChild.objects.filter(
        attendance__school_id=school_id, attendance__exam_term_id=exam_term_id,
        attendance__school_class_id=class_id, attendance__subject_id=subject_id)


def sheet(school_id, exam_term_id, class_id, subject_id, section_id=None):
    """[(student, "P" / "A" / "")] in roll order; "" is a child nobody has called yet."""
    called = dict(_children(school_id, exam_term_id, class_id, subject_id).order_by("id").values_list("student_id", "attendance_type"))
    return [(student, called.get(student.pk, "")) for student in in_roll_order(students_in(school_id, class_id, section_id))]


def slots_of(school_id, exam_term_id, class_id, subject_id, section_id=None):
    slots = ExamRoutine.objects.filter(school_id=school_id, exam_term_id=exam_term_id, school_class_id=class_id, subject_id=subject_id)
    return slots.filter(Q(section_id=section_id) | Q(section__isnull=True)) if section_id else slots


def save(*, school, academic_year, exam_term_id, class_id, subject_id, called, section_id=None):
    """`called` is {student id: "P" or "A"}. Children who are not in it keep what they had."""
    if not (ExamType.objects.filter(school=school, pk=exam_term_id).exists() and Class.objects.filter(school=school, pk=class_id).exists()
            and Subject.objects.filter(school=school, pk=subject_id).exists()):
        raise ValidationError({"detail": "Choose an exam, class and subject of your school."})
    days = list(slots_of(school.id, exam_term_id, class_id, subject_id, section_id).order_by("exam_date").values_list("exam_date", flat=True))
    if not days:
        raise ValidationError({"detail": "This exam is not on the timetable yet. Plan it in Schedule & Logistics first."})
    if days[0] > timezone.localdate():
        raise ValidationError({"detail": f"This exam is on {days[0]:%d/%m/%Y}. The roll call opens on that day."})
    if any(kind not in ("P", "A") for kind in called.values()):
        raise ValidationError({"detail": "Mark every student Present or Absent."})
    by_section = {}
    for student in students_in(school.id, class_id, section_id).filter(pk__in=called):
        by_section.setdefault(student.current_section_id, []).append(student)
    if not by_section:
        raise ValidationError({"detail": "None of these students are in this class any more. Please open the page again."})
    with transaction.atomic():
        saved = 0
        for section, students in by_section.items():
            register, _ = ExamAttendance.objects.get_or_create(
                school=school, exam_term_id=exam_term_id, school_class_id=class_id, section_id=section, subject_id=subject_id,
                defaults={"academic_year": academic_year})
            _children(school.id, exam_term_id, class_id, subject_id).filter(student__in=students).delete()
            ExamAttendanceChild.objects.bulk_create([ExamAttendanceChild(
                attendance=register, student=one, student_record_id=one.pk, school_class_id=class_id, section_id=section, attendance_type=called[one.pk],
            ) for one in students])
            saved += len(students)
    return saved
