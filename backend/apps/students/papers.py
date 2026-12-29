"""Which documents a student must hand in, and which are still missing.

The enrolment page asks for the same ones (StudentDocumentsUpload.tsx, badge REQUIRED).
"""
from django.db.models import Case, Exists, OuterRef, Q, Value, When
from django.db.models.fields import BooleanField

from .models import StudentDocument

# document type -> (what it is called, the students who need it)
REQUIRED = {
    "birth_certificate": ("Birth certificate", Q()),
    "caste_certificate": ("Caste certificate", Q(category__isnull=False) & ~Q(category__name__iexact="general")),
    "udid_card": ("UDID / disability certificate", Q(is_pwd=True)),
}


def _on_file(kind):
    return Exists(StudentDocument.objects.filter(student=OuterRef("pk"), document_type=kind).exclude(file="").exclude(file__isnull=True))


def with_missing(students):
    """Marks each student with what is missing, in the same query as the list."""
    marks = {}
    for kind, (_, needed) in REQUIRED.items():
        lacks = ~Q(_on_file(kind))
        marks[f"lacks_{kind}"] = Case(When(needed & lacks if needed else lacks, then=Value(True)), default=Value(False), output_field=BooleanField())
    return students.annotate(**marks)


def _lacks_any():
    lacks = Q()
    for kind in REQUIRED:
        lacks |= Q(**{f"lacks_{kind}": True})
    return lacks


def docs_pending(students):
    """Students who are studying here and still owe the school a required document."""
    return with_missing(students.filter(is_active=True, is_disabled=False, is_deleted=False)).filter(_lacks_any())


def files_pending(students):
    """Students added from a spreadsheet whose photo or required documents are not here yet."""
    imported = students.filter(imported_at__isnull=False, is_active=True, is_disabled=False, is_deleted=False)
    return with_missing(imported).filter(_lacks_any() | Q(photo=""))


def missing_of(student):
    """[{type, label, due}] for a student read through with_missing(). Nobody who has left still owes a document."""
    if not student.is_active or student.is_disabled:
        return []
    due = student.documents_due if isinstance(student.documents_due, dict) else {}
    return [{"type": kind, "label": label, "due": due.get(kind) or None}
            for kind, (label, _) in REQUIRED.items() if getattr(student, f"lacks_{kind}", False)]
