from collections import Counter
from decimal import Decimal

from django.db.models import Avg, Count, DecimalField, ExpressionWrapper, F, FloatField, Max, Min, Q, Sum, Value
from django.db.models.functions import Concat, NullIf, Trim, TruncDate, TruncMonth

from apps.assistant.answers import plural, rupees as exact_rupees
from apps.attendance.reasons import readable
from apps.attendance.rates import attended_percent, count_types
from apps.fees.models import Payment
from apps.fees.services import SCHOOL_TZ, school_today
from apps.students.health import filled, health_brief

from .base import BaseReportAPIView, Column, Group, card
from .serializers import (
    AcademicClassPerformanceFilterSerializer,
    AccountsExpenseFilterSerializer,
    AccountsFeeCollectionFilterSerializer,
    BehaviourIncidentFilterSerializer,
    ExamMarksFilterSerializer,
    ExamResultSummaryFilterSerializer,
    FeesDueFilterSerializer,
    HrStaffAttendanceFilterSerializer,
    InventoryStockFilterSerializer,
    LibraryIssueReturnFilterSerializer,
    MedicalFilterSerializer,
    StudentAttendanceFilterSerializer,
    StudentListFilterSerializer,
    TransportStudentFilterSerializer,
)

MONEY = DecimalField(max_digits=16, decimal_places=2)


# ── Pieces most reports share ─────────────────────────────────────────────

def person(name="student"):
    """The database fields behind a person's name."""
    return (f"{name}__first_name", f"{name}__last_name") if name else ("first_name", "last_name")


def full_name(path):
    first, last = person(path)
    return Trim(Concat(F(first), Value(" "), F(last)))


def student_columns(path="student", class_sort=None, section_sort=None):
    start = f"{path}__" if path else ""
    return (
        Column("Admission No", "admission_no", sort=(f"{start}admission_no",)),
        Column("Student", "student_name", "person", sort=person(path)),
        Column("Class", "class_name", sort=class_sort or (f"{start}current_class__numeric_order", f"{start}current_class__name", f"{start}current_section__name")),
        Column("Section", "section_name", sort=section_sort or (f"{start}current_section__name",)),
    )


def class_group(school_class="student__current_class", section="student__current_section", **names):
    values = {
        "class_name": names.get("class_name", f"{school_class}__name"), "section_name": names.get("section_name", f"{section}__name"),
        "order_no": names.get("order", f"{school_class}__numeric_order"),
    }
    order = ("order_no", "class_name", "section_name")
    return Group("By class", (Column("Class", "class_name", sort=order), Column("Section", "section_name", sort=("section_name",))), values, order)


def student_group(path="student", **names):
    values = {
        "admission_no": f"{path}__admission_no", "person": full_name(path), "student_pk": f"{path}_id",
        "class_name": names.get("class_name", f"{path}__current_class__name"), "section_name": names.get("section_name", f"{path}__current_section__name"),
        "order_no": names.get("order", f"{path}__current_class__numeric_order"),
    }
    columns = (
        Column("Admission No", "admission_no", sort=("admission_no",)), Column("Student", "person", "person", sort=("person",)),
        Column("Class", "class_name", sort=("order_no", "class_name", "section_name")), Column("Section", "section_name", sort=("section_name",)),
    )
    return Group("By student", columns, values, ("order_no", "class_name", "section_name", "person", "student_pk"), hide=("students",))


def one_group(label, column, field, kind="text", *, newest=False, names=None):
    return Group(label, (Column(column, "group_name", kind, sort=("group_name",), names=names),), {"group_name": field}, ("-group_name",) if newest else ("group_name",))


def number(label, key, aggregate, kind="number"):
    return Column(label, key, kind, sort=(key,)), aggregate


def name_of(someone) -> str:
    return f"{someone.first_name or ''} {someone.last_name or ''}".strip() if someone else ""


def label_of(thing, field="name") -> str:
    return getattr(thing, field, "") or "" if thing else ""


def percent_of(part, whole):
    return f"{round(part * 100 / whole)}% of all" if whole else ""


def rupees(amount):
    return exact_rupees(round(amount or 0))


def student_cells(student, class_name=None, section_name=None):
    return {
        "admission_no": student.admission_no or "",
        "student_name": name_of(student),
        "class_name": class_name if class_name is not None else label_of(student.current_class),
        "section_name": section_name if section_name is not None else label_of(student.current_section),
    }


# ── Fees and accounts ─────────────────────────────────────────────────────

