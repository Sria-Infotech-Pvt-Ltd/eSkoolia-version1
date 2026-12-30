from __future__ import annotations

from datetime import date, timedelta

from django.db.models import Avg, Count, F, Min, OuterRef, Q, Subquery, Sum
from django.db.models.functions import Coalesce

from apps.attendance.models import StudentAttendance
from apps.behaviour.models import AssignedIncident
from apps.core.models import Class, Item, Section
from apps.exams.models import ExamMarkRegister
from apps.fees.models import Payment
from apps.fees.services import PENDING_PAYMENT_STATUSES, overdue_fees, paid_between, school_today
from apps.finance.models import LedgerEntry
from apps.hr.models import StaffAttendance
from apps.library.models import BookIssue
from apps.students.health import filled
from apps.students.models import Student

LEFT = ("transferred", "passed_out", "dropped")  # students who were here and have gone


def _by_name(first_name: str, last_name: str, keyword: str) -> Q:
    """Every word must be in the first or the last name, so a full name works too."""
    match = Q()
    for word in keyword.split():
        match &= Q(**{f"{first_name}__icontains": word}) | Q(**{f"{last_name}__icontains": word})
    return match


class ReportQueryService:
    @staticmethod
    def _apply_date_range(queryset, field_name: str, start_date: date | None, end_date: date | None):
        if start_date:
            queryset = queryset.filter(**{f"{field_name}__gte": start_date})
        if end_date:
            queryset = queryset.filter(**{f"{field_name}__lte": end_date})
        return queryset

    @staticmethod
    def accounts_fee_collection(school_id: int, filters: dict):
        queryset = Payment.objects.select_related(
            "student",
            "student__current_class",
            "student__current_section",
            "assignment",
            "assignment__fees_type",
        ).filter(student__school_id=school_id).only(
            "id",
            "paid_at",
            "amount_paid",
            "method",
            "transaction_reference",
            "paid_for",
            "student__admission_no",
            "student__first_name",
            "student__last_name",
            "student__current_class__name",
            "student__current_section__name",
            "status",
            "assignment__fees_type__name",
        )

        queryset = queryset.filter(paid_between(filters.get("start_date"), filters.get("end_date")))

        if filters.get("student_id"):
            queryset = queryset.filter(student_id=filters["student_id"])
        if filters.get("class_id"):
            queryset = queryset.filter(student__current_class_id=filters["class_id"])
        if filters.get("section_id"):
            queryset = queryset.filter(student__current_section_id=filters["section_id"])
        if filters.get("method"):
            queryset = queryset.filter(method=filters["method"])
        # Reversed and failed payments are not money collected; ask for them by status.
        wanted = filters.get("status") or "posted"
        queryset = queryset.filter(status__in=PENDING_PAYMENT_STATUSES) if wanted == "waiting" else queryset.filter(status=wanted)
        if filters.get("keyword"):
            keyword = filters["keyword"]
            queryset = queryset.filter(
                Q(student__admission_no__icontains=keyword)
                | _by_name("student__first_name", "student__last_name", keyword)
                | Q(transaction_reference__icontains=keyword)
                | Q(paid_for__icontains=keyword)
            )

        return queryset.order_by("-paid_at", "-id")

    @staticmethod
    def fees_due(school_id: int, filters: dict):
        today = school_today()
        queryset = overdue_fees(school_id, today).select_related("student__current_section", "student__guardian")
        queryset = ReportQueryService._apply_date_range(queryset, "due_date", filters.get("start_date"), filters.get("end_date"))
        if filters.get("student_id"):
            queryset = queryset.filter(student_id=filters["student_id"])
        if filters.get("class_id"):
            queryset = queryset.filter(student__current_class_id=filters["class_id"])
        if filters.get("section_id"):
            queryset = queryset.filter(student__current_section_id=filters["section_id"])
        if filters.get("overdue"):
            first, _, last = filters["overdue"].rstrip("+").partition("-")
            queryset = queryset.filter(due_date__lte=today - timedelta(days=int(first)))
            if last:
                queryset = queryset.filter(due_date__gte=today - timedelta(days=int(last)))
        if filters.get("tier"):  # as on Dues & Reminders: by the student's oldest unpaid fee, all of the student's fees together
            late = {"1": (1, 15), "2": (16, 30), "3": (31, None)}[filters["tier"]]
            oldest = overdue_fees(school_id, today).order_by().values("student_id").annotate(oldest=Min("due_date")).filter(
                oldest__lte=today - timedelta(days=late[0]))
            if late[1]:
                oldest = oldest.filter(oldest__gte=today - timedelta(days=late[1]))
            queryset = queryset.filter(student_id__in=[student for student, _ in oldest.values_list("student_id", "oldest")])
        if filters.get("keyword"):
            keyword = filters["keyword"]
            queryset = queryset.filter(
                Q(student__admission_no__icontains=keyword) | _by_name("student__first_name", "student__last_name", keyword)
                | Q(fees_type__name__icontains=keyword)
            )
        return queryset.order_by("due_date", "student__first_name", "id")

    @staticmethod
    def accounts_expense(school_id: int, filters: dict):
        queryset = LedgerEntry.objects.select_related("account", "created_by").filter(
            school_id=school_id,
            account__account_type="expense",
        ).only(
            "id",
            "entry_date",
            "amount",
            "reference_no",
            "description",
            "account__code",
            "account__name",
            "created_by__first_name",
            "created_by__last_name",
            "created_by__username",
        )

        queryset = ReportQueryService._apply_date_range(
            queryset,
            "entry_date",
            filters.get("start_date"),
            filters.get("end_date"),
        )

        if filters.get("account_id"):
            queryset = queryset.filter(account_id=filters["account_id"])
        if filters.get("keyword"):
            keyword = filters["keyword"]
            queryset = queryset.filter(
                Q(account__name__icontains=keyword)
                | Q(account__code__icontains=keyword)
                | Q(reference_no__icontains=keyword)
                | Q(description__icontains=keyword)
            )

        return queryset.order_by("-entry_date", "-id")

    @staticmethod
    def student_list(school_id: int, filters: dict):
        queryset = Student.objects.select_related(
            "current_class",
            "current_section",
            "guardian",
        ).filter(school_id=school_id, is_deleted=False).only(
            "id",
            "admission_no",
            "roll_no",
            "first_name",
            "last_name",
            "gender",
            "status",
            "current_class__name",
            "current_section__name",
            "guardian__full_name",
            "guardian__phone",
            "guardian__email",
        )

        if filters.get("class_id"):
            queryset = queryset.filter(current_class_id=filters["class_id"])
        if filters.get("section_id"):
            queryset = queryset.filter(current_section_id=filters["section_id"])
        if filters.get("student_id"):
            queryset = queryset.filter(id=filters["student_id"])
        if filters.get("gender"):
            queryset = queryset.filter(gender=filters["gender"])
        if filters["status"] == "left":
            queryset = queryset.filter(status__in=LEFT)
        elif filters["status"] != "all":
            queryset = queryset.filter(status=filters["status"])
        if filters.get("keyword"):
            keyword = filters["keyword"]
            queryset = queryset.filter(
                Q(admission_no__icontains=keyword)
                | Q(roll_no__icontains=keyword)
                | _by_name("first_name", "last_name", keyword)
            )

        return queryset.order_by("first_name", "last_name", "id")

    @staticmethod
    def student_medical(school_id: int, filters: dict):
        """Students here now with something to look out for, from the medical part of the onboarding form."""
        some = {"allergy": filled("allergies"), "medicine": filled("current_medications"), "condition": filled("medical_conditions")}
        queryset = Student.objects.select_related("current_class", "current_section", "guardian").filter(
            some.get(filters.get("need")) or some["allergy"] | some["medicine"] | some["condition"], school_id=school_id, is_deleted=False, status="active")
        for name, field in (("class_id", "current_class_id"), ("section_id", "current_section_id"), ("student_id", "id")):
            if filters.get(name):
                queryset = queryset.filter(**{field: filters[name]})
        if (keyword := filters.get("keyword")):
            queryset = queryset.filter(
                Q(admission_no__icontains=keyword) | _by_name("first_name", "last_name", keyword) | Q(current_medications__icontains=keyword)
                | Q(allergies__icontains=keyword) | Q(medical_conditions__icontains=keyword))
        return queryset.order_by("current_class__numeric_order", "current_class__name", "current_section__name", "first_name", "last_name", "id")

    @staticmethod
    def student_attendance(school_id: int, filters: dict):
        # The class the child was in on that day, not the one they are in now. Old rows without it use today's class.
        def then(model, field, name):
            return Coalesce(Subquery(model.objects.filter(pk=OuterRef(field)).values(name)[:1]), F(f"student__current_{field[:-3]}__{name}"))

        queryset = StudentAttendance.objects.select_related("student").filter(school_id=school_id).annotate(
            class_then=then(Class, "class_id", "name"), section_then=then(Section, "section_id", "name"),
            class_order=then(Class, "class_id", "numeric_order"),
        ).only(
            "id",
            "attendance_date",
            "attendance_type",
            "notes",
            "student__admission_no",
            "student__first_name",
            "student__last_name",
        )

        queryset = ReportQueryService._apply_date_range(
            queryset,
            "attendance_date",
            filters.get("start_date"),
            filters.get("end_date"),
        )

        if filters.get("student_id"):
            queryset = queryset.filter(student_id=filters["student_id"])
        if filters.get("class_id"):
            queryset = queryset.filter(Q(class_id=filters["class_id"]) | Q(class_id=None, student__current_class_id=filters["class_id"]))
        if filters.get("section_id"):
            queryset = queryset.filter(Q(section_id=filters["section_id"]) | Q(section_id=None, student__current_section_id=filters["section_id"]))
        if filters.get("attendance_type"):
            queryset = queryset.filter(attendance_type=filters["attendance_type"])

        if filters.get("keyword"):
            keyword = filters["keyword"]
            queryset = queryset.filter(
                Q(student__admission_no__icontains=keyword) | _by_name("student__first_name", "student__last_name", keyword)
            )

        return queryset.order_by("-attendance_date", "student_id")

    @staticmethod
    def exam_marks(school_id: int, filters: dict):
        queryset = ExamMarkRegister.objects.select_related(
            "exam_term",
            "school_class",
            "section",
            "subject",
            "student",
        ).filter(school_id=school_id).only(
            "id",
            "total_marks",
            "total_gpa_point",
            "total_gpa_grade",
            "is_absent",
            "exam_term__title",
            "school_class__name",
            "section__name",
            "subject__name",
            "student__admission_no",
            "student__first_name",
            "student__last_name",
        )

        if filters.get("exam_term_id"):
            queryset = queryset.filter(exam_term_id=filters["exam_term_id"])
        if filters.get("class_id"):
            queryset = queryset.filter(school_class_id=filters["class_id"])
        if filters.get("section_id"):
            queryset = queryset.filter(section_id=filters["section_id"])
        if filters.get("student_id"):
            queryset = queryset.filter(student_id=filters["student_id"])
        if filters.get("subject_id"):
            queryset = queryset.filter(subject_id=filters["subject_id"])

        if filters.get("keyword"):
            keyword = filters["keyword"]
            queryset = queryset.filter(
                Q(student__admission_no__icontains=keyword) | _by_name("student__first_name", "student__last_name", keyword)
                | Q(subject__name__icontains=keyword) | Q(exam_term__title__icontains=keyword)
            )
        if filters.get("result") == "absent":
            queryset = queryset.filter(is_absent=True)
        elif filters.get("result"):
            queryset = queryset.filter(is_absent=False, **{f"total_gpa_point__{'gt' if filters['result'] == 'pass' else 'lte'}": 0})

        return queryset.order_by(
            "exam_term_id", "school_class__numeric_order", "school_class__name", "section__name",
            "student__first_name", "student__last_name", "student_id", "subject__name", "id",
        )

    @staticmethod
    def exam_result_summary(school_id: int, filters: dict):
        queryset = ExamMarkRegister.objects.filter(school_id=school_id)

        if filters.get("exam_term_id"):
            queryset = queryset.filter(exam_term_id=filters["exam_term_id"])
        if filters.get("class_id"):
            queryset = queryset.filter(school_class_id=filters["class_id"])
        if filters.get("section_id"):
            queryset = queryset.filter(section_id=filters["section_id"])

        if filters.get("keyword"):
            for word in filters["keyword"].split():
                queryset = queryset.filter(
                    Q(school_class__name__icontains=word) | Q(section__name__iexact=word)
                    | Q(exam_term__title__icontains=word) | Q(subject__name__icontains=word)
                )

        # One row per student first: a child passes only when every paper is passed,
        # and is absent only when every paper was missed.
        papers = queryset.values(
            "student_id", "exam_term_id", exam_term_name=F("exam_term__title"), class_order=F("school_class__numeric_order"),
            class_name=F("school_class__name"), section_name=F("section__name"),
        ).annotate(
            sat=Count("id", filter=Q(is_absent=False)),
            missed=Count("id", filter=Q(is_absent=True)),
            failed=Count("id", filter=Q(is_absent=False, total_gpa_point__lte=0)),
            marks=Sum("total_marks", filter=Q(is_absent=False)), points=Sum("total_gpa_point", filter=Q(is_absent=False)),
        ).order_by()
        rows = {}
        for paper in papers:
            key = (paper["exam_term_id"], paper["class_order"], paper["class_name"] or "", paper["section_name"] or "")
            row = rows.setdefault(key, {
                "exam_term_name": paper["exam_term_name"] or "", "class_name": key[2], "section_name": key[3],
                "total_students": 0, "absent_students": 0, "pass_students": 0, "fail_students": 0,
                "marks": 0, "points": 0, "count": 0,
            })
            row["total_students"] += 1
            if not paper["sat"]:
                row["absent_students"] += 1
            elif paper["failed"] or paper["missed"]:
                row["fail_students"] += 1
            else:
                row["pass_students"] += 1
            row["marks"] += paper["marks"] or 0
            row["points"] += paper["points"] or 0
            row["count"] += paper["sat"]
        for row in rows.values():
            # A paper that was missed has no marks. It is not a zero in the average.
            row["avg_marks"] = row["marks"] / row["count"] if row["count"] else None
            row["avg_gpa"] = row["points"] / row["count"] if row["count"] else None
        return [rows[key] for key in sorted(rows)]

    @staticmethod
    def library_issue_return(school_id: int, filters: dict):
        queryset = BookIssue.objects.select_related(
            "book",
            "member",
            "member__student",
            "member__staff",
        ).filter(school_id=school_id).only(
            "id",
            "issue_date",
            "due_date",
            "return_date",
            "status",
            "fine_amount",
            "book__title",
            "member__member_type",
            "member__card_no",
            "member__student__admission_no",
            "member__student__first_name",
            "member__student__last_name",
            "member__staff__staff_no",
            "member__staff__first_name",
            "member__staff__last_name",
        )

        queryset = ReportQueryService._apply_date_range(
            queryset,
            "issue_date",
            filters.get("start_date"),
            filters.get("end_date"),
        )

        if filters.get("status") == "overdue":
            queryset = queryset.filter(status="issued", due_date__lt=school_today())
        elif filters.get("status"):
            queryset = queryset.filter(status=filters["status"])
        if filters.get("member_type"):
            queryset = queryset.filter(member__member_type=filters["member_type"])
        if filters.get("book_id"):
            queryset = queryset.filter(book_id=filters["book_id"])
        if filters.get("keyword"):
            keyword = filters["keyword"]
            queryset = queryset.filter(
                Q(book__title__icontains=keyword)
                | Q(member__card_no__icontains=keyword)
                | Q(member__student__admission_no__icontains=keyword)
                | _by_name("member__student__first_name", "member__student__last_name", keyword)
                | Q(member__staff__staff_no__icontains=keyword)
                | _by_name("member__staff__first_name", "member__staff__last_name", keyword)
            )

        return queryset.order_by("-issue_date", "-id")

    @staticmethod
    def academic_class_performance(school_id: int, filters: dict):
        queryset = ExamMarkRegister.objects.filter(school_id=school_id)

        if filters.get("exam_term_id"):
            queryset = queryset.filter(exam_term_id=filters["exam_term_id"])
        if filters.get("class_id"):
            queryset = queryset.filter(school_class_id=filters["class_id"])
        if filters.get("section_id"):
            queryset = queryset.filter(section_id=filters["section_id"])
        if filters.get("subject_id"):
            queryset = queryset.filter(subject_id=filters["subject_id"])

        if filters.get("keyword"):
            for word in filters["keyword"].split():
                queryset = queryset.filter(
                    Q(school_class__name__icontains=word) | Q(section__name__iexact=word)
                    | Q(subject__name__icontains=word) | Q(exam_term__title__icontains=word)
                )

        return (
            queryset.values(
                class_name=F("school_class__name"),
                section_name=F("section__name"),
                subject_name=F("subject__name"),
            )
            .annotate(
                students_count=Count("student_id", distinct=True),
                avg_marks=Avg("total_marks", filter=Q(is_absent=False)),
                avg_gpa=Avg("total_gpa_point", filter=Q(is_absent=False)),
            )
            .order_by("school_class__numeric_order", "class_name", "section_name", "subject_name")
        )

    @staticmethod
    def hr_staff_attendance(school_id: int, filters: dict):
        queryset = StaffAttendance.objects.select_related(
            "staff",
            "staff__department",
            "staff__designation",
        ).filter(school_id=school_id).only(
            "id",
            "attendance_date",
            "attendance_type",
            "note",
            "staff__staff_no",
            "staff__first_name",
            "staff__last_name",
            "staff__department__name",
            "staff__designation__name",
        )

        queryset = ReportQueryService._apply_date_range(
            queryset,
            "attendance_date",
            filters.get("start_date"),
            filters.get("end_date"),
        )

        if filters.get("department_id"):
            queryset = queryset.filter(staff__department_id=filters["department_id"])
        if filters.get("designation_id"):
            queryset = queryset.filter(staff__designation_id=filters["designation_id"])
        if filters.get("attendance_type"):
            queryset = queryset.filter(attendance_type=filters["attendance_type"])
        if filters.get("staff_id"):
            queryset = queryset.filter(staff_id=filters["staff_id"])
        if filters.get("keyword"):
            keyword = filters["keyword"]
            queryset = queryset.filter(
                Q(staff__staff_no__icontains=keyword)
                | _by_name("staff__first_name", "staff__last_name", keyword)
            )

        return queryset.order_by("-attendance_date", "staff_id")

    @staticmethod
    def transport_student(school_id: int, filters: dict):
        queryset = Student.objects.select_related(
            "current_class",
            "current_section",
            "transport_route",
            "vehicle",
        ).filter(school_id=school_id, status="active", is_deleted=False).filter(Q(transport_route__isnull=False) | Q(vehicle__isnull=False)).only(
            "id",
            "admission_no",
            "first_name",
            "last_name",
            "current_class__name",
            "current_section__name",
            "transport_route__title",
            "transport_route__fare",
            "vehicle__vehicle_no",
            "vehicle__vehicle_model",
        )

        if filters.get("class_id"):
            queryset = queryset.filter(current_class_id=filters["class_id"])
        if filters.get("section_id"):
            queryset = queryset.filter(current_section_id=filters["section_id"])
        if filters.get("route_id"):
            queryset = queryset.filter(transport_route_id=filters["route_id"])
        if filters.get("vehicle_id"):
            queryset = queryset.filter(vehicle_id=filters["vehicle_id"])
        if filters.get("keyword"):
            keyword = filters["keyword"]
            queryset = queryset.filter(
                Q(admission_no__icontains=keyword)
                | _by_name("first_name", "last_name", keyword)
                | Q(transport_route__title__icontains=keyword) | Q(vehicle__vehicle_no__icontains=keyword)
            )

        return queryset.order_by("first_name", "last_name", "id")

    @staticmethod
    def inventory_stock(school_id: int, filters: dict):
        queryset = Item.objects.select_related("category", "supplier").filter(school_id=school_id).only(
            "id",
            "item_code",
            "name",
            "quantity",
            "reorder_level",
            "unit_cost",
            "unit_price",
            "category__title",
            "supplier__name",
        )

        if filters.get("category_id"):
            queryset = queryset.filter(category_id=filters["category_id"])
        if filters.get("supplier_id"):
            queryset = queryset.filter(supplier_id=filters["supplier_id"])
        if filters.get("low_stock_only"):
            queryset = queryset.filter(quantity__lte=F("reorder_level"))
        if filters.get("keyword"):
            keyword = filters["keyword"]
            queryset = queryset.filter(
                Q(item_code__icontains=keyword)
                | Q(name__icontains=keyword)
                | Q(category__title__icontains=keyword)
            )

        return queryset.order_by("item_code", "name")

    @staticmethod
    def behaviour_incidents(school_id: int, filters: dict):
        queryset = AssignedIncident.objects.select_related(
            "incident",
            "student",
            "student__current_class",
            "student__current_section",
            "record",
            "record__school_class",
            "record__section",
            "assigned_by",
        ).filter(school_id=school_id).only(
            "id",
            "created_at",
            "incident__title",
            "incident__point",
            "student__admission_no",
            "student__first_name",
            "student__last_name",
            "student__current_class__name",
            "student__current_section__name",
            "record__school_class__name",
            "record__section__name",
            "assigned_by__first_name",
            "assigned_by__last_name",
            "assigned_by__username",
        )

        queryset = ReportQueryService._apply_date_range(
            queryset,
            "created_at__date",
            filters.get("start_date"),
            filters.get("end_date"),
        )

        if filters.get("incident_id"):
            queryset = queryset.filter(incident_id=filters["incident_id"])
        if filters.get("student_id"):
            queryset = queryset.filter(student_id=filters["student_id"])
        if filters.get("class_id"):
            queryset = queryset.filter(
                Q(record__school_class_id=filters["class_id"]) | Q(student__current_class_id=filters["class_id"])
            )
        if filters.get("section_id"):
            queryset = queryset.filter(
                Q(record__section_id=filters["section_id"]) | Q(student__current_section_id=filters["section_id"])
            )
        if filters.get("keyword"):
            keyword = filters["keyword"]
            queryset = queryset.filter(
                Q(incident__title__icontains=keyword)
                | Q(student__admission_no__icontains=keyword)
                | _by_name("student__first_name", "student__last_name", keyword)
            )

        return queryset.order_by("-created_at", "-id")
