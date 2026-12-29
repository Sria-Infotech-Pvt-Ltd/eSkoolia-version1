"""The subjects one student studies: the class's compulsory ones plus those chosen for the student."""
from apps.academics.models import ClassSubjectEntry

from .models import StudentSubjectAssignment


def subjects_of(student):
    if not student.current_class_id:
        return []
    rows = [
        {"name": name, "category": "Compulsory", "chosen": False}
        for name in ClassSubjectEntry.objects.filter(
            school_id=student.school_id, school_class_id=student.current_class_id, active_status=True, subject_type=ClassSubjectEntry.TYPE_CORE
        ).order_by("name").values_list("name", flat=True)
    ]
    seen = {row["name"].lower() for row in rows}
    chosen = StudentSubjectAssignment.objects.filter(student=student, school_class_id=student.current_class_id)
    order = [key for key, _ in StudentSubjectAssignment.CATEGORY_CHOICES] + [""]
    for item in sorted(chosen.select_related("subject"), key=lambda a: (order.index(a.category or ""), a.subject.name)):
        if item.subject.name.lower() not in seen:
            seen.add(item.subject.name.lower())
            rows.append({"name": item.subject.name, "category": item.get_category_display() or "Subject", "chosen": item.is_optional})
    return rows
