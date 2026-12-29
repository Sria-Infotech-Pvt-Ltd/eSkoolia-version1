"""What a student's profile shows besides the student record itself."""
from django.db.models import Q

from apps.exams.marks import results_of

from .models import Student
from .subjects import subjects_of


def siblings_of(student):
    """Other children of the same parents, in the same school."""
    guardians = set(student.guardian_links.values_list("guardian_id", flat=True)) | {student.guardian_id}
    guardians.discard(None)
    if not guardians:
        return []
    found = Student.objects.filter(
        Q(guardian_id__in=guardians) | Q(guardian_links__guardian_id__in=guardians),
        school_id=student.school_id, is_deleted=False,
    ).exclude(pk=student.pk).select_related("current_class", "current_section").distinct().order_by("first_name", "id")
    return [
        {
            "id": s.pk,
            "name": " ".join(filter(None, [s.first_name, s.last_name])),
            "admission_no": s.admission_no,
            "class_name": s.current_class.name if s.current_class else "",
            "section_name": s.current_section.name if s.current_section else "",
        }
        for s in found
    ]


def overview_of(student, *, with_marks):
    group = student.student_group
    return {
        "academic_year": student.academic_year.name if student.academic_year else "",
        "class_name": student.current_class.name if student.current_class else "",
        "section_name": student.current_section.name if student.current_section else "",
        "house": group.name if group and group.type == "HOUSE" else "",
        "subjects": subjects_of(student),
        "siblings": siblings_of(student),
        "marks": results_of(student, published_only=False) if with_marks else None,  # None: this person may not see marks
    }
