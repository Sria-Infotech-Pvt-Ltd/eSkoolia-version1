from decimal import Decimal

from django.core.paginator import Paginator
from django.db.models import Sum
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.access_control.permission_classes import CodeByMethod
from apps.attendance.reasons import readable

from .export_utils import build_export_response
from .serializers import (
    AcademicClassPerformanceFilterSerializer,
    AcademicClassPerformanceRowSerializer,
    AccountsExpenseFilterSerializer,
    AccountsExpenseRowSerializer,
    AccountsFeeCollectionFilterSerializer,
    AccountsFeeCollectionRowSerializer,
    BehaviourIncidentFilterSerializer,
    BehaviourIncidentRowSerializer,
    ExamMarksFilterSerializer,
    ExamMarksRowSerializer,
    ExamResultSummaryFilterSerializer,
    ExamResultSummaryRowSerializer,
    HrStaffAttendanceFilterSerializer,
    HrStaffAttendanceRowSerializer,
    InventoryStockFilterSerializer,
    InventoryStockRowSerializer,
    LibraryIssueReturnFilterSerializer,
    LibraryIssueReturnRowSerializer,
    StudentAttendanceFilterSerializer,
    StudentAttendanceRowSerializer,
    StudentListFilterSerializer,
    StudentListRowSerializer,
    TransportStudentFilterSerializer,
    TransportStudentRowSerializer,
)
from .services import ReportQueryService


def _safe_decimal(value, default: str = "0.00") -> Decimal:
    if value is None:
        return Decimal(default)
    if isinstance(value, Decimal):
        return value
    return Decimal(str(value))


def _full_name(first_name: str | None, last_name: str | None) -> str:
    return f"{first_name or ''} {last_name or ''}".strip()


MONEY = {"amount_paid", "amount", "fine_amount", "fare", "unit_cost", "unit_price"}
PDF_ROW_LIMIT = 3000  # about 100 pages; more than that belongs in a spreadsheet


class BaseReportAPIView(APIView):
    """School admins see every report; other staff need one of the report's `read_code`s.

    `export_columns` is the one description of a report: the screen, the CSV, the Excel sheet
    and the PDF all show these columns, under these names.
    """

    permission_classes = [IsAuthenticated, CodeByMethod]
    read_code = ()
    filter_serializer_class = None
    row_serializer_class = None
    service_method = ""
    export_filename = "report"
    export_title = "Report"
    export_columns = ()
    total_field = ""  # a money column added up over every row found, not only the page shown

    def map_row(self, item):
        raise NotImplementedError

    def get(self, request, *args, **kwargs):
        school = request.user.school
        if not school:
            return Response({"detail": "School context is required."}, status=status.HTTP_400_BAD_REQUEST)

        filter_serializer = self.filter_serializer_class(data=request.query_params)
        filter_serializer.is_valid(raise_exception=True)
        filters = filter_serializer.validated_data
        queryset = getattr(ReportQueryService, self.service_method)(school.pk, filters)
        total = None
        if self.total_field:
            total = queryset.aggregate(total=Sum(self.total_field))["total"] or 0
            total = Decimal(total).quantize(Decimal("0.01"))

        export_format = filters.get("export")
        if export_format:
            if export_format == "pdf" and len(queryset[:PDF_ROW_LIMIT + 1]) > PDF_ROW_LIMIT:
                raise ValidationError({"detail": f"A PDF holds up to {PDF_ROW_LIMIT:,} rows. Choose a class or dates, or use Excel."})
            return build_export_response(
                export_format=export_format,
                rows=[self.map_row(item) for item in queryset],
                columns=self.export_columns,
                filename=self.export_filename,
                title=self.export_title,
                school=school,
                total=(self.total_field, total) if self.total_field else None,
            )

        paginator = Paginator(queryset, filters["page_size"])
        # Rows can go while someone is reading: show the last page there is, not an empty one.
        page = min(filters["page"], paginator.num_pages)
        rows = [self.map_row(item) for item in paginator.page(page)]
        return Response({
            "count": paginator.count,
            "page": page,
            "page_size": filters["page_size"],
            "total_pages": paginator.num_pages,
            "columns": [{"key": key, "label": label, "money": key in MONEY} for label, key in self.export_columns],
            "total": None if total is None else str(total),
            "results": self.row_serializer_class(rows, many=True).data,
        })


