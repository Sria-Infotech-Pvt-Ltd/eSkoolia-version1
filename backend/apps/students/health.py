"""A student's medical information, as filled in on the onboarding form. It is stored once, on the student.

Teachers, the sick bay, the office and the parent all read it from here. After enrolment only a school admin
may change it: see `refuse_medical_change`.
"""
from datetime import timedelta
from decimal import Decimal

from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

BRIEF = ("allergies", "medical_conditions", "current_medications")  # what `health_brief` needs
MEDICAL_FIELDS = (*BRIEF, "treating_doctor", "medical_notes", "vaccinations", "vision", "height_cm", "weight_kg")
KEPT = (*MEDICAL_FIELDS, "blood_group", "emergency_contact_name", "emergency_contact_phone", "is_pwd", "disability_types", "disability_percent",
        "disability_accommodations", "disability_notes")  # every change of these is kept in StudentMedicalChange
LABELS = {
    "medical_conditions": "Medical conditions", "current_medications": "Medicines", "vision": "Vision", "height_cm": "Height (cm)", "weight_kg": "Weight (kg)",
    "treating_doctor": "Doctor", "is_pwd": "Specially abled", "disability_percent": "Disability (%)", "disability_accommodations": "Support needed",
}
VACCINES = {"bcg": "BCG", "opv": "OPV", "hepb": "Hepatitis B", "dpt": "DPT", "mmr": "MMR", "tdap": "Tdap booster", "hpv": "HPV"}  # as ticked on the form
NOTHING = {"", "none", "no", "nil", "na", "n/a", "-"}


def listed(value):
    """The filled-in entries of a list. "None" typed into the box is not an allergy."""
    values = value if isinstance(value, list) else [value]
    return [text for text in (str(v).strip() for v in values if v) if text.lower() not in NOTHING]


def filled(name):
    """The same rule as a database filter: something other than "None" is entered in this field of BRIEF."""
    empty = Q()
    for word in NOTHING:
        if name == "current_medications":
            empty |= Q(current_medications__iexact=word)
        else:
            for one in {word, word.capitalize(), word.upper()}:
                empty |= Q(**{name: [one]})
    return ~(empty if name == "current_medications" else empty | Q(**{name: []}))


def vaccine_names(value):
    return [VACCINES.get(one, one) for one in listed(value)]


def health_brief(student):
    """What anyone looking after the student must know at a glance. Takes a Student or a dict of its fields."""
    read = student.get if isinstance(student, dict) else lambda name: getattr(student, name)
    return {
        "allergies": listed(read("allergies")), "conditions": listed(read("medical_conditions")),
        "medicines": ", ".join(listed(read("current_medications"))),
    }


def medical_card(student):
    """All of it, for the student's own teachers and the office."""
    from .sick_bay import recent_visits

    return {
        **health_brief(student), "blood_group": student.blood_group, "doctor": student.treating_doctor, "notes": student.medical_notes,
        "vaccinations": vaccine_names(student.vaccinations), "vision": student.vision,
        "height_cm": student.height_cm, "weight_kg": student.weight_kg,
        "support": listed(student.disability_accommodations) if student.is_pwd else [], "support_notes": student.disability_notes if student.is_pwd else "",
        "emergency_name": student.emergency_contact_name, "emergency_phone": student.emergency_contact_phone, "sick_bay": recent_visits(student),
    }


def may_change_medical(user):
    return bool(user.is_superuser or getattr(user, "is_school_admin", False))


def _same(old, new):
    """The same information, whatever the spaces, the order of a list, or 140 against 140.0."""
    old, new = ("" if value is None else value for value in (old, new))
    if isinstance(old, (int, float, Decimal)) and isinstance(new, (int, float, Decimal)):
        return old == new
    if isinstance(old, list) or isinstance(new, list):
        return sorted(listed(old)) == sorted(listed(new))
    return " ".join(str(old).split()) == " ".join(str(new).split())


def snapshot(student):
    return {name: getattr(student, name) for name in KEPT} if student is not None else {}


def keep_change(student, before, user):
    """Writes down what this save changed. `before`: the snapshot from before it, empty for a new student."""
    from .models import StudentMedicalChange

    student.refresh_from_db(fields=KEPT)  # as the database has it
    after = snapshot(student)
    plain = lambda value: value if value is None or isinstance(value, (str, int, bool, list)) else str(value)  # noqa: E731
    changes = {name: [plain(before.get(name)), plain(value)] for name, value in after.items() if not _same(before.get(name) or "", value or "")}
    if changes:
        StudentMedicalChange.objects.create(student=student, changes=changes, changed_by=user)


def changes_of(student):
    """The history, newest first, in words."""
    def words(name, value):
        if name == "vaccinations":
            value = vaccine_names(value)
        if isinstance(value, list):
            return ", ".join(listed(value))
        return ("Yes" if value else "No") if isinstance(value, bool) else str(value or "")

    return [{
        "at": change.changed_at, "by": (change.changed_by.get_full_name() or change.changed_by.username) if change.changed_by_id else "",
        "lines": [{"label": LABELS.get(name, name.replace("_", " ").capitalize()), "before": words(name, before), "after": words(name, after)}
                  for name, (before, after) in change.changes.items()],
    } for change in student.medical_changes.select_related("changed_by")[:50]]


def refuse_medical_change(request, student, attrs):
    """
    Raises when someone other than an admin changes medical information of an enrolled student. Whoever enrols a
    student fills it in the first time, also when the form was saved half-way because a paper was uploaded.
    """
    if request is None or may_change_medical(request.user):
        return
    empty = all(_same(getattr(student, name), None) for name in MEDICAL_FIELDS)
    if "is_draft" in request.data and empty and student.created_at > timezone.now() - timedelta(days=2):
        return
    if any(name in attrs and not _same(getattr(student, name), attrs[name]) for name in MEDICAL_FIELDS):
        raise ValidationError({"medical_information": "Only the school admin can change a student's medical information."})