class AccountsFeeCollectionReportView(BaseReportAPIView):
    read_code = ("fees.fees_collection.view", "accounts.ledger_entries.view")
    filter_serializer_class = AccountsFeeCollectionFilterSerializer
    service_method = "accounts_fee_collection"
    card_filters = ("method", "status")
    export_filename = "accounts_fee_collection_report"
    export_title = "Fee Collection Report"
    total_field = "amount_paid"
    columns = (
        Column("Paid At", "paid_at", "date", sort=("paid_at",)),
        *student_columns(),
        Column("Fees Type", "fees_type", sort=("assignment__fees_type__name",)),
        Column("Paid For", "paid_for", sort=("paid_for",)),
        Column("Amount Paid", "amount_paid", "money", sort=("amount_paid",)),
        Column("Method", "method", sort=("method",)),
        Column("Status", "payment_status", "badge", sort=("status",)),
        Column("Reference", "transaction_reference"),
    )
    groups = {
        "class": class_group(),
        "student": student_group(),
        "fee": one_group("By fee type", "Fees Type", "assignment__fees_type__name"),
        "method": one_group("By payment method", "Method", "method", names=dict(Payment.METHOD_CHOICES)),
        "day": one_group("By day", "Day", TruncDate("paid_at", tzinfo=SCHOOL_TZ), "date", newest=True),
        "month": one_group("By month", "Month", TruncMonth("paid_at", tzinfo=SCHOOL_TZ), "month", newest=True),
    }
    measures = (
        number("Payments", "payments", Count("id")),
        number("Students", "students", Count("student_id", distinct=True)),
        number("Amount", "money", Sum("amount_paid"), "money"),
    )

    def cards(self, rows, filters, school):
        found = rows.order_by().aggregate(money=Sum("amount_paid"), payments=Count("id"), students=Count("student_id", distinct=True))
        ways = Counter({row["method"]: row["money"] for row in rows.order_by().values("method").annotate(money=Sum("amount_paid"))})
        waiting = self.rows(school.pk, {**filters, "status": "waiting"}).order_by().aggregate(money=Sum("amount_paid"), payments=Count("id"))
        top = ways.most_common(1)
        return [
            card("Received", found["money"], plural(found["payments"], "payment"), kind="money"),
            card("Students who paid", found["students"], "With a payment in this list"),
            card("Most used", dict(Payment.METHOD_CHOICES).get(top[0][0], top[0][0]) if top else "-",
                 f"{rupees(top[0][1])} came this way" if top else "No payments", kind="text", filter={"method": top[0][0]} if top else None),
            card("Waiting to clear", waiting["money"], plural(waiting["payments"], "cheque or transfer", "cheques and transfers"), kind="money",
                 filter={"status": "waiting"}, attention=waiting["payments"]),
        ]

    def map_row(self, item):
        return {
            "payment_id": item.id,
            "paid_at": item.paid_at,
            **student_cells(item.student),
            "fees_type": label_of(item.assignment.fees_type),
            "paid_for": item.paid_for,
            "amount_paid": item.amount_paid,
            "method": item.get_method_display(),
            "payment_status": item.get_status_display(),
            "transaction_reference": item.transaction_reference or "",
        }


class FeesDueReportView(BaseReportAPIView):
    read_code = "fees.fees_due.view"
    filter_serializer_class = FeesDueFilterSerializer
    service_method = "fees_due"
    card_filters = ("overdue",)
    export_filename = "fees_due_report"
    export_title = "Fees Due Report"
    total_field = "net_due_val"
    columns = (
        *student_columns(),
        Column("Guardian Phone", "phone"),
        Column("Fees Type", "fees_type", sort=("fees_type__name",)),
        Column("Due Date", "due_date", "date", sort=("due_date",)),
        Column("Days Overdue", "days_overdue", "overdue", sort=("-due_date",)),
        Column("Fee", "charged", "money"),
        Column("Paid", "paid", "money", sort=("total_posted",)),
        Column("Still Due", "net_due_val", "money", sort=("net_due_val",)),
    )
    groups = {
        "student": student_group(),
        "class": class_group(),
        "fee": one_group("By fee type", "Fees Type", "fees_type__name"),
    }
    measures = (
        number("Students", "students", Count("student_id", distinct=True)),
        number("Fees", "fees", Count("id")),
        number("Oldest Due Date", "oldest", Min("due_date"), "date"),
        number("Still Due", "money", Sum("net_due_val"), "money"),
    )

    def cards(self, rows, filters, school):
        today = school_today()
        owed, old = {}, {}  # student -> (oldest day, money); student -> money more than 30 days late
        for student, due_date, amount in rows.order_by().values_list("student_id", "due_date", "net_due_val"):
            first, money = owed.get(student, (due_date, Decimal("0")))
            owed[student] = (min(first, due_date), money + amount)
            if (today - due_date).days > 30:
                old[student] = old.get(student, Decimal("0")) + amount
        whole = sum((money for _, money in owed.values()), Decimal("0"))
        days = sum(((today - first).days * money for first, money in owed.values()), Decimal("0"))
        return [
            card("Still due", whole, "Past its due date", kind="money"),
            card("Students", len(owed), "With a fee past its due date"),
            card("Over 30 days", sum(old.values(), Decimal("0")), plural(len(old), "student"), kind="money", filter={"overdue": "31+"}, attention=old),
            card("Average delay", int(days / whole) if whole else 0, "Days, weighed by the money owed"),
        ]

    def map_row(self, item):
        return {
            "assignment_id": item.id,
            **student_cells(item.student),
            "phone": label_of(item.student.guardian, "phone"),
            "fees_type": label_of(item.fees_type),
            "due_date": item.due_date,
            "days_overdue": (school_today() - item.due_date).days,
            "charged": item.amount - item.discount_amount - item.concession_amount,
            "paid": item.total_posted,
            "net_due_val": item.net_due_val,
        }