class AccountsFeeCollectionReportView(BaseReportAPIView):
    read_code = ("fees.fees_collection.view", "accounts.ledger_entries.view")
    filter_serializer_class = AccountsFeeCollectionFilterSerializer
    row_serializer_class = AccountsFeeCollectionRowSerializer
    service_method = "accounts_fee_collection"
    export_filename = "accounts_fee_collection_report"
    export_title = "Fee Collection Report"
    total_field = "amount_paid"
    export_columns = (
        ("Paid At", "paid_at"),
        ("Admission No", "admission_no"),
        ("Student", "student_name"),
        ("Class", "class_name"),
        ("Section", "section_name"),
        ("Fees Type", "fees_type"),
        ("Paid For", "paid_for"),
        ("Amount Paid", "amount_paid"),
        ("Method", "method"),
        ("Status", "payment_status"),
        ("Reference", "transaction_reference"),
    )

    def map_row(self, item):
        return {
            "payment_id": item.id,
            "paid_at": item.paid_at,
            "admission_no": item.student.admission_no if item.student else "",
            "student_name": _full_name(getattr(item.student, "first_name", ""), getattr(item.student, "last_name", "")),
            "class_name": getattr(getattr(item.student, "current_class", None), "name", ""),
            "section_name": getattr(getattr(item.student, "current_section", None), "name", ""),
            "fees_type": getattr(getattr(item.assignment, "fees_type", None), "name", ""),
            "paid_for": item.paid_for,
            "amount_paid": _safe_decimal(item.amount_paid),
            "method": item.get_method_display() if item.method else "",
            "payment_status": item.get_status_display() if item.status else "",
            "transaction_reference": item.transaction_reference or "",
        }


class AccountsExpenseReportView(BaseReportAPIView):
    read_code = "accounts.ledger_entries.view"
    filter_serializer_class = AccountsExpenseFilterSerializer
    row_serializer_class = AccountsExpenseRowSerializer
    service_method = "accounts_expense"
    export_filename = "accounts_expense_report"
    export_title = "Expense Report"
    total_field = "amount"
    export_columns = (
        ("Entry Date", "entry_date"),
        ("Account Code", "account_code"),
        ("Account Name", "account_name"),
        ("Amount", "amount"),
        ("Reference No", "reference_no"),
        ("Description", "description"),
        ("Created By", "created_by"),
    )

    def map_row(self, item):
        created_by = ""
        if item.created_by:
            created_by = item.created_by.get_full_name() or item.created_by.username
        return {
            "ledger_id": item.id,
            "entry_date": item.entry_date,
            "account_code": getattr(item.account, "code", "") if item.account else "",
            "account_name": getattr(item.account, "name", "") if item.account else "",
            "amount": _safe_decimal(item.amount),
            "reference_no": item.reference_no or "",
            "description": item.description or "",
            "created_by": created_by,
        }


class StudentListReportView(BaseReportAPIView):
    read_code = "student_info.student_list.view"
    filter_serializer_class = StudentListFilterSerializer
    row_serializer_class = StudentListRowSerializer
    service_method = "student_list"
    export_filename = "student_list_report"
    export_title = "Student List Report"
    export_columns = (
        ("Admission No", "admission_no"),
        ("Roll No", "roll_no"),
        ("Student", "student_name"),
        ("Class", "class_name"),
        ("Section", "section_name"),
        ("Guardian", "guardian_name"),
        ("Phone", "phone"),
        ("Gender", "gender"),
        ("Status", "status"),
    )

    def map_row(self, item):
        guardian_phone = ""
        if item.guardian:
            guardian_phone = getattr(item.guardian, "phone", "") or ""

        return {
            "student_id": item.id,
            "admission_no": item.admission_no or "",
            "roll_no": item.roll_no or "",
            "student_name": _full_name(item.first_name, item.last_name),
            "class_name": getattr(item.current_class, "name", "") if item.current_class else "",
            "section_name": getattr(item.current_section, "name", "") if item.current_section else "",
            "guardian_name": getattr(item.guardian, "full_name", "") if item.guardian else "",
            "phone": guardian_phone,
            "gender": item.get_gender_display() if item.gender else "",
            "status": item.get_status_display(),
        }


