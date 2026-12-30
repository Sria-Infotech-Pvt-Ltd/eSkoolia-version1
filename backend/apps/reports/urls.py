from django.urls import path
from .academics_views import (
    AcademicsHomeworkEvaluationView,
    AcademicsReportsDownloadFileView,
    AcademicsReportsDownloadsView,
    AcademicsReportsSummaryView,
    AcademicsSyllabusProgressView,
)
from .views import (
    AcademicClassPerformanceReportView,
    AccountsExpenseReportView,
    AccountsFeeCollectionReportView,
    BehaviourIncidentsReportView,
    ExamMarksReportView,
    ExamResultSummaryReportView,
    FeesDueReportView,
    HrStaffAttendanceReportView,
    InventoryStockReportView,
    LibraryIssueReturnReportView,
    StudentAttendanceReportView,
    StudentListReportView,
    StudentMedicalReportView,
    TransportStudentReportView,
)

app_name = 'reports'

urlpatterns = [
    path("accounts/fee-collection/", AccountsFeeCollectionReportView.as_view(), name="accounts_fee_collection_report"),
    path("accounts/fees-due/", FeesDueReportView.as_view(), name="fees_due_report"),
    path("accounts/expense/", AccountsExpenseReportView.as_view(), name="accounts_expense_report"),
    path("students/list/", StudentListReportView.as_view(), name="students_list_report"),
    path("students/medical/", StudentMedicalReportView.as_view(), name="students_medical_report"),
    path("students/attendance/", StudentAttendanceReportView.as_view(), name="students_attendance_report"),
    path("examination/marks/", ExamMarksReportView.as_view(), name="examination_marks_report"),
    path("examination/result-summary/", ExamResultSummaryReportView.as_view(), name="examination_result_summary_report"),
    path("library/issue-return/", LibraryIssueReturnReportView.as_view(), name="library_issue_return_report"),
    path("academic/class-performance/", AcademicClassPerformanceReportView.as_view(), name="academic_class_performance_report"),
    path("hr/staff-attendance/", HrStaffAttendanceReportView.as_view(), name="hr_staff_attendance_report"),
    path("transport/student/", TransportStudentReportView.as_view(), name="transport_student_report"),
    path("inventory/stock/", InventoryStockReportView.as_view(), name="inventory_stock_report"),
    path("behaviour/incidents/", BehaviourIncidentsReportView.as_view(), name="behaviour_incidents_report"),

    path("academics/summary/", AcademicsReportsSummaryView.as_view(), name="academics_reports_summary"),
    path("academics/syllabus-progress/", AcademicsSyllabusProgressView.as_view(), name="academics_syllabus_progress"),
    path("academics/homework-evaluation/", AcademicsHomeworkEvaluationView.as_view(), name="academics_homework_evaluation"),
    path("academics/downloads/", AcademicsReportsDownloadsView.as_view(), name="academics_reports_downloads"),
    path("academics/downloads/<str:key>/", AcademicsReportsDownloadFileView.as_view(), name="academics_reports_download_file"),
]