class AccountsExpenseReportView(BaseReportAPIView):
    read_code = "accounts.ledger_entries.view"
    filter_serializer_class = AccountsExpenseFilterSerializer
    service_method = "accounts_expense"
    export_filename = "accounts_expense_report"
    export_title = "Expense Report"
    total_field = "amount"
    columns = (
        Column("Entry Date", "entry_date", "date", sort=("entry_date",)),
        Column("Account Code", "account_code", sort=("account__code",)),
        Column("Account Name", "account_name", sort=("account__name",)),
        Column("Amount", "amount", "money", sort=("amount",)),
        Column("Reference No", "reference_no", sort=("reference_no",)),
        Column("Description", "description"),
        Column("Created By", "created_by", sort=person("created_by")),
    )
    groups = {
        "account": one_group("By account", "Account", "account__name"),
        "month": one_group("By month", "Month", TruncMonth("entry_date"), "month", newest=True),
    }
    measures = (number("Entries", "entries", Count("id")), number("Amount", "money", Sum("amount"), "money"))

    def cards(self, rows, filters, school):
        found = rows.order_by().aggregate(money=Sum("amount"), entries=Count("id"), biggest=Max("amount"))
        heads = list(rows.order_by().values("account__name").annotate(money=Sum("amount")).order_by("-money", "account__name"))
        return [
            card("Spent", found["money"], plural(found["entries"], "entry", "entries"), kind="money"),
            card("Accounts used", len(heads), "Kinds of expense"),
            card("Highest account", heads[0]["account__name"] if heads else "-", rupees(heads[0]["money"]) if heads else "No entries", kind="text"),
            card("Largest entry", found["biggest"], "One single expense", kind="money"),
        ]

    def map_row(self, item):
        return {
            "ledger_id": item.id,
            "entry_date": item.entry_date,
            "account_code": label_of(item.account, "code"),
            "account_name": label_of(item.account),
            "amount": item.amount,
            "reference_no": item.reference_no or "",
            "description": item.description or "",
            "created_by": (item.created_by.get_full_name() or item.created_by.username) if item.created_by else "",
        }


# ── Students ──────────────────────────────────────────────────────────────

class StudentListReportView(BaseReportAPIView):
    read_code = "student_info.student_list.view"
    filter_serializer_class = StudentListFilterSerializer
    service_method = "student_list"
    card_filters = ("gender",)
    export_filename = "student_list_report"
    export_title = "Student List Report"
    columns = (
        student_columns("")[0],
        Column("Roll No", "roll_no", sort=("roll_no",)),
        *student_columns("")[1:],
        Column("Guardian", "guardian_name", sort=("guardian__full_name",)),
        Column("Phone", "phone"),
        Column("Gender", "gender", sort=("gender",)),
        Column("Status", "status", "badge", sort=("status",)),
    )
    groups = {"class": class_group("current_class", "current_section")}
    measures = (
        number("Boys", "boys", Count("id", filter=Q(gender="male"))),
        number("Girls", "girls", Count("id", filter=Q(gender="female"))),
        number("Students", "students", Count("id")),
    )

    def cards(self, rows, filters, school):
        found = rows.order_by().aggregate(
            students=Count("id"), boys=Count("id", filter=Q(gender="male")), girls=Count("id", filter=Q(gender="female")),
            no_phone=Count("id", filter=Q(guardian=None) | Q(guardian__phone="")), no_class=Count("id", filter=Q(current_class=None)),
        )
        return [
            card("Students", found["students"], f"{found['no_class']} without a class" if found["no_class"] else "In this list"),
            card("Boys", found["boys"], percent_of(found["boys"], found["students"]), filter={"gender": "male"}),
            card("Girls", found["girls"], percent_of(found["girls"], found["students"]), filter={"gender": "female"}),
            card("No guardian phone", found["no_phone"], "The school cannot reach them" if found["no_phone"] else "Every family can be reached",
                 attention=found["no_phone"]),
        ]

    def map_row(self, item):
        return {
            "student_id": item.id,
            "roll_no": item.roll_no or "",
            **student_cells(item),
            "guardian_name": label_of(item.guardian, "full_name"),
            "phone": label_of(item.guardian, "phone"),
            "gender": item.get_gender_display() if item.gender else "",
            "status": item.get_status_display(),
        }