class StudentAttendanceReportView(BaseReportAPIView):
    read_code = "student_info.student_attendance.view"
    filter_serializer_class = StudentAttendanceFilterSerializer
    row_serializer_class = StudentAttendanceRowSerializer
    service_method = "student_attendance"
    export_filename = "student_attendance_report"
    export_title = "Student Attendance Report"
    export_columns = (
        ("Date", "attendance_date"),
        ("Attendance", "attendance_type"),
        ("Admission No", "admission_no"),
        ("Student", "student_name"),
        ("Class", "class_name"),
        ("Section", "section_name"),
        ("Notes", "notes"),
    )

    def map_row(self, item):
        return {
            "attendance_id": item.id,
            "attendance_date": item.attendance_date,
            "attendance_type": item.get_attendance_type_display() if item.attendance_type else "",
            "admission_no": item.student.admission_no if item.student else "",
            "student_name": _full_name(
                getattr(item.student, "first_name", "") if item.student else "",
                getattr(item.student, "last_name", "") if item.student else "",
            ),
            "class_name": getattr(getattr(item.student, "current_class", None), "name", ""),
            "section_name": getattr(getattr(item.student, "current_section", None), "name", ""),
            "notes": readable(item.notes),
        }


class ExamMarksReportView(BaseReportAPIView):
    read_code = "examination.marks_register.view"
    filter_serializer_class = ExamMarksFilterSerializer
    row_serializer_class = ExamMarksRowSerializer
    service_method = "exam_marks"
    export_filename = "exam_marks_report"
    export_title = "Exam Marks Report"
    export_columns = (
        ("Exam Term", "exam_term"),
        ("Class", "class_name"),
        ("Section", "section_name"),
        ("Subject", "subject_name"),
        ("Admission No", "admission_no"),
        ("Student", "student_name"),
        ("Total Marks", "total_marks"),
        ("GPA", "gpa"),
        ("Grade", "grade"),
        ("Absent", "is_absent"),
    )

    def map_row(self, item):
        return {
            "register_id": item.id,
            "exam_term": getattr(item.exam_term, "title", "") if item.exam_term else "",
            "class_name": getattr(item.school_class, "name", "") if item.school_class else "",
            "section_name": getattr(item.section, "name", "") if item.section else "",
            "subject_name": getattr(item.subject, "name", "") if item.subject else "",
            "admission_no": item.student.admission_no if item.student else "",
            "student_name": _full_name(
                getattr(item.student, "first_name", "") if item.student else "",
                getattr(item.student, "last_name", "") if item.student else "",
            ),
            "total_marks": _safe_decimal(getattr(item, "total_marks", None)),
            "gpa": _safe_decimal(getattr(item, "total_gpa_point", None), default="0.00"),
            "grade": item.total_gpa_grade,
            "is_absent": bool(getattr(item, "is_absent", False)),
        }


class ExamResultSummaryReportView(BaseReportAPIView):
    read_code = ("examination.result_publish.view", "examination.merit_list.view")
    filter_serializer_class = ExamResultSummaryFilterSerializer
    row_serializer_class = ExamResultSummaryRowSerializer
    service_method = "exam_result_summary"
    export_filename = "exam_result_summary_report"
    export_title = "Exam Result Summary Report"
    export_columns = (
        ("Exam Term", "exam_term"),
        ("Class", "class_name"),
        ("Section", "section_name"),
        ("Total Students", "total_students"),
        ("Present", "present_students"),
        ("Absent", "absent_students"),
        ("Pass", "pass_students"),
        ("Fail", "fail_students"),
        ("Average Marks", "avg_marks"),
        ("Average GPA", "avg_gpa"),
    )

    def map_row(self, item):
        total_students = item.get("total_students", 0) or 0
        absent_students = item.get("absent_students", 0) or 0
        return {
            "exam_term": item.get("exam_term_name", "") or "",
            "class_name": item.get("class_name", "") or "",
            "section_name": item.get("section_name", "") or "",
            "total_students": total_students,
            "present_students": max(total_students - absent_students, 0),
            "absent_students": absent_students,
            "pass_students": item.get("pass_students", 0) or 0,
            "fail_students": item.get("fail_students", 0) or 0,
            "avg_marks": _safe_decimal(item.get("avg_marks")),
            "avg_gpa": _safe_decimal(item.get("avg_gpa"), default="0.00"),
        }


