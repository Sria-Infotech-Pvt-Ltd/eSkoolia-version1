"""What was asked for, in words, for the head of a printed or saved report."""
from django.apps import apps
from django.utils import timezone

from apps.fees.services import SCHOOL_TZ

NAMED = {  # filter -> (its label, model, fields that make its name)
    "class_id": ("Class", "core.Class", ("name",)),
    "section_id": ("Section", "core.Section", ("name",)),
    "student_id": ("Student", "students.Student", ("first_name", "last_name", "admission_no")),
    "exam_term_id": ("Exam", "exams.ExamType", ("title",)),
    "subject_id": ("Subject", "core.Subject", ("name",)),
    "department_id": ("Department", "hr.Department", ("name",)),
    "designation_id": ("Designation", "hr.Designation", ("name",)),
    "staff_id": ("Staff", "hr.Staff", ("first_name", "last_name", "staff_no")),
    "route_id": ("Route", "transport.TransportRoute", ("title",)),
    "vehicle_id": ("Vehicle", "transport.Vehicle", ("vehicle_no",)),
    "book_id": ("Book", "library.Book", ("title",)),
    "category_id": ("Category", "core.ItemCategory", ("title",)),
    "supplier_id": ("Supplier", "core.Supplier", ("name",)),
    "incident_id": ("Incident", "behaviour.Incident", ("title",)),
    "account_id": ("Account", "finance.ChartOfAccount", ("name",)),
}
SCHOOL_PATH = {"core.Section": "school_class__school"}
OTHER = {
    "method": "Paid by", "status": "Status", "attendance_type": "Attendance", "gender": "Gender", "member_type": "Member type",
    "overdue": "Overdue for", "tier": "Students", "need": "With", "low_stock_only": "Low stock only", "result": "Result", "keyword": "Search",
}


def describe_filters(school, filters, serializer_class) -> list[tuple[str, str]]:
    fields = serializer_class().fields
    lines = []
    for key, (label, model, names) in NAMED.items():
        if filters.get(key):
            found = apps.get_model(model).objects.filter(pk=filters[key], **{SCHOOL_PATH.get(model, "school"): school}).values_list(*names).first()
            lines.append((label, " ".join(str(part) for part in found or () if part) or "Not found"))
    for key, label in OTHER.items():
        value = filters.get(key)
        if value in (None, "", False):
            continue
        choices = getattr(fields.get(key), "choices", {})
        lines.append((label, "Yes" if value is True else str(choices.get(value, value))))
    start, end = filters.get("start_date"), filters.get("end_date")
    if start or end:
        lines.append(("Dates", " ".join(filter(None, (start and f"from {start:%d-%m-%Y}", end and f"to {end:%d-%m-%Y}")))))
    lines.append(("Made on", timezone.now().astimezone(SCHOOL_TZ).strftime("%d-%m-%Y %H:%M")))
    return lines