class StudentMedicalReportView(BaseReportAPIView):
    """For a class teacher's file, a trip or the sick bay wall."""

    read_code = "student_info.student_list.view"
    filter_serializer_class = MedicalFilterSerializer
    service_method = "student_medical"
    card_filters = ("need",)
    export_filename = "medical_information_report"
    export_title = "Medical Information"
    columns = (
        *student_columns(""),
        Column("Allergies", "allergies"),
        Column("Medical conditions", "conditions"),
        Column("Medicines", "medicines"),
        Column("Doctor", "doctor", sort=("treating_doctor",)),
        Column("Emergency contact", "emergency_name"),
        Column("Emergency phone", "emergency_phone"),
    )
    groups = {"class": class_group("current_class", "current_section")}
    measures = (
        number("Allergies", "with_allergies", Count("id", filter=filled("allergies"))),
        number("Conditions", "with_conditions", Count("id", filter=filled("medical_conditions"))),
        number("Medicines", "with_medicines", Count("id", filter=filled("current_medications"))),
        number("Students", "students", Count("id")),
    )

    def cards(self, rows, filters, school):
        found = rows.order_by().aggregate(students=Count("id"), **{column.key: count for column, count in self.measures[:3]})
        return [
            card("Students to look out for", found["students"], "Studying here now"),
            card("Allergies", found["with_allergies"], "Show them", filter={"need": "allergy"}),
            card("Medicines", found["with_medicines"], "Show them", filter={"need": "medicine"}),
            card("Medical conditions", found["with_conditions"], "Show them", filter={"need": "condition"}),
        ]

    def map_row(self, item):
        health = health_brief(item)
        return {
            "student_id": item.id, **student_cells(item), "allergies": ", ".join(health["allergies"]), "conditions": ", ".join(health["conditions"]),
            "medicines": health["medicines"], "doctor": item.treating_doctor, "emergency_name": item.emergency_contact_name or label_of(item.guardian, "full_name"),
            "emergency_phone": item.emergency_contact_phone or label_of(item.guardian, "phone"),
        }


def rate(*attended, marked=("present", "late", "half_day", "absent")):
    """The percentage rule of apps/attendance/rates.py as a database expression, so a list can be sorted by it."""
    came = sum((F(name) for name in attended[1:]), F(attended[0])) + F("half_day") * 0.5
    marked = sum((F(name) for name in marked[1:]), F(marked[0]))
    return ExpressionWrapper(came * 100.0 / NullIf(marked, Value(0)), output_field=FloatField())


COUNTS = count_types()


class StudentAttendanceReportView(BaseReportAPIView):
    read_code = "student_info.student_attendance.view"
    filter_serializer_class = StudentAttendanceFilterSerializer
    service_method = "student_attendance"
    card_filters = ("attendance_type",)
    export_filename = "student_attendance_report"
    export_title = "Student Attendance Report"
    columns = (
        Column("Date", "attendance_date", "date", sort=("attendance_date",)),
        Column("Attendance", "attendance_type", "badge", sort=("attendance_type",)),
        *student_columns(class_sort=("class_order", "class_then", "section_then"), section_sort=("section_then",)),
        Column("Notes", "notes"),
    )
    groups = {
        "student": student_group(class_name="class_then", section_name="section_then", order="class_order"),
        "class": class_group(class_name="class_then", section_name="section_then", order="class_order"),
        "day": one_group("By day", "Date", "attendance_date", "date", newest=True),
    }
    measures = (
        number("Present", "present", COUNTS["present"]),
        number("Late", "late", COUNTS["late"]),
        number("Half Day", "half_day", COUNTS["half_day"]),
        number("Absent", "absent", COUNTS["absent"]),
        number("Attendance %", "rate", rate("present", "late"), "percent"),
    )

    def cards(self, rows, filters, school):
        found = rows.order_by().aggregate(**COUNTS, students=Count("student_id", distinct=True), days=Count("attendance_date", distinct=True))
        percent = attended_percent(**found)
        return [
            card("Attendance", "-" if percent is None else f"{percent}%", f"{plural(found['students'], 'student')} over {plural(found['days'], 'day')}", kind="text"),
            card("Absent", found["absent"], "Days missed", filter={"attendance_type": "A"}),
            card("Late", found["late"], "Came after the start", filter={"attendance_type": "L"}),
            card("Half day", found["half_day"], "Counted as half", filter={"attendance_type": "F"}),
        ]

    def map_row(self, item):
        return {
            "attendance_id": item.id,
            "attendance_date": item.attendance_date,
            "attendance_type": item.get_attendance_type_display(),
            **student_cells(item.student, item.class_then or "", item.section_then or ""),
            "notes": readable(item.notes),
        }