class LibraryIssueReturnReportView(BaseReportAPIView):
    read_code = "library.reports.view"
    filter_serializer_class = LibraryIssueReturnFilterSerializer
    row_serializer_class = LibraryIssueReturnRowSerializer
    service_method = "library_issue_return"
    export_filename = "library_issue_return_report"
    export_title = "Library Issue and Return Report"
    total_field = "fine_amount"
    export_columns = (
        ("Issue Date", "issue_date"),
        ("Due Date", "due_date"),
        ("Return Date", "return_date"),
        ("Status", "status"),
        ("Book", "book_title"),
        ("Member Type", "member_type"),
        ("Member", "member_name"),
        ("Fine", "fine_amount"),
    )

    def map_row(self, item):
        member_type = item.member.get_member_type_display() if item.member else ""
        member_name = ""
        if item.member:
            if item.member.student:
                member_name = _full_name(item.member.student.first_name, item.member.student.last_name)
            elif item.member.staff:
                member_name = _full_name(item.member.staff.first_name, item.member.staff.last_name)

        return {
            "issue_id": item.id,
            "issue_date": item.issue_date,
            "due_date": item.due_date,
            "return_date": item.return_date,
            "status": item.get_status_display() if item.status else "",
            "book_title": getattr(item.book, "title", "") if item.book else "",
            "member_type": member_type,
            "member_name": member_name,
            "fine_amount": _safe_decimal(item.fine_amount),
        }


class AcademicClassPerformanceReportView(BaseReportAPIView):
    read_code = "examination.result_publish.view"
    filter_serializer_class = AcademicClassPerformanceFilterSerializer
    row_serializer_class = AcademicClassPerformanceRowSerializer
    service_method = "academic_class_performance"
    export_filename = "academic_class_performance_report"
    export_title = "Academic Class Performance Report"
    export_columns = (
        ("Class", "class_name"),
        ("Section", "section_name"),
        ("Subject", "subject_name"),
        ("Students", "students_count"),
        ("Average Marks", "avg_marks"),
        ("Average GPA", "avg_gpa"),
    )

    def map_row(self, item):
        return {
            "class_name": item.get("class_name", "") or "",
            "section_name": item.get("section_name", "") or "",
            "subject_name": item.get("subject_name", "") or "",
            "students_count": item.get("students_count", 0) or 0,
            "avg_marks": _safe_decimal(item.get("avg_marks")),
            "avg_gpa": _safe_decimal(item.get("avg_gpa"), default="0.00"),
        }


class HrStaffAttendanceReportView(BaseReportAPIView):
    read_code = "human_resource.staff_attendance.view"
    filter_serializer_class = HrStaffAttendanceFilterSerializer
    row_serializer_class = HrStaffAttendanceRowSerializer
    service_method = "hr_staff_attendance"
    export_filename = "hr_staff_attendance_report"
    export_title = "HR Staff Attendance Report"
    export_columns = (
        ("Date", "attendance_date"),
        ("Attendance", "attendance_type"),
        ("Staff No", "staff_no"),
        ("Staff", "staff_name"),
        ("Department", "department"),
        ("Designation", "designation"),
        ("Note", "note"),
    )

    def map_row(self, item):
        return {
            "attendance_id": item.id,
            "attendance_date": item.attendance_date,
            "attendance_type": item.get_attendance_type_display() if item.attendance_type else "",
            "staff_no": getattr(item.staff, "staff_no", "") if item.staff else "",
            "staff_name": _full_name(
                getattr(item.staff, "first_name", "") if item.staff else "",
                getattr(item.staff, "last_name", "") if item.staff else "",
            ),
            "department": getattr(getattr(item.staff, "department", None), "name", ""),
            "designation": getattr(getattr(item.staff, "designation", None), "name", ""),
            "note": item.note or "",
        }


