"""Who is class teacher of a student's section this year."""
from django.db.models import Q

from .models import ClassTeacherAssignment


def class_teachers_of(student):
    from apps.teacher_portal.utils import get_current_academic_year

    if not student.current_class_id:
        return []
    rows = ClassTeacherAssignment.objects.filter(
        school_id=student.school_id, school_class_id=student.current_class_id, section_id=student.current_section_id,
        active_status=True, teacher__is_active=True,
    ).select_related("teacher")
    year = get_current_academic_year(student.school)
    if year:
        rows = rows.filter(Q(academic_year=year) | Q(academic_year__isnull=True))
    return list({row.teacher_id: row.teacher for row in rows}.values())