class TransportStudentReportView(BaseReportAPIView):
    read_code = ("transport.student_report.view", "transport.report.view")
    filter_serializer_class = TransportStudentFilterSerializer
    service_method = "transport_student"
    export_filename = "transport_student_report"
    export_title = "Transport Student Report"
    columns = (
        *student_columns(""),
        Column("Route", "route_name", sort=("transport_route__title",)),
        Column("Fare", "fare", "money", sort=("transport_route__fare",)),
        Column("Vehicle No", "vehicle_no", sort=("vehicle__vehicle_no",)),
        Column("Vehicle Model", "vehicle_model", sort=("vehicle__vehicle_model",)),
    )
    groups = {
        "route": one_group("By route", "Route", "transport_route__title"),
        "vehicle": one_group("By vehicle", "Vehicle No", "vehicle__vehicle_no"),
        "class": class_group("current_class", "current_section"),
    }
    measures = (number("Students", "students", Count("id")), number("Fares", "money", Sum("transport_route__fare"), "money"))

    def cards(self, rows, filters, school):
        found = rows.order_by().aggregate(
            students=Count("id"), routes=Count("transport_route_id", distinct=True), vehicles=Count("vehicle_id", distinct=True),
            fares=Sum("transport_route__fare"), no_vehicle=Count("id", filter=Q(vehicle=None)),
        )
        return [
            card("Students", found["students"], "Use the school transport"),
            card("Routes", found["routes"], "In this list"),
            card("Vehicles", found["vehicles"], f"{found['no_vehicle']} without a vehicle" if found["no_vehicle"] else "Every student has one",
                 attention=found["no_vehicle"]),
            card("Fares", found["fares"], "Route fares added up", kind="money"),
        ]

    def map_row(self, item):
        return {
            "student_id": item.id,
            **student_cells(item),
            "route_name": label_of(item.transport_route, "title"),
            "fare": item.transport_route.fare if item.transport_route else None,
            "vehicle_no": label_of(item.vehicle, "vehicle_no"),
            "vehicle_model": label_of(item.vehicle, "vehicle_model"),
        }


class BehaviourIncidentsReportView(BaseReportAPIView):
    read_code = "behaviour.assigned_incident.view"
    filter_serializer_class = BehaviourIncidentFilterSerializer
    service_method = "behaviour_incidents"
    card_filters = ("incident_id",)
    export_filename = "behaviour_incidents_report"
    export_title = "Behaviour Incidents Report"
    columns = (
        Column("Assigned At", "assigned_at", "date", sort=("created_at",)),
        Column("Incident", "incident", sort=("incident__title",)),
        Column("Point", "point", "number", sort=("incident__point",)),
        *student_columns(),
        Column("Assigned By", "assigned_by", sort=person("assigned_by")),
    )
    groups = {"student": student_group(), "incident": one_group("By incident", "Incident", "incident__title"), "class": class_group()}
    measures = (number("Incidents", "incidents", Count("id")), number("Points", "points", Sum("incident__point")))

    def cards(self, rows, filters, school):
        found = rows.order_by().aggregate(
            incidents=Count("id"), students=Count("student_id", distinct=True), points=Sum("incident__point"), against=Count("id", filter=Q(incident__point__lt=0)),
        )
        top = rows.order_by().values("incident_id", "incident__title").annotate(n=Count("id")).order_by("-n", "incident__title").first()
        return [
            card("Incidents", found["incidents"], plural(found["students"], "student")),
            card("With minus points", found["against"], percent_of(found["against"], found["incidents"])),
            card("Points", found["points"] or 0, "Added up"),
            card("Most common", top["incident__title"] if top else "-", plural(top["n"], "time") if top else "Nothing recorded", kind="text",
                 filter={"incident_id": str(top["incident_id"])} if top else None),
        ]

    def map_row(self, item):
        record = item.record
        return {
            "assignment_id": item.id,
            "assigned_at": item.created_at,
            "incident": label_of(item.incident, "title"),
            "point": item.incident.point if item.incident else 0,
            **student_cells(
                item.student,
                label_of(item.student.current_class) or label_of(record and record.school_class),
                label_of(item.student.current_section) or label_of(record and record.section),
            ),
            "assigned_by": (item.assigned_by.get_full_name() or item.assigned_by.username) if item.assigned_by else "",
        }


# ── Examination ───────────────────────────────────────────────────────────

SAT, PASSED = Q(is_absent=False), Q(is_absent=False, total_gpa_point__gt=0)


class ExamMarksReportView(BaseReportAPIView):
    read_code = "examination.marks_register.view"
    filter_serializer_class = ExamMarksFilterSerializer
    service_method = "exam_marks"
    card_filters = ("result",)
    export_filename = "exam_marks_report"
    export_title = "Exam Marks Report"
    columns = (
        Column("Exam Term", "exam_term", sort=("exam_term__title",)),
        *student_columns(class_sort=("school_class__numeric_order", "school_class__name", "section__name"), section_sort=("section__name",)),
        Column("Subject", "subject_name", sort=("subject__name",)),
        Column("Total Marks", "total_marks", "number", sort=("total_marks",)),
        Column("GPA", "gpa", "number", sort=("total_gpa_point",)),
        Column("Grade", "grade", sort=("total_gpa_point",)),
        Column("Absent", "is_absent", "absent", sort=("is_absent",)),
    )
    groups = {
        "student": student_group(class_name="school_class__name", section_name="section__name", order="school_class__numeric_order"),
        "subject": one_group("By subject", "Subject", "subject__name"),
        "class": class_group("school_class", "section"),
    }
    measures = (
        number("Papers", "papers", Count("id")),
        number("Passed", "passed", Count("id", filter=PASSED)),
        number("Absent", "missed", Count("id", filter=Q(is_absent=True))),
        number("Average Marks", "marks", Avg("total_marks", filter=SAT), "average"),
        number("Average GPA", "points", Avg("total_gpa_point", filter=SAT), "average"),
    )

    def cards(self, rows, filters, school):
        found = rows.order_by().aggregate(
            papers=Count("id"), students=Count("student_id", distinct=True), missed=Count("id", filter=Q(is_absent=True)),
            passed=Count("id", filter=PASSED), marks=Avg("total_marks", filter=SAT), sat=Count("id", filter=SAT),
        )
        return [
            card("Papers", found["papers"], plural(found["students"], "student")),
            card("Average marks", f"{found['marks']:.1f}" if found["marks"] is not None else "-", "Of the papers written", kind="text"),
            card("Not passed", found["sat"] - found["passed"], percent_of(found["sat"] - found["passed"], found["papers"]),
                 filter={"result": "fail"}),
            card("Absent", found["missed"], "Papers missed", filter={"result": "absent"}),
        ]

    def map_row(self, item):
        away = item.is_absent
        return {
            "register_id": item.id,
            "exam_term": label_of(item.exam_term, "title"),
            **student_cells(item.student, label_of(item.school_class), label_of(item.section)),
            "subject_name": label_of(item.subject),
            "total_marks": None if away else item.total_marks,
            "gpa": None if away else item.total_gpa_point,
            "grade": item.total_gpa_grade,
            "is_absent": away,
        }