class TransportStudentReportView(BaseReportAPIView):
    read_code = ("transport.student_report.view", "transport.report.view")
    filter_serializer_class = TransportStudentFilterSerializer
    row_serializer_class = TransportStudentRowSerializer
    service_method = "transport_student"
    export_filename = "transport_student_report"
    export_title = "Transport Student Report"
    export_columns = (
        ("Admission No", "admission_no"),
        ("Student", "student_name"),
        ("Class", "class_name"),
        ("Section", "section_name"),
        ("Route", "route_name"),
        ("Fare", "fare"),
        ("Vehicle No", "vehicle_no"),
        ("Vehicle Model", "vehicle_model"),
    )

    def map_row(self, item):
        return {
            "student_id": item.id,
            "admission_no": item.admission_no or "",
            "student_name": _full_name(item.first_name, item.last_name),
            "class_name": getattr(item.current_class, "name", "") if item.current_class else "",
            "section_name": getattr(item.current_section, "name", "") if item.current_section else "",
            "route_name": getattr(item.transport_route, "title", "") if item.transport_route else "",
            "fare": _safe_decimal(getattr(item.transport_route, "fare", None)) if item.transport_route else None,
            "vehicle_no": getattr(item.vehicle, "vehicle_no", "") if item.vehicle else "",
            "vehicle_model": getattr(item.vehicle, "vehicle_model", "") if item.vehicle else "",
        }


class InventoryStockReportView(BaseReportAPIView):
    read_code = "inventory.item.view"
    filter_serializer_class = InventoryStockFilterSerializer
    row_serializer_class = InventoryStockRowSerializer
    service_method = "inventory_stock"
    export_filename = "inventory_stock_report"
    export_title = "Inventory Stock Report"
    export_columns = (
        ("Item Code", "item_code"),
        ("Item", "item_name"),
        ("Category", "category"),
        ("Supplier", "supplier"),
        ("Quantity", "quantity"),
        ("Reorder Level", "reorder_level"),
        ("Stock Status", "stock_status"),
        ("Unit Cost", "unit_cost"),
        ("Unit Price", "unit_price"),
    )

    def map_row(self, item):
        quantity = _safe_decimal(item.quantity)
        reorder_level = _safe_decimal(item.reorder_level)
        return {
            "item_id": item.id,
            "item_code": item.item_code or "",
            "item_name": item.name or "",
            "category": getattr(item.category, "title", "") if item.category else "",
            "supplier": getattr(item.supplier, "name", "") if item.supplier else "",
            "quantity": quantity,
            "reorder_level": reorder_level,
            "stock_status": "Low" if quantity <= reorder_level else "Available",
            "unit_cost": _safe_decimal(item.unit_cost),
            "unit_price": _safe_decimal(item.unit_price),
        }


class BehaviourIncidentsReportView(BaseReportAPIView):
    read_code = "behaviour.assigned_incident.view"
    filter_serializer_class = BehaviourIncidentFilterSerializer
    row_serializer_class = BehaviourIncidentRowSerializer
    service_method = "behaviour_incidents"
    export_filename = "behaviour_incidents_report"
    export_title = "Behaviour Incidents Report"
    export_columns = (
        ("Assigned At", "assigned_at"),
        ("Incident", "incident"),
        ("Point", "point"),
        ("Admission No", "admission_no"),
        ("Student", "student_name"),
        ("Class", "class_name"),
        ("Section", "section_name"),
        ("Assigned By", "assigned_by"),
    )

    def map_row(self, item):
        assigned_by = ""
        if item.assigned_by:
            assigned_by = item.assigned_by.get_full_name() or item.assigned_by.username

        class_name = ""
        section_name = ""
        if item.student:
            class_name = getattr(item.student.current_class, "name", "") if item.student.current_class else ""
            section_name = getattr(item.student.current_section, "name", "") if item.student.current_section else ""
        if not class_name and item.record:
            class_name = getattr(item.record.school_class, "name", "") if item.record.school_class else ""
        if not section_name and item.record:
            section_name = getattr(item.record.section, "name", "") if item.record.section else ""

        return {
            "assignment_id": item.id,
            "assigned_at": item.created_at,
            "incident": getattr(item.incident, "title", "") if item.incident else "",
            "point": getattr(item.incident, "point", 0) if item.incident else 0,
            "admission_no": getattr(item.student, "admission_no", "") if item.student else "",
            "student_name": _full_name(
                getattr(item.student, "first_name", "") if item.student else "",
                getattr(item.student, "last_name", "") if item.student else "",
            ),
            "class_name": class_name,
            "section_name": section_name,
            "assigned_by": assigned_by,
        }
