"""Exam days and admit cards as a family sees them."""
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.models import AcademicYear
from apps.students.models import Student

from .models import AdmitCard, AdmitCardSetting, ExamAdmitCardFeeOverride, ExamFeeGate, ExamRoutine, ExamSetup, ExamType

SHOWN = ("student_photo", "student_name", "admission_no", "class_section", "exam_name", "academic_year_label", "principal_signature",
         "guardian_name", "class_teacher_signature", "school_address", "admit_sub_title", "description")


def _slots(school_id, class_id, section_id):
    return ExamRoutine.objects.filter(
        Q(section_id=section_id) | Q(section__isnull=True), school_id=school_id, school_class_id=class_id,
    ).select_related("subject", "exam_term").order_by("exam_date", "start_time")


def _paper(slot):
    return {"subject": slot.subject.name, "date": slot.exam_date.isoformat(), "start_time": f"{slot.start_time:%H:%M}",
            "end_time": f"{slot.end_time:%H:%M}", "room": slot.room}


def papers_of(school_id, exam_term_id, class_id, section_id):
    return [_paper(slot) for slot in _slots(school_id, class_id, section_id).filter(exam_term_id=exam_term_id)]


def setting_of(school_id):
    rows = AdmitCardSetting.objects.filter(school_id=school_id)
    return rows.filter(academic_year__is_current=True).first() or rows.first() or AdmitCardSetting(school_id=school_id)


def tell_parents(school, exam_term_id, student_ids, *, by):
    setting = setting_of(school.id)
    if not student_ids or not (setting.parent_download and setting.parent_notification):
        return
    from apps.communication import events

    events.admit_cards_out(school, ExamType.objects.get(pk=exam_term_id, school=school),
                           Student.objects.filter(pk__in=student_ids, school=school).select_related("guardian__user"), by)


def make_all(school, exam, year, user):
    """Cards for everybody who has an exam day. Whoever must wait (unpaid fees, no timetable yet) is counted, not refused. Call inside a transaction."""
    sitting, dated = _everybody(ExamSetup, school, exam), _everybody(ExamRoutine, school, exam)
    if not dated:
        raise ValidationError({"detail": "Make the timetable first. The admit cards show its days."})
    students = Student.objects.filter(school=school, is_active=True, is_deleted=False)
    without_days = students.filter(sitting).exclude(dated).count() if sitting else 0
    have = set(AdmitCard.objects.filter(school=school, exam_term=exam).values_list("student_id", flat=True))
    waiting = [one for one in students.filter(dated) if one.pk not in have]
    held = {one.pk for one in waiting if _owes(one, exam.pk)}
    new = [one.pk for one in waiting if one.pk not in held]
    AdmitCard.objects.bulk_create([AdmitCard(school=school, academic_year=year, exam_term=exam, student_id=pk, student_record_id=pk, created_by=user) for pk in new], batch_size=500)
    tell_parents(school, exam.pk, new, by=user)
    return {"made": len(new), "already": len(have), "held_back": len(held), "without_days": without_days}


def _everybody(model, school, exam):
    """The students of every class and section that has a row of this exam."""
    who = Q()
    for class_id, section_id in model.objects.filter(school=school, exam_term=exam).order_by().values_list("school_class_id", "section_id").distinct():
        who |= Q(current_class_id=class_id, current_section_id=section_id) if section_id else Q(current_class_id=class_id)
    return who


def _owes(student, exam_term_id):
    """The school holds admit cards back for unpaid fees, and nobody made an exception for this child."""
    from apps.fees.services import FeeService

    return (ExamFeeGate.objects.filter(school_id=student.school_id, is_enabled=True).exists()
            and FeeService.student_balance(student=student) > 0
            and not ExamAdmitCardFeeOverride.objects.filter(school_id=student.school_id, exam_term_id=exam_term_id, student=student).exists())


def exams_of(student):
    """This year's exams of a child, the next one first, each with its days and what can be said about the admit card."""
    answer = {
        "exams": [], "setting": None,
        "student": {
            "name": f"{student.first_name} {student.last_name}".strip(), "admission_no": student.admission_no, "roll_no": student.roll_no or "",
            "class_name": "-".join(filter(None, [student.current_class.name if student.current_class_id else "", student.current_section.name if student.current_section_id else ""])),
            "photo": student.photo or None, "guardian_name": student.guardian.full_name if student.guardian_id else "",
        },
    }
    if not student.current_class_id:
        return answer
    year, setting, today = AcademicYear.objects.filter(school_id=student.school_id, is_current=True).first(), setting_of(student.school_id), timezone.localdate()
    slots = _slots(student.school_id, student.current_class_id, student.current_section_id).filter(exam_term__active_status=True)
    cards = AdmitCard.objects.filter(student=student, school_id=student.school_id)
    if year:
        slots, cards = slots.filter(exam_date__range=(year.start_date, year.end_date)), cards.filter(academic_year=year)
    given, exams = set(cards.values_list("exam_term_id", flat=True)), {}
    for slot in slots:
        exams.setdefault(slot.exam_term_id, {"exam_id": slot.exam_term_id, "exam": slot.exam_term.title, "papers": []})["papers"].append(_paper(slot))
    for exam in exams.values():
        exam["first"], exam["last"] = exam["papers"][0]["date"], exam["papers"][-1]["date"]
        exam["over"], exam["admit_card"], exam["note"] = exam["last"] < today.isoformat(), False, ""
        if exam["over"]:
            continue
        if not setting.parent_download:
            exam["note"] = "The school hands out admit cards itself."
        elif exam["exam_id"] in given:
            exam["admit_card"] = True
        elif _owes(student, exam["exam_id"]):
            exam["note"] = "The admit card is held back because fees are due. Please contact the school office."
        else:
            exam["note"] = "The admit card can be downloaded here once the school has made it."
    coming = sorted((one for one in exams.values() if not one["over"]), key=lambda one: one["first"])
    over = sorted((one for one in exams.values() if one["over"]), key=lambda one: one["last"], reverse=True)
    answer["exams"] = coming + over
    if any(one["admit_card"] for one in coming):
        answer["setting"] = {name: getattr(setting, name) for name in SHOWN}
    return answer