class ExamResultSummaryReportView(BaseReportAPIView):
    read_code = ("examination.result_publish.view", "examination.merit_list.view")
    filter_serializer_class = ExamResultSummaryFilterSerializer
    service_method = "exam_result_summary"
    export_filename = "exam_result_summary_report"
    export_title = "Exam Result Summary Report"
    columns = (
        Column("Exam Term", "exam_term", sort=("exam_term",)),
        Column("Class", "class_name", sort=("class_name",)),
        Column("Section", "section_name", sort=("section_name",)),
        Column("Total Students", "total_students", "number", sort=("total_students",)),
        Column("Present", "present_students", "number", sort=("present_students",)),
        Column("Absent", "absent_students", "number", sort=("absent_students",)),
        Column("Pass", "pass_students", "number", sort=("pass_students",)),
        Column("Fail", "fail_students", "number", sort=("fail_students",)),
        Column("Pass %", "pass_percent", "percent", sort=("pass_percent",)),
        Column("Average Marks", "avg_marks", "number", sort=("avg_marks",)),
        Column("Average GPA", "avg_gpa", "number", sort=("avg_gpa",)),
    )

    def rows(self, school_id, filters):
        return [self.result(row) for row in super().rows(school_id, filters)]

    @staticmethod
    def result(row):
        wrote = row["total_students"] - row["absent_students"]
        return {
            "exam_term": row["exam_term_name"], "class_name": row["class_name"], "section_name": row["section_name"],
            "total_students": row["total_students"], "present_students": wrote, "absent_students": row["absent_students"],
            "pass_students": row["pass_students"], "fail_students": row["fail_students"],
            "pass_percent": round(Decimal(row["pass_students"] * 100) / wrote, 1) if wrote else None,
            "avg_marks": None if row["avg_marks"] is None else round(Decimal(row["avg_marks"]), 2),
            "avg_gpa": None if row["avg_gpa"] is None else round(Decimal(row["avg_gpa"]), 2),
        }

    def map_row(self, item):
        return item

    def cards(self, rows, filters, school):
        count = {key: sum(row[key] for row in rows) for key in ("total_students", "present_students", "absent_students", "pass_students", "fail_students")}
        best = max((row for row in rows if row["pass_percent"] is not None), key=lambda row: (row["pass_percent"], row["avg_marks"]), default=None)
        return [
            card("Passed", f"{round(count['pass_students'] * 100 / count['present_students'], 1)}%" if count["present_students"] else "-",
                 f"{count['pass_students']:,} of {count['present_students']:,} results", kind="text"),
            card("Not passed", count["fail_students"], "Failed or missed a paper"),
            card("Absent", count["absent_students"], "Missed every paper"),
            card("Best class", f"{best['class_name']} {best['section_name']}".strip() if best else "-",
                 f"{best['pass_percent']}% passed in {best['exam_term']}" if best else "No results yet", kind="text"),
        ]


