"""Finding a student at the front desk: by the student, by a parent, or by the number that is calling."""
import re

from django.db.models import Prefetch, Q

from apps.core.name_search import full_name_q

from .models import Student, StudentGuardian

ENOUGH = 8  # lines in the list under the box


def class_of(student):
    return " ".join(part.name for part in (student.current_class, student.current_section) if part)


def find_students(school_id, text):
    """Up to eight students here now. Matches the student's name or admission number, a parent's name, or a phone number."""
    text = " ".join(str(text or "").split())
    if len(text) < 2:
        return []
    digits = re.sub(r"\D", "", text)[-10:]
    found = full_name_q(text) | Q(admission_no__icontains=text)
    for path in ("guardian", "guardian_links__guardian"):
        words = Q()
        for word in text.split():
            words &= Q(**{f"{path}__full_name__icontains": word})
        found |= words | (Q(**{f"{path}__phone__contains": digits}) if len(digits) >= 5 else Q(pk__in=[]))
    if len(digits) >= 5:
        found |= Q(phone__contains=digits) | Q(emergency_contact_phone__contains=digits)
    ids = Student.objects.filter(found, school_id=school_id, status="active", is_deleted=False).values("pk")
    return list(Student.objects.filter(pk__in=ids).select_related("current_class", "current_section", "guardian").prefetch_related(
        Prefetch("guardian_links", queryset=StudentGuardian.objects.select_related("guardian"))).order_by("first_name", "last_name", "pk")[:ENOUGH])


def contacts_of(student):
    """Whom to call about this student, the main parent first and nobody twice: [{name, relation, phone}]."""
    main = [student.guardian] if student.guardian_id else []
    people = [(g.full_name, g.relation, g.phone) for g in main + [link.guardian for link in student.guardian_links.all()]]
    people.append((student.emergency_contact_name, "Emergency contact", student.emergency_contact_phone))
    seen, contacts = set(), []
    for name, relation, phone in people:
        key = re.sub(r"\D", "", phone or "")[-10:]
        if key and key not in seen:
            seen.add(key)
            contacts.append({"name": name or relation, "relation": relation.capitalize() or "Parent", "phone": phone})
    return contacts


def student_line(student):
    return {
        "id": student.pk, "name": f"{student.first_name} {student.last_name}".strip(), "class_name": class_of(student), "admission_no": student.admission_no,
        "contacts": contacts_of(student),
    }
