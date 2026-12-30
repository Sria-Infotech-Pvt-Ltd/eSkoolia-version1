from rest_framework import serializers

from apps.fees.models import Payment

ATTENDANCE = [("P", "Present"), ("A", "Absent"), ("L", "Late"), ("F", "Half Day"), ("H", "Holiday")]
OVERDUE = [("1-15", "1 to 15 days"), ("16-30", "16 to 30 days"), ("31-90", "31 to 90 days"), ("91+", "More than 90 days"), ("31+", "More than 30 days")]


class BaseReportFilterSerializer(serializers.Serializer):
    page = serializers.IntegerField(required=False, min_value=1, default=1)
    page_size = serializers.IntegerField(required=False, min_value=1, max_value=200, default=20)
    export = serializers.ChoiceField(required=False, choices=["csv", "excel", "pdf"])
    columns = serializers.CharField(required=False, allow_blank=True)  # for a file: only these columns
    sort = serializers.CharField(required=False, allow_blank=True)  # a column, "-" in front for the highest first
    group = serializers.CharField(required=False, allow_blank=True)
    keyword = serializers.CharField(required=False, allow_blank=True)
    start_date = serializers.DateField(required=False)
    end_date = serializers.DateField(required=False)
    class_id = serializers.IntegerField(required=False, min_value=1)
    section_id = serializers.IntegerField(required=False, min_value=1)
    student_id = serializers.IntegerField(required=False, min_value=1)

    def validate(self, attrs):
        start, end = attrs.get("start_date"), attrs.get("end_date")
        if start and end and start > end:
            raise serializers.ValidationError({"end_date": "The end date is before the start date."})
        return attrs


class AccountsFeeCollectionFilterSerializer(BaseReportFilterSerializer):
    method = serializers.ChoiceField(required=False, allow_blank=True, choices=Payment.METHOD_CHOICES)
    status = serializers.ChoiceField(required=False, allow_blank=True, choices=[("waiting", "Waiting to clear"), *Payment.STATUS_CHOICES])


class FeesDueFilterSerializer(BaseReportFilterSerializer):
    overdue = serializers.ChoiceField(required=False, allow_blank=True, choices=OVERDUE)
    tier = serializers.ChoiceField(
        required=False, allow_blank=True, choices=[("1", "1 to 15 days late"), ("2", "16 to 30 days late"), ("3", "Over 30 days late")])


class AccountsExpenseFilterSerializer(BaseReportFilterSerializer):
    account_id = serializers.IntegerField(required=False, min_value=1)


class StudentListFilterSerializer(BaseReportFilterSerializer):
    gender = serializers.CharField(required=False, allow_blank=True)
    status = serializers.ChoiceField(
        required=False, default="active",
        choices=[("active", "Studying here"), ("left", "Left the school"), ("inactive", "Inactive"), ("all", "Everyone")],
    )


class MedicalFilterSerializer(BaseReportFilterSerializer):
    need = serializers.ChoiceField(
        required=False, allow_blank=True, choices=[("allergy", "Allergies"), ("medicine", "Medicines"), ("condition", "Medical conditions")])


class StudentAttendanceFilterSerializer(BaseReportFilterSerializer):
    attendance_type = serializers.ChoiceField(required=False, allow_blank=True, choices=ATTENDANCE)


class ExamMarksFilterSerializer(BaseReportFilterSerializer):
    result = serializers.ChoiceField(required=False, allow_blank=True, choices=[("pass", "Passed"), ("fail", "Not passed"), ("absent", "Absent")])
    exam_term_id = serializers.IntegerField(required=False, min_value=1)
    subject_id = serializers.IntegerField(required=False, min_value=1)


class ExamResultSummaryFilterSerializer(BaseReportFilterSerializer):
    exam_term_id = serializers.IntegerField(required=False, min_value=1)


class LibraryIssueReturnFilterSerializer(BaseReportFilterSerializer):
    status = serializers.ChoiceField(
        required=False, allow_blank=True,
        choices=[("issued", "Out now"), ("overdue", "Overdue"), ("returned", "Returned"), ("lost", "Lost")],
    )
    member_type = serializers.CharField(required=False, allow_blank=True)
    book_id = serializers.IntegerField(required=False, min_value=1)


class AcademicClassPerformanceFilterSerializer(BaseReportFilterSerializer):
    exam_term_id = serializers.IntegerField(required=False, min_value=1)
    subject_id = serializers.IntegerField(required=False, min_value=1)


class HrStaffAttendanceFilterSerializer(BaseReportFilterSerializer):
    department_id = serializers.IntegerField(required=False, min_value=1)
    designation_id = serializers.IntegerField(required=False, min_value=1)
    attendance_type = serializers.ChoiceField(
        required=False, allow_blank=True, choices=[(code, "Leave" if code == "L" else name) for code, name in ATTENDANCE],
    )
    staff_id = serializers.IntegerField(required=False, min_value=1)


class TransportStudentFilterSerializer(BaseReportFilterSerializer):
    route_id = serializers.IntegerField(required=False, min_value=1)
    vehicle_id = serializers.IntegerField(required=False, min_value=1)


class InventoryStockFilterSerializer(BaseReportFilterSerializer):
    category_id = serializers.IntegerField(required=False, min_value=1)
    supplier_id = serializers.IntegerField(required=False, min_value=1)
    low_stock_only = serializers.BooleanField(required=False)


class BehaviourIncidentFilterSerializer(BaseReportFilterSerializer):
    incident_id = serializers.IntegerField(required=False, min_value=1)