class AcademicClassPerformanceReportView(BaseReportAPIView):
    read_code = "examination.result_publish.view"
    filter_serializer_class = AcademicClassPerformanceFilterSerializer
    service_method = "academic_class_performance"
    export_filename = "academic_class_performance_report"
    export_title = "Academic Class Performance Report"
    columns = (
        Column("Class", "class_name", sort=("school_class__numeric_order", "class_name", "section_name")),
        Column("Section", "section_name", sort=("section_name",)),
        Column("Subject", "subject_name", sort=("subject_name",)),
        Column("Students", "students_count", "number", sort=("students_count",)),
        Column("Average Marks", "avg_marks", "number", sort=("avg_marks",)),
        Column("Average GPA", "avg_gpa", "number", sort=("avg_gpa",)),
    )

    def cards(self, rows, filters, school):
        found = [row for row in rows if row["avg_marks"] is not None]
        best, low = (max(found, key=lambda r: r["avg_marks"]), min(found, key=lambda r: r["avg_marks"])) if found else (None, None)
        place = lambda row: f"{row['class_name']} {row['section_name'] or ''}".strip()
        return [
            card("Classes", len({(row["class_name"], row["section_name"]) for row in rows}), "With marks entered"),
            card("Subjects", len({row["subject_name"] for row in rows}), "With marks entered"),
            card("Highest average", f"{best['avg_marks']:.1f}" if best else "-", f"{best['subject_name']}, {place(best)}" if best else "No marks yet", kind="text"),
            card("Lowest average", f"{low['avg_marks']:.1f}" if low else "-", f"{low['subject_name']}, {place(low)}" if low else "No marks yet", kind="text"),
        ]

    def map_row(self, item):
        two = lambda value: None if value is None else round(Decimal(str(value)), 2)
        return {
            "class_name": item["class_name"] or "",
            "section_name": item["section_name"] or "",
            "subject_name": item["subject_name"] or "",
            "students_count": item["students_count"],
            "avg_marks": two(item["avg_marks"]),
            "avg_gpa": two(item["avg_gpa"]),
        }


# ── Staff, library and stores ─────────────────────────────────────────────

class HrStaffAttendanceReportView(BaseReportAPIView):
    read_code = "human_resource.staff_attendance.view"
    filter_serializer_class = HrStaffAttendanceFilterSerializer
    service_method = "hr_staff_attendance"
    card_filters = ("attendance_type",)
    export_filename = "hr_staff_attendance_report"
    export_title = "HR Staff Attendance Report"
    columns = (
        Column("Date", "attendance_date", "date", sort=("attendance_date",)),
        Column("Attendance", "attendance_type", "badge", sort=("attendance_type",)),
        Column("Staff No", "staff_no", sort=("staff__staff_no",)),
        Column("Staff", "staff_name", "person", sort=person("staff")),
        Column("Department", "department", sort=("staff__department__name",)),
        Column("Designation", "designation", sort=("staff__designation__name",)),
        Column("Note", "note"),
    )
    groups = {
        "staff": Group(
            "By staff member",
            (Column("Staff No", "number", sort=("number",)), Column("Staff", "person", "person", sort=("person",)), Column("Department", "department", sort=("department",))),
            {"number": "staff__staff_no", "person": full_name("staff"), "department": "staff__department__name", "staff_pk": "staff_id"},
            ("person", "staff_pk"),
        ),
        "department": one_group("By department", "Department", "staff__department__name"),
        "position": one_group("By position", "Position", "staff__designation__name"),
        "day": one_group("By day", "Date", "attendance_date", "date", newest=True),
    }
    # For staff "L" is approved leave, not late. It is shown, but it is not a missed day, as on the staff attendance page.
    measures = (
        number("Present", "present", COUNTS["present"]),
        number("Leave", "late", COUNTS["late"]),
        number("Half Day", "half_day", COUNTS["half_day"]),
        number("Absent", "absent", COUNTS["absent"]),
        number("Attendance %", "rate", rate("present", marked=("present", "half_day", "absent")), "percent"),
    )

    def cards(self, rows, filters, school):
        found = rows.order_by().aggregate(**COUNTS, staff=Count("staff_id", distinct=True), days=Count("attendance_date", distinct=True))
        percent = attended_percent(present=found["present"], half_day=found["half_day"], absent=found["absent"])
        return [
            card("Attendance", "-" if percent is None else f"{percent}%", f"{found['staff']:,} staff over {plural(found['days'], 'day')}", kind="text"),
            card("Absent", found["absent"], "Days missed", filter={"attendance_type": "A"}),
            card("On leave", found["late"], "Approved leave days", filter={"attendance_type": "L"}),
            card("Half day", found["half_day"], "Counted as half", filter={"attendance_type": "F"}),
        ]

    def map_row(self, item):
        return {
            "attendance_id": item.id,
            "attendance_date": item.attendance_date,
            "attendance_type": item.get_attendance_type_display(),
            "staff_no": item.staff.staff_no or "",
            "staff_name": name_of(item.staff),
            "department": label_of(item.staff.department),
            "designation": label_of(item.staff.designation),
            "note": readable(item.note),
        }


