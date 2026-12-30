"""Who sits where on an exam day, room by room. Where classes share a room, neighbours write different papers."""
from itertools import zip_longest

from apps.students.models import Student

from .clashes import person
from .models import ExamRoutine


def _roll(row):
    return (not row["roll_no"], len(row["roll_no"] or ""), row["roll_no"] or "", row["first_name"] or "", row["last_name"] or "")


def day(school_id, exam_term_id, date):
    """[{room, start, end, invigilators, papers, seats: [{seat, name, roll_no, admission_no, class_name, subject}]}]"""
    slots = list(ExamRoutine.objects.filter(school_id=school_id, exam_term_id=exam_term_id, exam_date=date).select_related(
        "school_class", "section", "subject", "teacher").order_by("start_time", "school_class__numeric_order", "school_class__name", "section__name"))
    pupils = {}
    for row in Student.objects.filter(school_id=school_id, is_active=True, is_deleted=False, current_class__in={slot.school_class_id for slot in slots}).values(
            "id", "first_name", "last_name", "roll_no", "admission_no", "current_class_id", "current_section_id", "current_section__name"):
        pupils.setdefault(row["current_class_id"], []).append(row)
    rooms = {}
    for slot in slots:
        key = (slot.start_time, slot.end_time, (slot.room or "").strip().upper() or f"none-{slot.pk}")
        room = rooms.setdefault(key, {"room": slot.room or "", "start": f"{slot.start_time:%H:%M}", "end": f"{slot.end_time:%H:%M}", "invigilators": [], "papers": [], "rows": []})
        if slot.teacher_id and person(slot.teacher) not in room["invigilators"]:
            room["invigilators"].append(person(slot.teacher))
        room["papers"].append(f"{slot.school_class.name}{'-' + slot.section.name if slot.section_id else ''} {slot.subject.name}")
        room["rows"].append([{
            "student": row["id"], "name": f"{row['first_name'] or ''} {row['last_name'] or ''}".strip(), "roll_no": row["roll_no"] or "", "admission_no": row["admission_no"] or "",
            "class_name": f"{slot.school_class.name}-{row['current_section__name'] or ''}".rstrip("-"), "subject": slot.subject.name,
        } for row in sorted(pupils.get(slot.school_class_id, []), key=_roll) if not slot.section_id or row["current_section_id"] == slot.section_id])
    answer = []
    for room in rooms.values():
        seats = [one for row in zip_longest(*room.pop("rows")) for one in row if one]
        answer.append({**room, "seats": [{"seat": n, **one} for n, one in enumerate(seats, 1)]})
    return answer