class LibraryIssueReturnReportView(BaseReportAPIView):
    read_code = "library.reports.view"
    filter_serializer_class = LibraryIssueReturnFilterSerializer
    service_method = "library_issue_return"
    card_filters = ("status",)
    export_filename = "library_issue_return_report"
    export_title = "Library Issue and Return Report"
    total_field = "fine_amount"
    columns = (
        Column("Issue Date", "issue_date", "date", sort=("issue_date",)),
        Column("Book", "book_title", sort=("book__title",)),
        Column("Member", "member_name", "person", sort=(*person("member__student"), *person("member__staff"))),
        Column("Member Type", "member_type", sort=("member__member_type",)),
        Column("Due Date", "due_date", "date", sort=("due_date",)),
        Column("Return Date", "return_date", "date", sort=("return_date",)),
        Column("Status", "status", "badge", sort=("status", "due_date")),
        Column("Days Late", "days_late", "overdue"),
        Column("Fine", "fine_amount", "money", sort=("fine_amount",)),
    )
    groups = {
        "book": one_group("By book", "Book", "book__title"),
        "month": one_group("By month", "Month", TruncMonth("issue_date"), "month", newest=True),
        "type": one_group("By member type", "Member Type", "member__member_type", names={"student": "Student", "teacher": "Teacher", "staff": "Staff"}),
    }
    measures = (
        number("Loans", "loans", Count("id")),
        number("Out Now", "out", Count("id", filter=Q(status="issued"))),
        number("Lost", "gone", Count("id", filter=Q(status="lost"))),
        number("Fines", "money", Sum("fine_amount"), "money"),
    )

    def cards(self, rows, filters, school):
        late = Q(status="issued", due_date__lt=school_today())
        found = rows.order_by().aggregate(
            loans=Count("id"), out=Count("id", filter=Q(status="issued")), late=Count("id", filter=late), fines=Sum("fine_amount"),
            readers=Count("member_id", distinct=True),
        )
        return [
            card("Loans", found["loans"], plural(found["readers"], "reader")),
            card("Out now", found["out"], "Not returned yet", filter={"status": "issued"}),
            card("Overdue", found["late"], "Past the return date" if found["late"] else "Nothing is late", filter={"status": "overdue"}, attention=found["late"]),
            card("Fines", found["fines"], "Charged at return", kind="money"),
        ]

    def map_row(self, item):
        end = item.return_date or school_today()
        late = max((end - item.due_date).days, 0) if item.status != "lost" else 0
        return {
            "issue_id": item.id,
            "issue_date": item.issue_date,
            "book_title": label_of(item.book, "title"),
            "member_name": name_of(item.member.student or item.member.staff),
            "member_type": item.member.get_member_type_display(),
            "due_date": item.due_date,
            "return_date": item.return_date,
            "status": "Overdue" if late and item.status == "issued" else item.get_status_display(),
            "days_late": late,
            "fine_amount": item.fine_amount,
        }


STOCK_VALUE = ExpressionWrapper(F("quantity") * F("unit_cost"), output_field=MONEY)
LOW = Q(quantity__lte=F("reorder_level"))


class InventoryStockReportView(BaseReportAPIView):
    read_code = "inventory.item.view"
    filter_serializer_class = InventoryStockFilterSerializer
    service_method = "inventory_stock"
    card_filters = ("low_stock_only",)
    export_filename = "inventory_stock_report"
    export_title = "Inventory Stock Report"
    columns = (
        Column("Item Code", "item_code", sort=("item_code",)),
        Column("Item", "item_name", sort=("name",)),
        Column("Category", "category", sort=("category__title",)),
        Column("Supplier", "supplier", sort=("supplier__name",)),
        Column("Quantity", "quantity", "number", sort=("quantity",)),
        Column("Reorder Level", "reorder_level", "number", sort=("reorder_level",)),
        Column("Stock Status", "stock_status", "badge"),
        Column("Unit Cost", "unit_cost", "money", sort=("unit_cost",)),
        Column("Unit Price", "unit_price", "money", sort=("unit_price",)),
        Column("Stock Value", "stock_value", "money", sort=("stock_value",)),
    )
    groups = {
        "category": one_group("By category", "Category", "category__title"),
        "supplier": one_group("By supplier", "Supplier", "supplier__name"),
    }
    measures = (
        number("Items", "items", Count("id")),
        number("Running Low", "low", Count("id", filter=LOW)),
        number("Stock Value", "money", Sum("stock_value"), "money"),
    )

    def rows(self, school_id, filters):
        return super().rows(school_id, filters).annotate(stock_value=STOCK_VALUE)

    def cards(self, rows, filters, school):
        found = rows.order_by().aggregate(
            items=Count("id"), low=Count("id", filter=LOW), none=Count("id", filter=Q(quantity__lte=0)), worth=Sum("stock_value"))
        return [
            card("Items", found["items"], "In this list"),
            card("Running low", found["low"], "At or below the reorder level", filter={"low_stock_only": "true"}, attention=found["low"]),
            card("Out of stock", found["none"], "Nothing left", attention=found["none"]),
            card("Stock value", found["worth"], "Quantity at unit cost", kind="money"),
        ]

    def map_row(self, item):
        return {
            "item_id": item.id,
            "item_code": item.item_code or "",
            "item_name": item.name or "",
            "category": label_of(item.category, "title"),
            "supplier": label_of(item.supplier),
            "quantity": item.quantity,
            "reorder_level": item.reorder_level,
            "stock_status": "Out of stock" if item.quantity <= 0 else "Low" if item.quantity <= item.reorder_level else "Available",
            "unit_cost": item.unit_cost,
            "unit_price": item.unit_price,
            "stock_value": item.stock_value,
        }
