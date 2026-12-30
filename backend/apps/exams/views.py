from decimal import Decimal
from datetime import date as dt_date
from calendar import monthrange

from apps.core.refusals import refuse
from apps.core.deletion import KeepsRecords
from apps.access_control.permission_classes import user_may
from django.db import transaction
from django.db.models import Avg, Count
from django.db.models import Q
from django.utils import timezone
from django.contrib.auth import get_user_model
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView
from config.pagination import ApiPageNumberPagination

from apps.attendance.holiday_utils import holidays_for
from apps.core.models import AcademicYear, Class, ClassRoom, Section, Subject
from apps.hr.models import Staff
from apps.students.models import Student
from apps.students.roll_order import by_roll

from . import admit_cards, clashes, drafting, journey, marks, moderation, overview, remarks, report_card, roll_call, seating
from .forms import ExamTypeModelForm
from .models import (
    AdmitCard,
    AdmitCardSetting,
    Exam,
    ExamAttendance,
    ExamGradeScale,
    ExamGradeScaleGroup,
    ExamMark,
    ExamMarkRegister,
    ExamResultModerationFlag,
    ExamResultPublish,
    ExamRoutine,
    ExamSchedule,
    ExamSetup,
    ExamType,
    OnlineExam,
    OnlineExamTake,
    ReportCardSetting,
    SeatPlan,
    SeatPlanSetting,
)
from .setup import plan, remove_setup, save_plan, set_parts
from .serializers import (
    AdmitCardSerializer,
    AdmitCardSettingSerializer,
    ExamAttendanceChildSerializer,
    ExamAttendanceReportSearchRequestSerializer,
    ExamAttendanceSearchRequestSerializer,
    ExamAttendanceStoreRequestSerializer,
    ExamGradeScaleGroupSerializer,
    ExamGradeScaleSerializer,
    ExamMeritSearchRequestSerializer,
    ExamMarkSerializer,
    ExamMarkRegisterSearchRequestSerializer,
    ExamMarkRegisterSerializer,
    ExamMarkRegisterStoreRequestSerializer,
    ExamRemarksRequestSerializer,
    ExamReportStudentSearchRequestSerializer,
    ExamResultModerationFlagSerializer,
    ExamResultPublishSearchRequestSerializer,
    ExamResultPublishSerializer,
    ExamResultPublishSignoffRequestSerializer,
    ExamResultPublishStoreRequestSerializer,
    ExamRoutineSerializer,
    ExamCommandCenterScheduleSerializer,
    ExamRoutineStoreRequestSerializer,
    ExamPlanGenerateRequestSerializer,
    ExamPlanSearchRequestSerializer,
    ExamScheduleSerializer,
    ExamSetupCloneRequestSerializer,
    ExamSetupSerializer,
    ExamSetupStoreRequestSerializer,
    ExamSerializer,
    ExamTypeSerializer,
    ExamTypeStoreRequestSerializer,
    ExamTypeUpdateRequestSerializer,
    OnlineExamSerializer,
    OnlineExamStoreRequestSerializer,
    OnlineExamTakeSerializer,
    OnlineExamUpdateRequestSerializer,
    ReportCardSettingSerializer,
    SeatPlanSerializer,
    SeatPlanSettingSerializer,
)


class ExamTenantMixin:
    permission_classes = [permissions.IsAuthenticated]

    def _resolve_permission_code(self):
        class_name = self.__class__.__name__.lower()
        if "onlineexam" in class_name:
            return "examination.online_exam.view"
        if "admitcard" in class_name:
            return "examination.admit_card.view"
        if "seatplan" in class_name:
            return "examination.seat_plan.view"
        if "resultpublish" in class_name:
            return "examination.result_publish.view"
        if "attendance" in class_name:
            return "examination.exam_attendance.view"
        if "marksregister" in class_name or "mark" in class_name:
            return "examination.marks_register.view"
        if "schedule" in class_name:
            return "examination.exam_schedule.view"
        if "setup" in class_name:
            return "examination.exam_setup.view"
        if "merit" in class_name:
            return "examination.merit_list.view"
        if "report" in class_name:
            return "examination.student_mark_sheet.view"
        if "examtype" in class_name:
            return "examination.exam_type.view"
        if "gradescale" in class_name:
            return "examination.exam_type.view"
        return "examination.exam_type.view"

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        user = request.user
        if user.is_superuser:
            return
        code = self._resolve_permission_code()
        if not user_may(request, code):
            raise PermissionDenied("You do not have permission to perform this action.")

    def school_filter(self, request):
        return {"school_id": request.user.school_id}

    def get_school(self, request):
        school = request.user.school or getattr(request, "school", None)
        if not school:
            raise PermissionDenied("School context is required.")
        return school

    def get_current_academic_year(self, school_id):
        return AcademicYear.objects.filter(school_id=school_id, is_current=True).order_by("-start_date").first()

    def parse_is_average(self, value):
        if value in (True, 1):
            return True
        if isinstance(value, str):
            return value.strip().lower() in {"yes", "true", "1", "on"}
        return False

    def get_teachers(self, request):
        User = get_user_model()
        queryset = User.objects.filter(is_active=True, access_status=True)
        school_id = request.user.school_id

        role_teacher_qs = queryset.filter(user_roles__role__name__icontains="teacher")
        if school_id:
            role_teacher_qs = role_teacher_qs.filter(Q(school_id=school_id) | Q(staff_profile__school_id=school_id))
        teacher_user_ids = set(role_teacher_qs.values_list("id", flat=True))

        staff_qs = Staff.objects.filter(status=Staff.STATUS_ACTIVE).filter(
            Q(role__name__icontains="teacher") | Q(designation__name__icontains="teacher")
        )
        if school_id:
            staff_qs = staff_qs.filter(school_id=school_id)

        def generate_username(staff):
            base = ""
            if staff.email:
                base = staff.email.split("@", 1)[0]
            if not base:
                joined = f"{(staff.first_name or '').strip()}.{(staff.last_name or '').strip()}".strip(".")
                base = joined or (staff.staff_no or "teacher")
            normalized = "".join(ch for ch in base.lower() if ch.isalnum() or ch in "._-").strip("._-") or "teacher"
            candidate = normalized
            serial = 1
            while User.objects.filter(username=candidate).exists():
                candidate = f"{normalized}{serial}"
                serial += 1
            return candidate

        for staff in staff_qs.only("id", "user_id", "email", "first_name", "last_name", "staff_no", "school_id", "updated_at"):
            if staff.user_id:
                teacher_user_ids.add(staff.user_id)
                continue

            if staff.email:
                matched_user = queryset.filter(email__iexact=staff.email).first()
                if matched_user:
                    if not hasattr(matched_user, "staff_profile"):
                        staff.user_id = matched_user.id
                        staff.save(update_fields=["user", "updated_at"])
                    teacher_user_ids.add(matched_user.id)
                    continue

            username = generate_username(staff)
            created_user = User.objects.create(
                username=username,
                first_name=(staff.first_name or "").strip(),
                last_name=(staff.last_name or "").strip(),
                email=(staff.email or "").strip(),
                school_id=staff.school_id,
                is_active=True,
                access_status=True,
            )
            created_user.set_unusable_password()
            created_user.save(update_fields=["password"])
            staff.user_id = created_user.id
            staff.save(update_fields=["user", "updated_at"])
            teacher_user_ids.add(created_user.id)

        if not teacher_user_ids:
            return queryset.none()

        return (
            queryset.filter(id__in=teacher_user_ids)
            .exclude(is_superuser=True)
            .exclude(is_school_admin=True)
            .order_by("first_name", "last_name", "username")
        )


class ExamTypeIndexAPIView(ExamTenantMixin, APIView):
    """Parity for legacy exam_type() listing."""

    def get(self, request):
        queryset = ExamType.objects.filter(**self.school_filter(request)).order_by("id")
        return Response(
            {
                "exams_types": [
                    {
                        "id": row.id,
                        "title": row.title,
                        "is_average": row.is_average,
                        "average_mark": str(row.average_mark),
                        "active_status": row.active_status,
                    }
                    for row in queryset
                ]
            }
        )


class ExamTypeEditAPIView(ExamTenantMixin, APIView):
    """Parity for legacy exam_type_edit()."""

    def get(self, request, exam_type_id):
        exam_type = ExamType.objects.filter(id=exam_type_id, **self.school_filter(request)).first()
        if not exam_type:
            return Response({"detail": "Exam type not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(
            {
                "id": exam_type.id,
                "title": exam_type.title,
                "is_average": exam_type.is_average,
                "average_mark": str(exam_type.average_mark),
                "active_status": exam_type.active_status,
            }
        )


class ExamTypeStoreAPIView(ExamTenantMixin, APIView):
    """Parity for legacy exam_type_store()."""

    def post(self, request):
        serializer = ExamTypeStoreRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        school = self.get_school(request)
        current_year = self.get_current_academic_year(school.id)
        title_form = ExamTypeModelForm(data={"title": serializer.validated_data["exam_type_title"]})
        if not title_form.is_valid():
            return Response({"exam_type_title": title_form.errors.get("title", ["Invalid exam name."])}, status=status.HTTP_400_BAD_REQUEST)

        title = title_form.cleaned_data["title"]
        is_average = self.parse_is_average(serializer.validated_data.get("is_average"))
        average_mark = serializer.validated_data.get("average_mark", Decimal("0.00"))

        duplicate = ExamType.objects.filter(
            school_id=school.id,
            academic_year=current_year,
            title__iexact=title,
        ).exists()
        if duplicate:
            return Response({"message": "Duplicate name found!"}, status=status.HTTP_400_BAD_REQUEST)

        if is_average and average_mark is None:
            return Response({"average_mark": ["This field is required when average exam is enabled."]}, status=status.HTTP_400_BAD_REQUEST)

        exam_type = ExamType.objects.create(
            school=school,
            academic_year=current_year,
            title=title,
            active_status=True,
            is_active=True,
            is_average=is_average,
            average_mark=average_mark or Decimal("0.00"),
        )
        return Response(
            {
                "message": "Operation successful",
                "exam_type": {
                    "id": exam_type.id,
                    "title": exam_type.title,
                    "is_average": exam_type.is_average,
                    "average_mark": str(exam_type.average_mark),
                },
            },
            status=status.HTTP_201_CREATED,
        )


class ExamTypeUpdateAPIView(ExamTenantMixin, APIView):
    """Parity for legacy exam_type_update()."""

    @transaction.atomic
    def post(self, request):
        serializer = ExamTypeUpdateRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        school = self.get_school(request)
        exam_type = ExamType.objects.filter(id=serializer.validated_data["id"], school_id=school.id).first()
        if not exam_type:
            return Response({"detail": "Exam type not found."}, status=status.HTTP_404_NOT_FOUND)

        title_form = ExamTypeModelForm(data={"title": serializer.validated_data["exam_type_title"]})
        if not title_form.is_valid():
            return Response({"exam_type_title": title_form.errors.get("title", ["Invalid exam name."])}, status=status.HTTP_400_BAD_REQUEST)

        title = title_form.cleaned_data["title"]
        is_average = self.parse_is_average(serializer.validated_data.get("is_average"))
        average_mark = serializer.validated_data.get("average_mark", Decimal("0.00"))

        duplicate = ExamType.objects.filter(
            school_id=school.id,
            academic_year=exam_type.academic_year,
            title__iexact=title,
        ).exclude(id=exam_type.id).exists()
        if duplicate:
            return Response({"message": "Duplicate name found!"}, status=status.HTTP_400_BAD_REQUEST)

        exam_type.title = title
        exam_type.is_average = is_average
        exam_type.average_mark = average_mark if is_average else Decimal("0.00")
        exam_type.save(update_fields=["title", "is_average", "average_mark", "updated_at"])

        return Response({"message": "Operation successful"}, status=status.HTTP_200_OK)


class ExamTypeDeleteAPIView(ExamTenantMixin, APIView):
    """Parity for legacy exam_type_delete()."""

    def get(self, request, exam_type_id):
        school = self.get_school(request)
        exam_type = ExamType.objects.filter(id=exam_type_id, school_id=school.id).first()
        if not exam_type:
            return Response({"detail": "Exam type not found."}, status=status.HTTP_404_NOT_FOUND)

        if Exam.objects.filter(exam_type_id=exam_type.id, school_id=school.id).exists():
            return Response(
                {"message": "This data already used in: exams. Please remove those data first"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        exam_type.delete()
        return Response({"message": "Operation successful"}, status=status.HTTP_200_OK)


class ExamSetupAnalyticsAPIView(ExamTenantMixin, APIView):
    """Returns class and section analytics to prevent setup for empty sections."""
    def get(self, request):
        from django.db.models import Count
        from apps.core.models import Section
        from apps.students.models import Student
        from apps.academics.models import ClassTeacherAssignment
        
        school = self.get_school(request)
        year = self.get_current_academic_year(school.id)
        # No academic year marked current: `academic_year=None` would match only
        # year-less rows and report every section as empty. Skip the year filter
        # instead, so counts match the Students module (active students per section).
        year_filter = {"academic_year": year} if year else {}

        sections = Section.objects.filter(school_class__school=school).select_related("school_class").order_by("school_class__numeric_order", "name")

        student_counts = Student.objects.filter(
            school=school,
            is_active=True,
            **year_filter,
        ).values("current_class_id", "current_section_id").annotate(count=Count("id"))
        student_map = {(sc["current_class_id"], sc["current_section_id"]): sc["count"] for sc in student_counts}

        teachers = ClassTeacherAssignment.objects.filter(
            school=school,
            active_status=True,
            **year_filter,
        ).values_list("school_class_id", "section_id")
        teacher_map = {(t[0], t[1]): True for t in teachers}
        
        analytics = []
        for sec in sections:
            count = student_map.get((sec.school_class_id, sec.id), 0)
            has_teacher = teacher_map.get((sec.school_class_id, sec.id), False)
            analytics.append({
                "class_id": sec.school_class_id,
                "class_name": sec.school_class.name,
                "section_id": sec.id,
                "section_name": sec.name,
                "student_count": count,
                "has_teacher": has_teacher
            })
            
        return Response(analytics)


class ExamSetupListAPIView(ExamTenantMixin, APIView):
    """Returns a list of grouped configured exams for the UI table."""
    def get(self, request):
        exam_types = ExamType.objects.filter(
            setup_items__isnull=False, **self.school_filter(request)
        ).distinct().order_by("-id")

        items = []
        for et in exam_types:
            setups = ExamSetup.objects.filter(exam_term_id=et.id).select_related("school_class", "section")
            class_section_map = {}
            for setup in setups:
                class_name = setup.school_class.name
                section_name = setup.section.name if setup.section else "All"
                if class_name not in class_section_map:
                    class_section_map[class_name] = set()
                class_section_map[class_name].add(section_name)
            
            formatted_classes = []
            # Order by numeric order (or just by insertion order if python 3.7+ which is fine, but we can re-query if needed. We'll stick to string dict)
            for class_name, sections in class_section_map.items():
                sections_sorted = sorted(list(sections))
                if sections_sorted:
                    formatted_classes.append(f"{class_name} ({', '.join(sections_sorted)})")
                else:
                    formatted_classes.append(class_name)
            
            items.append({
                "id": et.id,
                "exam_name": et.title,
                "classes": " | ".join(formatted_classes) or "No classes",
                "status": "Active" if et.active_status else "Draft",
                "class_ids": list(set(setup.school_class_id for setup in setups))
            })

        return Response({"items": items})

class ExamSetupDeleteAPIView(ExamTenantMixin, APIView):
    """Deletes all ExamSetup configuration for a specific ExamType."""
    def delete(self, request, exam_term_id):
        remove_setup(ExamSetup.objects.filter(exam_term_id=exam_term_id, **self.school_filter(request)))
        return Response({"detail": "Exam setup deleted successfully."}, status=status.HTTP_200_OK)

class ExamSetupIndexAPIView(ExamTenantMixin, APIView):
    """Parity for exam setup criteria screen data."""

    def get(self, request):
        classes = Class.objects.filter(**self.school_filter(request)).order_by("numeric_order", "name")
        sections = Section.objects.filter(school_class_id__in=classes.values_list("id", flat=True)).order_by("name")
        subjects = Subject.objects.filter(**self.school_filter(request)).order_by("name")
        exam_types = ExamType.objects.filter(**self.school_filter(request), active_status=True).order_by("id")

        return Response(
            {
                "classes": [{"id": c.id, "class_name": c.name} for c in classes],
                "sections": [{"id": s.id, "section_name": s.name, "class_id": s.school_class_id} for s in sections],
                "subjects": [{"id": s.id, "subject_name": s.name} for s in subjects],
                "exam_types": [{"id": e.id, "title": e.title} for e in exam_types],
            }
        )


class ExamSetupSearchAPIView(ExamTenantMixin, APIView):
    def get(self, request):
        class_id = request.query_params.get("class")
        section_id = request.query_params.get("section")
        subject_id = request.query_params.get("subject")
        exam_term_id = request.query_params.get("exam_term_id")

        if not all([class_id, section_id, subject_id, exam_term_id]):
            return Response(
                {"detail": "class, section, subject and exam_term_id are required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        queryset = ExamSetup.objects.filter(
            school_class_id=class_id,
            section_id=section_id,
            subject_id=subject_id,
            exam_term_id=exam_term_id,
            **self.school_filter(request),
        ).order_by("id")
        data = ExamSetupSerializer(queryset, many=True).data
        total = sum(Decimal(item["exam_mark"]) for item in data) if data else Decimal("0.00")
        return Response({"items": data, "totalMark": str(total.quantize(Decimal("0.01")))})


class ExamSetupStoreAPIView(ExamTenantMixin, APIView):
    """Parity for legacy examSetupStore()."""

    @transaction.atomic
    def post(self, request):
        payload = dict(request.data)
        if "class" in request.data and "class_id" not in request.data:
            payload["class_id"] = request.data.get("class")

        serializer = ExamSetupStoreRequestSerializer(data=payload)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        total_exam_mark = Decimal(data["total_exam_mark"])
        total_mark = Decimal(data["totalMark"])

        if total_exam_mark != total_mark:
            return Response({"message": "Operation Failed"}, status=status.HTTP_400_BAD_REQUEST)

        school = self.get_school(request)
        current_year = self.get_current_academic_year(school.id)

        if current_year is None:
            return Response(
                {"message": "No active academic year found for this school."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        class_id = data["class"]
        section_id = data["section"]
        subject_id = data["subject"]
        exam_term_id = data["exam_term_id"]

        set_parts(
            school, current_year, request.user, exam_term_id, class_id, section_id, subject_id,
            [(title, Decimal(data["exam_mark"][i])) for i, title in enumerate(data["exam_title"])],
        )
        return Response({"message": "Operation successful"}, status=status.HTTP_201_CREATED)


class ExamSetupPlanAPIView(ExamTenantMixin, APIView):
    """
    GET  /api/v1/exams/exam-setup/plan/?exam=<id>[&like=<id>|0]   the whole setup, and a suggestion for every class
    POST /api/v1/exams/exam-setup/plan/ {exam, token, classes}    make the exam exactly this, or change nothing
    """

    def _exam(self, request, asked):
        exam = ExamType.objects.filter(pk=asked, **self.school_filter(request)).select_related("academic_year").first() if str(asked or "").isdigit() else None
        if exam is None:
            raise ValidationError({"detail": "Choose an exam of your school."})
        school = self.get_school(request)
        return school, exam, exam.academic_year or self.get_current_academic_year(school.id)

    def get(self, request):
        school, exam, year = self._exam(request, request.query_params.get("exam"))
        like = request.query_params.get("like")
        return Response(plan(school, exam, year, like=int(like) if like and like.isdigit() else None))

    @transaction.atomic
    def post(self, request):
        school, exam, year = self._exam(request, request.data.get("exam"))
        if year is None:
            raise ValidationError({"detail": "No academic year is set as current. Please set it in Academics first."})
        save_plan(school, exam, year, request.user, request.data.get("classes"), request.data.get("token"))
        return Response(plan(school, exam, year))


class ExamSetupSubjectByClassAPIView(ExamTenantMixin, APIView):
    def get(self, request):
        class_id = request.query_params.get("class_id")
        if not class_id:
            return Response({"detail": "class_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        subjects = Subject.objects.filter(**self.school_filter(request)).order_by("name")
        return Response([{"id": s.id, "subject_name": s.name} for s in subjects])


class ExamSetupCloneAPIView(ExamTenantMixin, APIView):
    """Copies a prior exam term's ExamSetup rows into a new exam term for the same class/section."""

    @transaction.atomic
    def post(self, request):
        serializer = ExamSetupCloneRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        school = self.get_school(request)
        current_year = self.get_current_academic_year(school.id)

        source_qs = ExamSetup.objects.filter(
            school=school,
            exam_term_id=data["from_exam_term_id"],
            school_class_id=data["class_id"],
            section_id=data["section"],
        )
        if data.get("subject"):
            source_qs = source_qs.filter(subject_id=data["subject"])

        source_rows = list(source_qs)
        if not source_rows:
            return Response({"message": "No prior setup found to clone from."}, status=status.HTTP_400_BAD_REQUEST)

        for subject_id in {row.subject_id for row in source_rows}:
            set_parts(
                school, current_year, request.user, data["to_exam_term_id"], data["class_id"], data["section"], subject_id,
                [(row.exam_title, row.exam_mark) for row in source_rows if row.subject_id == subject_id],
            )

        return Response(
            {"message": "Operation successful", "cloned_count": len(source_rows)},
            status=status.HTTP_201_CREATED,
        )


class ExamScheduleIndexAPIView(ExamTenantMixin, APIView):
    """Parity criteria for exam schedule create/report pages."""

    def get(self, request):
        classes = Class.objects.filter(**self.school_filter(request)).order_by("numeric_order", "name")
        sections = Section.objects.filter(school_class_id__in=classes.values_list("id", flat=True)).order_by("name")
        rooms = ClassRoom.objects.filter(**self.school_filter(request), active_status=True).order_by("room_no")
        exam_types = ExamType.objects.filter(**self.school_filter(request), active_status=True).order_by("id")
        periods = request.user.school.class_periods.filter(period_type="exam").order_by("start_time", "period") if request.user.school_id else []
        teachers = self.get_teachers(request)

        return Response(
            {
                "classes": [{"id": c.id, "class_name": c.name} for c in classes],
                "sections": [{"id": s.id, "section_name": s.name, "class_id": s.school_class_id} for s in sections],
                "rooms": [{"id": r.id, "room_no": r.room_no} for r in rooms],
                "exam_types": [{"id": e.id, "title": e.title} for e in exam_types],
                "exam_periods": [{"id": p.id, "period": p.period} for p in periods],
                "teachers": [
                    {
                        "id": t.id,
                        "full_name": (f"{(t.first_name or '').strip()} {(t.last_name or '').strip()}").strip() or t.username,
                    }
                    for t in teachers
                ],
            }
        )


class ExamScheduleSearchAPIView(ExamTenantMixin, APIView):
    """Parity for exam schedule search by exam term/class/section."""

    def post(self, request):
        exam_type_id = request.data.get("exam_type") or request.data.get("exam_type_id")
        class_id = request.data.get("class") or request.data.get("class_id")
        section_id = request.data.get("section")

        try:
            exam_type_id = int(exam_type_id)
            class_id = int(class_id)
            section_id = int(section_id) if section_id not in (None, "") else None
        except (TypeError, ValueError):
            return Response({"detail": "Invalid class/section/exam type ids."}, status=status.HTTP_400_BAD_REQUEST)

        if section_id == 0:
            section_id = None

        if not exam_type_id or not class_id:
            return Response({"detail": "exam_type and class are required."}, status=status.HTTP_400_BAD_REQUEST)

        setup_subjects = ExamSetup.objects.filter(
            exam_term_id=exam_type_id,
            school_class_id=class_id,
            **self.school_filter(request),
        )
        if section_id:
            setup_subjects = setup_subjects.filter(section_id=section_id)

        subject_ids = setup_subjects.values_list("subject_id", flat=True).distinct()
        subjects = Subject.objects.filter(id__in=subject_ids).order_by("name")

        routines = ExamRoutine.objects.filter(
            exam_term_id=exam_type_id,
            school_class_id=class_id,
            **self.school_filter(request),
        ).select_related("subject", "school_class", "section", "teacher", "exam_term", "exam_period")
        if section_id:
            routines = routines.filter(section_id=section_id)

        exam_type = ExamType.objects.filter(id=exam_type_id, **self.school_filter(request)).first()
        class_obj = Class.objects.filter(id=class_id, **self.school_filter(request)).first()
        section_obj = Section.objects.filter(id=section_id).first() if section_id else None

        return Response(
            {
                "examName": exam_type.title if exam_type else "",
                "search_info": {
                    "class_name": class_obj.name if class_obj else "",
                    "section_name": section_obj.name if section_obj else "All Sections",
                },
                "subjects": [{"id": s.id, "subject_name": s.name} for s in subjects],
                "exam_schedule": ExamRoutineSerializer(routines, many=True).data,
            }
        )


class ExamScheduleStoreAPIView(ExamTenantMixin, APIView):
    """Parity for addExamRoutineStore() with strict duplicate prevention."""

    @transaction.atomic
    def post(self, request):
        serializer = ExamRoutineStoreRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        school = self.get_school(request)
        current_year = self.get_current_academic_year(school.id)
        class_id = data["class_id"]
        section_id = data.get("section_id")
        exam_type_id = data["exam_type_id"]

        if not Class.objects.filter(pk=class_id, school=school).exists():
            return Response({"class_id": ["Choose a class of your school."]}, status=status.HTTP_400_BAD_REQUEST)

        base_qs = ExamRoutine.objects.filter(
            school=school,
            school_class_id=class_id,
            exam_term_id=exam_type_id,
        )
        if section_id:
            base_qs = base_qs.filter(section_id=section_id)
        base_qs.delete()

        rows = []
        for row in data["routine"]:
            subject_id = row["subject"]
            row_section_id = row.get("section")

            if row_section_id:
                section = Section.objects.filter(id=row_section_id, school_class_id=class_id).first()
                if not section:
                    return refuse({"section": ["Selected section does not belong to selected class."]})

            subject = Subject.objects.filter(id=subject_id, **self.school_filter(request)).first()
            if not subject:
                return refuse({"subject": ["Selected subject does not belong to your school."]})

            teacher_id = row.get("teacher_id")
            teacher = None
            if teacher_id:
                teacher = self.get_teachers(request).filter(id=teacher_id).first()

            rows.append(
                ExamRoutine(
                    school=school,
                    academic_year=current_year,
                    exam_term_id=exam_type_id,
                    school_class_id=class_id,
                    section_id=row_section_id,
                    subject_id=subject_id,
                    teacher=teacher,
                    exam_period_id=row.get("exam_period_id"),
                    exam_date=row["date"],
                    start_time=row["start_time"],
                    end_time=row["end_time"],
                    room=(row.get("room") or "").strip(),
                )
            )

        ExamRoutine.objects.bulk_create(rows)
        return Response({"message": "Exam routine has been assigned successfully"}, status=status.HTTP_201_CREATED)


class ExamCommandCenterAPIView(ExamTenantMixin, APIView):
    """Resource timeline API for exam master command center."""

    def _normalize_payload(self, request_data):
        payload = request_data.copy()
        if "exam_type_id" in payload and "exam_term" not in payload:
            payload["exam_term"] = payload.get("exam_type_id")
        if "class_id" in payload and "school_class" not in payload:
            payload["school_class"] = payload.get("class_id")
        if "section_id" in payload and "section" not in payload:
            payload["section"] = payload.get("section_id")
        if "subject_id" in payload and "subject" not in payload:
            payload["subject"] = payload.get("subject_id")
        if "teacher_id" in payload and "teacher" not in payload:
            payload["teacher"] = payload.get("teacher_id")
        if "period" in payload and "exam_period" not in payload:
            payload["exam_period"] = payload.get("period")
        payload.setdefault("room", "")
        return payload

    def get(self, request):
        exam_type_id = request.query_params.get("exam_type_id")
        selected_date = request.query_params.get("date")
        class_id = request.query_params.get("class_id")
        section_id = request.query_params.get("section_id")
        room_id = request.query_params.get("room_id")

        if not selected_date:
            return Response({"detail": "date is required."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            parsed_date = dt_date.fromisoformat(selected_date)
        except ValueError:
            return Response({"detail": "Invalid date format."}, status=status.HTTP_400_BAD_REQUEST)

        schedules = ExamRoutine.objects.filter(**self.school_filter(request), exam_date=parsed_date).select_related(
            "exam_term",
            "school_class",
            "section",
            "subject",
            "teacher",
            "exam_period",
        )

        if exam_type_id not in (None, ""):
            schedules = schedules.filter(exam_term_id=exam_type_id)
        if class_id not in (None, ""):
            schedules = schedules.filter(school_class_id=class_id)
        if section_id not in (None, "", "0"):
            schedules = schedules.filter(section_id=section_id)

        room_map_qs = ClassRoom.objects.filter(**self.school_filter(request)).only("id", "room_no")
        room_map = {row.room_no.upper(): row.id for row in room_map_qs}

        if room_id not in (None, "", "0"):
            room_obj = ClassRoom.objects.filter(id=room_id, **self.school_filter(request)).first()
            if room_obj:
                schedules = schedules.filter(room__iexact=room_obj.room_no)
            else:
                schedules = schedules.none()

        data = [
            {
                "id": row.id,
                "exam_type": row.exam_term_id,
                "exam_type_name": row.exam_term.title,
                "class_name": row.school_class.name,
                "class_id": row.school_class_id,
                "section": row.section.name if row.section else "All",
                "section_id": row.section_id,
                "subject": row.subject.name,
                "subject_id": row.subject_id,
                "teacher": (
                    (f"{(row.teacher.first_name or '').strip()} {(row.teacher.last_name or '').strip()}").strip() if row.teacher else ""
                )
                or (row.teacher.username if row.teacher else ""),
                "teacher_id": row.teacher_id,
                "room": row.room,
                "room_id": room_map.get((row.room or "").upper()),
                "date": row.exam_date.isoformat(),
                "period": row.exam_period_id,
                "period_name": row.exam_period.period if row.exam_period else "",
                "start_time": row.start_time.strftime("%H:%M:%S"),
                "end_time": row.end_time.strftime("%H:%M:%S"),
            }
            for row in schedules.order_by("start_time", "room", "id")
        ]
        return Response(data)

    @transaction.atomic
    def post(self, request):
        school = self.get_school(request)
        payload = self._normalize_payload(request.data)
        serializer = ExamCommandCenterScheduleSerializer(
            data=payload,
            context={"request": request, "school": school},
        )
        serializer.is_valid(raise_exception=True)
        current_year = self.get_current_academic_year(school.id)
        obj = serializer.save(school=school, academic_year=current_year)
        return Response(ExamCommandCenterScheduleSerializer(obj).data, status=status.HTTP_201_CREATED)


class ExamCommandCenterDetailAPIView(ExamTenantMixin, APIView):
    @transaction.atomic
    def put(self, request, schedule_id):
        school = self.get_school(request)
        instance = ExamRoutine.objects.filter(id=schedule_id, **self.school_filter(request)).first()
        if not instance:
            return Response({"detail": "Schedule not found."}, status=status.HTTP_404_NOT_FOUND)

        payload = request.data.copy()
        if "exam_type_id" in payload and "exam_term" not in payload:
            payload["exam_term"] = payload.get("exam_type_id")
        if "class_id" in payload and "school_class" not in payload:
            payload["school_class"] = payload.get("class_id")
        if "section_id" in payload and "section" not in payload:
            payload["section"] = payload.get("section_id")
        if "subject_id" in payload and "subject" not in payload:
            payload["subject"] = payload.get("subject_id")
        if "teacher_id" in payload and "teacher" not in payload:
            payload["teacher"] = payload.get("teacher_id")
        if "period" in payload and "exam_period" not in payload:
            payload["exam_period"] = payload.get("period")

        serializer = ExamCommandCenterScheduleSerializer(
            instance,
            data=payload,
            partial=False,
            context={"request": request, "school": school},
        )
        serializer.is_valid(raise_exception=True)
        before = (instance.exam_date, instance.start_time, instance.end_time, instance.room, instance.teacher_id)
        obj = serializer.save()
        from apps.communication import events
        events.exam_slot_changed(obj, before, by=request.user)
        return Response(ExamCommandCenterScheduleSerializer(obj).data)

    @transaction.atomic
    def delete(self, request, schedule_id):
        instance = ExamRoutine.objects.filter(id=schedule_id, **self.school_filter(request)).first()
        if not instance:
            return Response(status=status.HTTP_204_NO_CONTENT)
        instance.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class ExamScheduleDraftAPIView(ExamTenantMixin, APIView):
    """
    GET  ?exam=<id>                        what a draft starts from: classes, subjects, the usual hours
    POST {exam, first, rest, groups, …}    a draft, nothing is stored; with {save: true, token} the draft that was shown is stored
    """

    def _exam(self, request, asked):
        exam = ExamType.objects.filter(pk=asked, **self.school_filter(request)).select_related("academic_year").first() if str(asked or "").isdigit() else None
        if exam is None:
            raise ValidationError({"detail": "Choose an exam of your school."})
        school = self.get_school(request)
        return school, exam, exam.academic_year or self.get_current_academic_year(school.id)

    def get(self, request):
        school, exam, _ = self._exam(request, request.query_params.get("exam"))
        setups = ExamSetup.objects.filter(school=school, exam_term=exam).order_by()
        usual = ExamRoutine.objects.filter(school=school).order_by().values("start_time", "end_time").annotate(n=Count("id")).order_by("-n", "start_time").first()
        return Response({
            "exam": exam.pk,
            "classes": [{"id": pk, "name": name} for pk, name, _ in setups.values_list("school_class_id", "school_class__name", "school_class__numeric_order").distinct().order_by("school_class__numeric_order", "school_class__name")],
            "subjects": [{"id": row["subject_id"], "name": row["subject__name"]} for row in setups.values("subject_id", "subject__name").annotate(n=Count("section", distinct=True)).order_by("-n", "subject__name")],
            "start": f"{usual['start_time']:%H:%M}" if usual else "09:00", "end": f"{usual['end_time']:%H:%M}" if usual else "12:00",
            "planned": ExamRoutine.objects.filter(school=school, exam_term=exam).count(),
        })

    @transaction.atomic
    def post(self, request):
        if not request.user.has_permission_code("examination.exam_schedule.edit"):
            raise PermissionDenied("You do not have permission to change the exam timetable.")
        school, exam, year = self._exam(request, request.data.get("exam"))
        wishes, teachers = drafting.read_wishes(school, exam, request.data), list(self.get_teachers(request))
        if request.data.get("save") is True:
            return Response(drafting.save(school, exam, year, teachers, wishes, request.data.get("token"), by=request.user))
        return Response(drafting.draft(school, exam, year, teachers, wishes))


class ExamScheduleSeatingAPIView(ExamTenantMixin, APIView):
    """GET ?exam=<id>&date=YYYY-MM-DD: every room of that day with its seats."""

    def get(self, request):
        exam = request.query_params.get("exam") or ""
        try:
            date = dt_date.fromisoformat(request.query_params.get("date") or "")
        except ValueError:
            raise ValidationError({"detail": "Choose an exam day."}) from None
        return Response(seating.day(self.get_school(request).id, int(exam) if exam.isdigit() else 0, date))


class ExamScheduleClashesAPIView(ExamTenantMixin, APIView):
    """
    GET  ?exam=<id>              clashes from today on, each with a suggestion that was checked
    POST {id, agreed} | {all: true, exam?}   carry out one suggestion, or all of them
    """

    def get(self, request):
        asked = request.query_params.get("exam") or ""
        school, exam = self.get_school(request), int(asked) if asked.isdigit() else None
        days = ExamRoutine.objects.filter(school=school, exam_term_id=exam).order_by("exam_date").values("exam_date").annotate(exams=Count("id")) if exam else ()
        return Response({
            "exam": exam,
            "clashes": clashes.find(school.id, exam_term_id=exam, teachers=self.get_teachers(request)),
            "days": [{"date": day["exam_date"].isoformat(), "exams": day["exams"]} for day in days],
        })

    def post(self, request):
        if not request.user.has_permission_code("examination.exam_schedule.edit"):
            raise PermissionDenied("You do not have permission to change the exam timetable.")
        one, everything, exam = request.data.get("id"), request.data.get("all") is True, str(request.data.get("exam") or "")
        if not one and not everything:
            raise ValidationError({"detail": "Choose a suggestion."})
        done = clashes.settle(
            self.get_school(request), by=request.user, teachers=self.get_teachers(request), clash_id=None if everything else str(one),
            agreed=str(request.data.get("agreed") or ""), exam_term_id=int(exam) if exam.isdigit() else None)
        return Response({"done": done})


class ExamCommandCenterSummaryAPIView(ExamTenantMixin, APIView):
    """GET ?exam=<id>: the steps of one exam. Without an exam: the one running today, else the next, else the last."""

    def get(self, request):
        school = self.get_school(request)
        exams, chosen = journey.exams_of(school.id)
        asked = request.query_params.get("exam")
        if asked and asked.isdigit():
            chosen = ExamType.objects.filter(school=school, pk=asked).first() or chosen
        steps, attention, board, days = journey.journey(school.id, chosen) if chosen else ([], [], [], [])
        return Response({
            "exam": {"id": chosen.pk, "title": chosen.title} if chosen else None, "exams": exams,
            "steps": steps, "next": journey.next_step(steps), "needs_attention": attention[:6], "board": board, "days": days,
        })


class ExamRoomListAPIView(ExamTenantMixin, APIView):
    def get(self, request):
        rooms = ClassRoom.objects.filter(**self.school_filter(request), active_status=True).order_by("room_no")
        return Response(
            [
                {
                    "id": row.id,
                    "name": row.room_no,
                    "description": "Main Hall" if "HALL" in row.room_no.upper() else "Exam Room",
                }
                for row in rooms
            ]
        )


class ExamHolidayListAPIView(ExamTenantMixin, APIView):
    def get(self, request):
        month = request.query_params.get("month")
        year = request.query_params.get("year")

        holidays = holidays_for(request.user.school_id)

        if month and year:
            try:
                month_int = int(month)
                year_int = int(year)
                first_day = dt_date(year_int, month_int, 1)
                last_day = dt_date(year_int, month_int, monthrange(year_int, month_int)[1])
                holidays = holidays.filter(date__lte=last_day).filter(
                    Q(end_date__isnull=True, date__gte=first_day) | Q(end_date__gte=first_day)
                )
            except (TypeError, ValueError):
                return Response({"detail": "Invalid month/year."}, status=status.HTTP_400_BAD_REQUEST)

        return Response(
            [
                {
                    "id": row.id,
                    "title": row.name,
                    "start_date": row.date.isoformat(),
                    "end_date": row.end_date.isoformat() if row.end_date else row.date.isoformat(),
                    "is_active": row.active_status,
                    "description": row.description,
                }
                for row in holidays.order_by("date", "id")
            ]
        )


class ExamScheduleReportSearchAPIView(ExamTenantMixin, APIView):
    """Parity for exam schedule report search by exam/class/section."""

    def post(self, request):
        exam_type_id = request.data.get("exam_type") or request.data.get("exam")
        class_id = request.data.get("class")
        section_id = request.data.get("section")

        if not exam_type_id or not class_id:
            return Response({"detail": "exam_type and class are required."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            exam_type_id = int(exam_type_id)
            class_id = int(class_id)
            section_id = int(section_id) if section_id not in (None, "") else None
        except (TypeError, ValueError):
            return Response({"detail": "Invalid class/section/exam type ids."}, status=status.HTTP_400_BAD_REQUEST)

        if section_id == 0:
            section_id = None

        routines = ExamRoutine.objects.filter(
            exam_term_id=exam_type_id,
            school_class_id=class_id,
            **self.school_filter(request),
        ).select_related("subject", "school_class", "section", "teacher", "exam_term", "exam_period")
        if section_id:
            routines = routines.filter(section_id=section_id)

        exam_type = ExamType.objects.filter(id=exam_type_id, **self.school_filter(request)).first()
        class_obj = Class.objects.filter(id=class_id, **self.school_filter(request)).first()
        section_obj = Section.objects.filter(id=section_id).first() if section_id else None

        return Response(
            {
                "examName": exam_type.title if exam_type else "",
                "class_name": class_obj.name if class_obj else "",
                "section_name": section_obj.name if section_obj else "All Sections",
                "exam_schedules": ExamRoutineSerializer(routines.order_by("exam_date", "start_time"), many=True).data,
            }
        )


class ExamSchedulePrintAPIView(ExamTenantMixin, APIView):
    """Parity print payload endpoint for exam schedule output."""

    def get(self, request):
        exam_type_id = request.query_params.get("exam_id") or request.query_params.get("exam_type")
        class_id = request.query_params.get("class_id") or request.query_params.get("class")
        section_id = request.query_params.get("section_id") or request.query_params.get("section")

        if not exam_type_id or not class_id:
            return Response({"detail": "exam_id and class_id are required."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            exam_type_id = int(exam_type_id)
            class_id = int(class_id)
            section_id = int(section_id) if section_id not in (None, "") else None
        except (TypeError, ValueError):
            return Response({"detail": "Invalid class/section/exam ids."}, status=status.HTTP_400_BAD_REQUEST)

        if section_id == 0:
            section_id = None

        routines = ExamRoutine.objects.filter(
            exam_term_id=exam_type_id,
            school_class_id=class_id,
            **self.school_filter(request),
        ).select_related("subject", "school_class", "section", "teacher", "exam_term", "exam_period")
        if section_id:
            routines = routines.filter(section_id=section_id)

        return Response(
            {
                "exam_schedules": ExamRoutineSerializer(routines.order_by("exam_date", "start_time"), many=True).data,
                "print": True,
            }
        )


class ExamAttendanceIndexAPIView(ExamTenantMixin, APIView):
    """Parity criteria for exam attendance create/report screens."""

    def get(self, request):
        exams = ExamType.objects.filter(**self.school_filter(request), active_status=True).order_by("id")
        classes = Class.objects.filter(**self.school_filter(request)).order_by("numeric_order", "name")
        sections = Section.objects.filter(school_class_id__in=classes.values_list("id", flat=True)).order_by("name")
        subjects = Subject.objects.filter(**self.school_filter(request)).order_by("name")

        return Response(
            {
                "exams": [{"id": row.id, "title": row.title} for row in exams],
                "classes": [{"id": row.id, "class_name": row.name} for row in classes],
                "sections": [{"id": row.id, "section_name": row.name, "class_id": row.school_class_id} for row in sections],
                "subjects": [{"id": row.id, "subject_name": row.name} for row in subjects],
            }
        )


class ExamAttendanceCreateSearchAPIView(ExamTenantMixin, APIView):
    """The roll call of one exam. A child nobody has called yet has an empty mark, never "present"."""

    def post(self, request):
        serializer = ExamAttendanceSearchRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        school = self.get_school(request)
        exam_term_id, subject_id, class_id = data["exam"], data["subject"], data["class"]
        section_id, exam_date = data.get("section") or None, data.get("exam_date")

        slots = roll_call.slots_of(school.id, exam_term_id, class_id, subject_id, section_id)
        if not slots.exists():
            return Response({"message": "You have to create exam schedule first"}, status=status.HTTP_400_BAD_REQUEST)
        if exam_date:
            if not slots.filter(exam_date=exam_date).exists():
                return Response({"message": "No exam scheduled for selected date."}, status=status.HTTP_400_BAD_REQUEST)
            if exam_date > timezone.localdate():
                return Response({"message": "Cannot record attendance for a future exam date."}, status=status.HTTP_400_BAD_REQUEST)

        rows = roll_call.sheet(school.id, exam_term_id, class_id, subject_id, section_id)
        if not rows:
            return Response({"message": "No students found in selected class/section."}, status=status.HTTP_400_BAD_REQUEST)
        about = {
            "class_name": Class.objects.filter(id=class_id, school=school).values_list("name", flat=True).first() or "",
            "section_name": (Section.objects.filter(id=section_id, school_class__school=school).values_list("name", flat=True).first() or "") if section_id else "All Sections",
            "subject_name": Subject.objects.filter(id=subject_id, school=school).values_list("name", flat=True).first() or "",
        }
        return Response({
            "students": [{
                "student_record_id": one.pk, "student": one.pk, "class": class_id, "section": one.current_section_id,
                "admission_no": one.admission_no, "first_name": one.first_name, "last_name": one.last_name, "roll_no": one.roll_no,
                "attendance_type": kind,
            } for one, kind in rows],
            "search_info": about, "exam_id": exam_term_id, "subject_id": subject_id, "class_id": class_id, "section_id": section_id,
            "exam_date": str(exam_date) if exam_date else "",
        })


class ExamAttendanceStoreAPIView(ExamTenantMixin, APIView):
    """Saves the roll call; see roll_call.save for what is refused."""

    def post(self, request):
        serializer = ExamAttendanceStoreRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data, school = serializer.validated_data, self.get_school(request)
        called = {int(row["student"]): row.get("attendance_type") for row in data["attendance"].values() if str(row.get("student") or "").isdigit()}
        saved = roll_call.save(
            school=school, academic_year=self.get_current_academic_year(school.id), exam_term_id=data["exam_id"], class_id=data["class_id"],
            subject_id=data["subject_id"], section_id=data.get("section_id") or None, called=called)
        return Response({"message": "Operation successful", "saved": saved})


class ExamAttendanceReportSearchAPIView(ExamTenantMixin, APIView):
    """Parity for exam attendance report search flow."""

    def post(self, request):
        serializer = ExamAttendanceReportSearchRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        exam_term_id = data["exam"]
        subject_id = data["subject"]
        class_id = data["class"]
        section_id = data.get("section")
        if section_id in (0, "0"):
            section_id = None

        attendance_qs = ExamAttendance.objects.filter(
            exam_term_id=exam_term_id,
            school_class_id=class_id,
            subject_id=subject_id,
            **self.school_filter(request),
        )
        if section_id:
            attendance_qs = attendance_qs.filter(section_id=section_id)
        attendance = attendance_qs.first()

        if not attendance:
            return Response({"message": "No Record Found", "exam_attendance_childs": []}, status=status.HTTP_200_OK)

        return Response(
            {
                "exam_attendance_childs": ExamAttendanceChildSerializer(attendance.children.all(), many=True).data,
            }
        )


class ExamMarksRegisterIndexAPIView(ExamTenantMixin, APIView):
    """Parity criteria payload for marks register and add marks pages."""

    def get(self, request):
        exams = ExamType.objects.filter(**self.school_filter(request), active_status=True).order_by("id")
        classes = Class.objects.filter(**self.school_filter(request)).order_by("numeric_order", "name")
        sections = Section.objects.filter(school_class_id__in=classes.values_list("id", flat=True)).order_by("name")
        subjects = Subject.objects.filter(**self.school_filter(request)).order_by("name")

        return Response(
            {
                "exams": [{"id": row.id, "title": row.title} for row in exams],
                "classes": [{"id": row.id, "class_name": row.name} for row in classes],
                "sections": [{"id": row.id, "section_name": row.name, "class_id": row.school_class_id} for row in sections],
                "subjects": [{"id": row.id, "subject_name": row.name} for row in subjects],
            }
        )


class ExamMarksRegisterCreateSearchAPIView(ExamTenantMixin, APIView):
    """Parity for marks register create search flow."""

    def post(self, request):
        serializer = ExamMarkRegisterSearchRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        exam_term_id = data["exam"]
        subject_id = data["subject"]
        class_id = data["class"]
        section_id = data.get("section")
        if section_id in (0, "0"):
            section_id = None

        attendance_qs = ExamAttendance.objects.filter(
            exam_term_id=exam_term_id,
            school_class_id=class_id,
            subject_id=subject_id,
            **self.school_filter(request),
        )
        if section_id:
            attendance_qs = attendance_qs.filter(section_id=section_id)
        if not attendance_qs.exists():
            return Response(
                {"message": "Exam attendance has not been taken yet for this subject. Attendance must be recorded before entering marks."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        setup_rows, sheet_rows = marks.sheet(request.user.school_id, exam_term_id, class_id, subject_id, section_id)
        if not setup_rows:
            return Response({"message": "This exam has no marks set up for this class and subject yet. Set it up in Exam Setup first."}, status=status.HTTP_400_BAD_REQUEST)

        students_qs = marks.in_roll_order(marks.students_in(request.user.school_id, class_id, section_id))
        if not sheet_rows:
            return Response({"message": "There are no students in this class and section."}, status=status.HTTP_400_BAD_REQUEST)

        class_obj = Class.objects.filter(id=class_id, **self.school_filter(request)).first()
        section_obj = Section.objects.filter(id=section_id, school_class__school_id=request.user.school_id).first() if section_id else None
        exam_obj = ExamType.objects.filter(id=exam_term_id, **self.school_filter(request)).first()

        student_rows = []
        for student in students_qs:
            row = sheet_rows[student.id]
            register = row["register"]
            student_rows.append(
                {
                    "student_record_id": student.id,
                    "student": student.id,
                    "class": class_id,
                    "section": student.current_section_id,
                    "admission_no": student.admission_no,
                    "first_name": student.first_name,
                    "last_name": student.last_name,
                    "roll_no": student.roll_no,
                    "marks": row["marks"],
                    "teacher_remarks": register.teacher_remarks if register else "",
                    "is_absent": row["is_absent"],
                    "total_marks": str(register.total_marks) if register else "0.00",
                    "total_gpa_point": str(register.total_gpa_point) if register else "0.00",
                    "total_gpa_grade": register.total_gpa_grade if register else "",
                }
            )

        return Response(
            {
                "students": student_rows,
                "is_locked": any(row["is_locked"] for row in sheet_rows.values()),
                "marks_entry_form": [
                    {"id": row.id, "exam_title": row.exam_title, "exam_mark": str(row.exam_mark)} for row in setup_rows
                ],
                "search_info": {
                    "exam_name": exam_obj.title if exam_obj else "",
                    "class_name": class_obj.name if class_obj else "",
                    "section_name": section_obj.name if section_obj else "All Sections",
                },
                "exam_id": exam_term_id,
                "subject_id": subject_id,
                "class_id": class_id,
                "section_id": section_id,
            }
        )


class ExamMarksRegisterStoreAPIView(ExamTenantMixin, APIView):
    """The office saves the marks sheet of a class. It may also correct a sheet a teacher has handed in."""

    def post(self, request):
        serializer = ExamMarkRegisterStoreRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        school = self.get_school(request)
        done = marks.save_marks(
            school=school, academic_year=self.get_current_academic_year(school.id), exam_term_id=data["exam_id"],
            class_id=data["class_id"], section_id=data.get("section_id") or None, subject_id=data["subject_id"], by=request.user, change_locked=True,
            rows=[
                {"student": row.get("student"), "marks": row.get("marks"), "remarks": row.get("teacher_remarks"),
                 "absent": str(record_id) in {str(one) for one in row.get("absent_students") or []}}
                for record_id, row in data["markStore"].items()
            ],
        )
        return Response({"message": "Operation successful", **done})


class ExamMarksRemarksAPIView(ExamTenantMixin, APIView):
    """Ready remarks for the marks sheet on the screen. Nothing is saved."""

    def post(self, request):
        serializer = ExamRemarksRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        return Response({"remarks": remarks.suggest(
            self.get_school(request).id, data["exam"], data["class"], data["subject"], data.get("section") or None, data["students"])})


class ExamMarksRegisterUnlockAPIView(ExamTenantMixin, APIView):
    """Give a handed-in marks sheet back to its teacher for correction."""

    def post(self, request):
        serializer = ExamMarkRegisterSearchRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        return Response({"unlocked": marks.unlock(
            school=self.get_school(request), exam_term_id=data["exam"], class_id=data["class"], section_id=data.get("section") or None, subject_id=data["subject"])})


class ExamMarksRegisterReportSearchAPIView(ExamTenantMixin, APIView):
    """Parity for marks register report search flow."""

    def post(self, request):
        serializer = ExamMarkRegisterSearchRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        exam_term_id = data["exam"]
        subject_id = data["subject"]
        class_id = data["class"]
        section_id = data.get("section")
        if section_id in (0, "0"):
            section_id = None

        registers = ExamMarkRegister.objects.filter(
            exam_term_id=exam_term_id,
            school_class_id=class_id,
            subject_id=subject_id,
            **self.school_filter(request),
        ).select_related("student", "school_class", "section", "exam_term", "subject").prefetch_related("parts__exam_setup")
        if section_id:
            registers = registers.filter(section_id=section_id)

        setup_qs = ExamSetup.objects.filter(
            exam_term_id=exam_term_id,
            school_class_id=class_id,
            subject_id=subject_id,
            **self.school_filter(request),
        ).order_by("id")
        if section_id:
            setup_qs = setup_qs.filter(section_id=section_id)

        class_obj = Class.objects.filter(id=class_id, **self.school_filter(request)).first()
        section_obj = Section.objects.filter(id=section_id).first() if section_id else None
        exam_obj = ExamType.objects.filter(id=exam_term_id, **self.school_filter(request)).first()

        return Response(
            {
                "marks_registers": ExamMarkRegisterSerializer(registers.order_by(*by_roll("student__"), "student_id"), many=True).data,
                "marks_entry_form": [
                    {"id": row.id, "exam_title": row.exam_title, "exam_mark": str(row.exam_mark)} for row in setup_qs
                ],
                "search_info": {
                    "exam_name": exam_obj.title if exam_obj else "",
                    "class_name": class_obj.name if class_obj else "",
                    "section_name": section_obj.name if section_obj else "All Sections",
                },
            }
        )


class ExamMarksProgressSummaryAPIView(ExamTenantMixin, APIView):
    """How many marks are in, per subject and class, with the teacher who has to enter them."""

    def get(self, request):
        ids = {name: request.query_params.get(name) or None for name in ("exam", "class_id", "section")}
        if not ids["exam"] or not all(value is None or value.isdigit() for value in ids.values()):
            return Response({"detail": "exam is required."}, status=status.HTTP_400_BAD_REQUEST)
        book = overview.ExamBook(self.get_school(request).id, int(ids["exam"]), class_id=ids["class_id"], section_id=ids["section"])
        return Response(overview.progress(book))


class ExamMarksOverviewAPIView(ExamTenantMixin, APIView):
    """
    GET  ?exam=<id>                          every class: roll call, marks, checks and how far its result is
    GET  ?exam=<id>&class_id=<id>&section=<id>   the same for one class, with every student's marks
    POST {exam, class_id?, section?, subject?}   remind the teachers whose marks are missing
    """

    def _resolve_permission_code(self):
        if self.request.method == "POST":
            return ("examination.marks_register.view", "examination.result_publish.view")
        return ("examination.marks_register.view", "examination.result_publish.view", "examination.exam_attendance.view")

    def _book(self, request, asked):
        school, ids = self.get_school(request), {}
        for name in ("exam", "class_id", "section", "subject"):
            value = asked.get(name)
            if value in (None, ""):
                ids[name] = None
            elif str(value).isdigit():
                ids[name] = int(value)
            else:
                raise ValidationError({"detail": "Choose an exam and a class from the lists."})
        term = ExamType.objects.filter(school=school, pk=ids["exam"]).first()
        if term is None:
            raise ValidationError({"detail": "Choose an exam of your school."})
        return school, overview.ExamBook(school.id, term.pk, class_id=ids["class_id"], section_id=ids["section"]), ids

    def get(self, request):
        _, book, ids = self._book(request, request.query_params)
        if ids["class_id"] and ids["section"]:
            where = (ids["class_id"], ids["section"])
            if where not in book.students:
                raise ValidationError({"detail": "This class has no students or no exam to show."})
            return Response({"section": book.summary(where), **book.sheet(where)})
        return Response({"sections": [book.summary(where) for where in book.places]})

    def post(self, request):
        school, book, ids = self._book(request, request.data)
        return Response(overview.remind(school, book, by=request.user, subject_id=ids["subject"]))


class ExamResultPublishIndexAPIView(ExamTenantMixin, APIView):
    """Parity criteria payload for result publish screen."""

    def get(self, request):
        exams = ExamType.objects.filter(**self.school_filter(request), active_status=True).order_by("id")
        classes = Class.objects.filter(**self.school_filter(request)).order_by("numeric_order", "name")
        sections = Section.objects.filter(school_class_id__in=classes.values_list("id", flat=True)).order_by("name")

        return Response(
            {
                "exams": [{"id": row.id, "title": row.title} for row in exams],
                "classes": [{"id": row.id, "class_name": row.name} for row in classes],
                "sections": [{"id": row.id, "section_name": row.name, "class_id": row.school_class_id} for row in sections],
            }
        )


class ExamResultPublishSearchAPIView(ExamTenantMixin, APIView):
    """Parity for result publishing criteria search."""

    def post(self, request):
        serializer = ExamResultPublishSearchRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        exam_term_id = data["exam"]
        class_id = data["class"]
        section_id = data.get("section")
        if section_id in (0, "0"):
            section_id = None

        marks_qs = ExamMarkRegister.objects.filter(
            exam_term_id=exam_term_id,
            school_class_id=class_id,
            **self.school_filter(request),
        )
        if section_id:
            marks_qs = marks_qs.filter(section_id=section_id)

        publish_qs = ExamResultPublish.objects.filter(
            exam_term_id=exam_term_id,
            school_class_id=class_id,
            **self.school_filter(request),
        )
        if section_id:
            publish_qs = publish_qs.filter(section_id=section_id)
        published_row = publish_qs.first()

        exam_obj = ExamType.objects.filter(id=exam_term_id, **self.school_filter(request)).first()
        class_obj = Class.objects.filter(id=class_id, **self.school_filter(request)).first()
        section_obj = Section.objects.filter(id=section_id).first() if section_id else None

        pending_moderation_count, given_back = moderation.before_publishing(self.get_school(request).id, exam_term_id, class_id, section_id)

        return Response(
            {
                "search_info": {
                    "exam_name": exam_obj.title if exam_obj else "",
                    "class_name": class_obj.name if class_obj else "",
                    "section_name": section_obj.name if section_obj else "All Sections",
                },
                "total_mark_entries": marks_qs.count(),
                "is_published": bool(published_row.is_published) if published_row else False,
                "published_at": str(published_row.published_at) if published_row and published_row.published_at else None,
                "principal_signoff": bool(published_row.principal_signoff) if published_row else False,
                "pending_moderation_count": pending_moderation_count,
                "given_back": given_back,
            }
        )


class ExamResultPublishStoreAPIView(ExamTenantMixin, APIView):
    """Parity for result publish action."""

    @transaction.atomic
    def post(self, request):
        serializer = ExamResultPublishStoreRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        exam_term_id = data["exam_id"]
        class_id = data["class_id"]
        section_id = data.get("section_id")
        if section_id in (0, "0"):
            section_id = None

        marks_qs = ExamMarkRegister.objects.filter(
            exam_term_id=exam_term_id,
            school_class_id=class_id,
            **self.school_filter(request),
        )
        if section_id:
            marks_qs = marks_qs.filter(section_id=section_id)

        if not marks_qs.exists():
            return Response({"message": "Cannot publish result without mark entries."}, status=status.HTTP_400_BAD_REQUEST)

        school = self.get_school(request)
        unfinished = marks.half_done(school, exam_term_id, class_id, section_id)
        if unfinished:
            more = f" and {len(unfinished) - 5} more" if len(unfinished) > 5 else ""
            return Response(
                {"message": f"Some marks are missing for {', '.join(unfinished[:5])}{more}. Fill them in before publishing."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        book = overview.ExamBook(school.id, exam_term_id, class_id=class_id, section_id=section_id)
        missing = overview.missing_marks(book)
        if missing:
            more = f" and {len(missing) - 5} more" if len(missing) > 5 else ""
            return Response(
                {"message": f"Marks are still missing: {'; '.join(missing[:5])}{more}. Enter them, or mark the students absent, before publishing."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        current_year = self.get_current_academic_year(school.id)

        pending_flags, given_back = moderation.before_publishing(school.id, exam_term_id, class_id, section_id)
        if pending_flags or given_back:
            message = (
                f"{pending_flags} flagged mark(s) still need a decision before publishing." if pending_flags
                else f"Waiting for the corrected marks of {', '.join(given_back[:5])}.")
            return Response({"message": message}, status=status.HTTP_400_BAD_REQUEST)

        publish_row, _ = ExamResultPublish.objects.get_or_create(
            school=school,
            exam_term_id=exam_term_id,
            school_class_id=class_id,
            section_id=section_id,
            defaults={"academic_year": current_year},
        )
        if not publish_row.principal_signoff:
            return Response({"message": "Principal sign-off is required before publishing."}, status=status.HTTP_400_BAD_REQUEST)

        publish_row.academic_year = current_year
        publish_row.is_published = True
        publish_row.published_at = timezone.now()
        publish_row.published_by = request.user
        publish_row.save(update_fields=["academic_year", "is_published", "published_at", "published_by", "updated_at"])
        from apps.communication import events
        events.result_published(publish_row)

        return Response({"message": "Operation successful"}, status=status.HTTP_200_OK)


class ExamResultPublishSignoffAPIView(ExamTenantMixin, APIView):
    """Records the principal sign-off gate that ExamResultPublishStoreAPIView requires before publishing."""

    @transaction.atomic
    def post(self, request):
        serializer = ExamResultPublishSignoffRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        section_id = data.get("section_id")
        if section_id in (0, "0"):
            section_id = None

        school = self.get_school(request)
        current_year = self.get_current_academic_year(school.id)

        publish_row, _ = ExamResultPublish.objects.get_or_create(
            school=school,
            exam_term_id=data["exam_id"],
            school_class_id=data["class_id"],
            section_id=section_id,
            defaults={"academic_year": current_year},
        )
        publish_row.principal_signoff = True
        publish_row.principal_signoff_by = request.user
        publish_row.principal_signoff_at = timezone.now()
        publish_row.save(update_fields=["principal_signoff", "principal_signoff_by", "principal_signoff_at", "updated_at"])

        return Response(ExamResultPublishSerializer(publish_row).data, status=status.HTTP_200_OK)


class ExamResultPublishReportCardSettingAPIView(ExamTenantMixin, APIView):
    """One row per school+academic year holding report-card visibility/template/moderation-workflow choices."""

    def get(self, request):
        school = self.get_school(request)
        year = self.get_current_academic_year(school.id)
        setting = ReportCardSetting.objects.filter(school=school, academic_year=year).first()
        if not setting:
            setting = ReportCardSetting.objects.filter(school=school).order_by("-id").first()
            if setting:
                setting.pk = None
                setting.academic_year = year
                setting.save()
            else:
                setting = ReportCardSetting.objects.create(school=school, academic_year=year)
        return Response({"setting": ReportCardSettingSerializer(setting).data})

    def post(self, request):
        school = self.get_school(request)
        year = self.get_current_academic_year(school.id)
        setting = ReportCardSetting.objects.filter(school=school, academic_year=year).first()
        if not setting:
            setting = ReportCardSetting(school=school, academic_year=year)

        serializer = ReportCardSettingSerializer(setting, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save(school=school, academic_year=year)
        return Response({"message": "Operation successful", "setting": serializer.data}, status=status.HTTP_200_OK)


class ExamReportIndexAPIView(ExamTenantMixin, APIView):
    """Parity criteria payload for marksheet and merit report screens."""

    def get(self, request):
        exams = ExamType.objects.filter(**self.school_filter(request), active_status=True).order_by("id")
        classes = Class.objects.filter(**self.school_filter(request)).order_by("numeric_order", "name")
        sections = Section.objects.filter(school_class_id__in=classes.values_list("id", flat=True)).order_by("name")
        students = Student.objects.filter(is_active=True, **self.school_filter(request)).order_by(*by_roll(), "id")

        return Response(
            {
                "exams": [{"id": row.id, "title": row.title} for row in exams],
                "classes": [{"id": row.id, "class_name": row.name} for row in classes],
                "sections": [{"id": row.id, "section_name": row.name, "class_id": row.school_class_id} for row in sections],
                "students": [
                    {
                        "id": row.id,
                        "admission_no": row.admission_no,
                        "first_name": row.first_name,
                        "last_name": row.last_name,
                        "roll_no": row.roll_no,
                        "class_id": row.current_class_id,
                        "section_id": row.current_section_id,
                    }
                    for row in students
                ],
            }
        )


def _card(student, exam_term_id):
    rows = [row for row in marks.results_of(student, published_only=False) if row["exam_term_id"] == exam_term_id]
    return report_card.card_of(student, rows)


class ExamReportStudentSearchAPIView(ExamTenantMixin, APIView):
    """Parity for student marksheet report search."""

    def post(self, request):
        serializer = ExamReportStudentSearchRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        exam_term_id = data["exam"]
        class_id = data["class"]
        section_id = data.get("section")
        student_id = data["student"]
        if section_id in (0, "0"):
            section_id = None

        registers = ExamMarkRegister.objects.filter(
            exam_term_id=exam_term_id,
            school_class_id=class_id,
            student_id=student_id,
            **self.school_filter(request),
        ).select_related("subject", "student")
        if section_id:
            registers = registers.filter(section_id=section_id)

        if not registers.exists():
            return Response({"message": "Ops! Your result is not found! Please check mark register", "subjects": []}, status=status.HTTP_200_OK)

        class_obj = Class.objects.filter(id=class_id, **self.school_filter(request)).first()
        section_obj = Section.objects.filter(id=section_id).first() if section_id else None
        exam_obj = ExamType.objects.filter(id=exam_term_id, **self.school_filter(request)).first()
        student_obj = registers.first().student
        if request.user.resolve_portal_type() == "teacher" and not report_card.teacher_may_open(request.user, student_obj):
            raise PermissionDenied("The school has not opened this child's report card to you.")

        publish_qs = ExamResultPublish.objects.filter(
            exam_term_id=exam_term_id,
            school_class_id=class_id,
            **self.school_filter(request),
        )
        if section_id:
            publish_qs = publish_qs.filter(section_id=section_id)
        publish_row = publish_qs.first()

        grand_total = Decimal("0.00")
        total_gpa = Decimal("0.00")
        subject_rows = []
        for row in registers.order_by("subject__name"):
            grand_total += row.total_marks or Decimal("0.00")
            total_gpa += row.total_gpa_point or Decimal("0.00")
            subject_rows.append(
                {
                    "subject_id": row.subject_id,
                    "subject_name": row.subject.name,
                    "total_marks": str(row.total_marks),
                    "grade": row.total_gpa_grade,
                    "gpa": str(row.total_gpa_point),
                    "is_absent": row.is_absent,
                    "remarks": row.teacher_remarks,
                }
            )

        avg_gpa = Decimal("0.00")
        if subject_rows:
            avg_gpa = total_gpa / Decimal(len(subject_rows))

        return Response(
            {
                "student": {
                    "id": student_obj.id,
                    "admission_no": student_obj.admission_no,
                    "name": f"{student_obj.first_name} {student_obj.last_name}".strip(),
                    "roll_no": student_obj.roll_no,
                },
                "search_info": {
                    "exam_name": exam_obj.title if exam_obj else "",
                    "class_name": class_obj.name if class_obj else "",
                    "section_name": section_obj.name if section_obj else "All Sections",
                },
                "subjects": subject_rows,
                "grand_total": str(grand_total.quantize(Decimal("0.01"))),
                "average_gpa": str(avg_gpa.quantize(Decimal("0.01"))),
                "result_published": bool(publish_row.is_published) if publish_row else False,
                "card": _card(student_obj, exam_term_id),
            }
        )


class ExamMeritSearchAPIView(ExamTenantMixin, APIView):
    """Parity for merit report search by exam/class/section."""

    def post(self, request):
        serializer = ExamMeritSearchRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        exam_term_id = data["exam"]
        class_id = data["class"]
        section_id = data.get("section")
        if section_id in (0, "0"):
            section_id = None

        registers = ExamMarkRegister.objects.filter(
            exam_term_id=exam_term_id,
            school_class_id=class_id,
            **self.school_filter(request),
        ).select_related("student")
        if section_id:
            registers = registers.filter(section_id=section_id)

        grouped = {}
        for row in registers:
            item = grouped.setdefault(
                row.student_id,
                {
                    "student_id": row.student_id,
                    "admission_no": row.student.admission_no,
                    "student_name": f"{row.student.first_name} {row.student.last_name}".strip(),
                    "roll_no": row.student.roll_no,
                    "subjects": 0,
                    "total_marks": Decimal("0.00"),
                    "total_gpa": Decimal("0.00"),
                },
            )
            item["subjects"] += 1
            item["total_marks"] += row.total_marks or Decimal("0.00")
            item["total_gpa"] += row.total_gpa_point or Decimal("0.00")

        merit_rows = []
        for _, item in grouped.items():
            avg_gpa = Decimal("0.00")
            if item["subjects"] > 0:
                avg_gpa = item["total_gpa"] / Decimal(item["subjects"])
            merit_rows.append(
                {
                    "student_id": item["student_id"],
                    "admission_no": item["admission_no"],
                    "student_name": item["student_name"],
                    "roll_no": item["roll_no"],
                    "subject_count": item["subjects"],
                    "total_marks": str(item["total_marks"].quantize(Decimal("0.01"))),
                    "average_gpa": str(avg_gpa.quantize(Decimal("0.01"))),
                }
            )

        merit_rows.sort(key=lambda r: (Decimal(r["total_marks"]), Decimal(r["average_gpa"])), reverse=True)
        for idx, row in enumerate(merit_rows, start=1):
            row["position"] = idx

        class_obj = Class.objects.filter(id=class_id, **self.school_filter(request)).first()
        section_obj = Section.objects.filter(id=section_id).first() if section_id else None
        exam_obj = ExamType.objects.filter(id=exam_term_id, **self.school_filter(request)).first()

        return Response(
            {
                "search_info": {
                    "exam_name": exam_obj.title if exam_obj else "",
                    "class_name": class_obj.name if class_obj else "",
                    "section_name": section_obj.name if section_obj else "All Sections",
                },
                "merit_list": merit_rows,
            }
        )


class ExamReportStudentPrintAPIView(ExamTenantMixin, APIView):
    """Parity print payload for student marksheet report."""

    def get(self, request):
        exam_term_id = request.query_params.get("exam_id") or request.query_params.get("exam")
        class_id = request.query_params.get("class_id") or request.query_params.get("class")
        section_id = request.query_params.get("section_id") or request.query_params.get("section")
        student_id = request.query_params.get("student_id") or request.query_params.get("student")

        if not exam_term_id or not class_id or not student_id:
            return Response({"detail": "exam_id, class_id and student_id are required."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            exam_term_id = int(exam_term_id)
            class_id = int(class_id)
            student_id = int(student_id)
            section_id = int(section_id) if section_id not in (None, "") else None
        except (TypeError, ValueError):
            return Response({"detail": "Invalid exam/class/section/student ids."}, status=status.HTTP_400_BAD_REQUEST)

        if section_id == 0:
            section_id = None

        registers = ExamMarkRegister.objects.filter(
            exam_term_id=exam_term_id,
            school_class_id=class_id,
            student_id=student_id,
            **self.school_filter(request),
        ).select_related("subject", "student")
        if section_id:
            registers = registers.filter(section_id=section_id)

        if not registers.exists():
            return Response({"message": "Ops! Your result is not found! Please check mark register", "subjects": []}, status=status.HTTP_200_OK)

        class_obj = Class.objects.filter(id=class_id, **self.school_filter(request)).first()
        section_obj = Section.objects.filter(id=section_id).first() if section_id else None
        exam_obj = ExamType.objects.filter(id=exam_term_id, **self.school_filter(request)).first()
        student_obj = registers.first().student
        if request.user.resolve_portal_type() == "teacher" and not report_card.teacher_may_open(request.user, student_obj):
            raise PermissionDenied("The school has not opened this child's report card to you.")

        publish_qs = ExamResultPublish.objects.filter(
            exam_term_id=exam_term_id,
            school_class_id=class_id,
            **self.school_filter(request),
        )
        if section_id:
            publish_qs = publish_qs.filter(section_id=section_id)
        publish_row = publish_qs.first()

        grand_total = Decimal("0.00")
        total_gpa = Decimal("0.00")
        subject_rows = []
        for row in registers.order_by("subject__name"):
            grand_total += row.total_marks or Decimal("0.00")
            total_gpa += row.total_gpa_point or Decimal("0.00")
            subject_rows.append(
                {
                    "subject_id": row.subject_id,
                    "subject_name": row.subject.name,
                    "total_marks": str(row.total_marks),
                    "grade": row.total_gpa_grade,
                    "gpa": str(row.total_gpa_point),
                    "is_absent": row.is_absent,
                    "remarks": row.teacher_remarks,
                }
            )

        avg_gpa = Decimal("0.00")
        if subject_rows:
            avg_gpa = total_gpa / Decimal(len(subject_rows))

        return Response(
            {
                "student": {
                    "id": student_obj.id,
                    "admission_no": student_obj.admission_no,
                    "name": f"{student_obj.first_name} {student_obj.last_name}".strip(),
                    "roll_no": student_obj.roll_no,
                },
                "search_info": {
                    "exam_name": exam_obj.title if exam_obj else "",
                    "class_name": class_obj.name if class_obj else "",
                    "section_name": section_obj.name if section_obj else "All Sections",
                },
                "subjects": subject_rows,
                "grand_total": str(grand_total.quantize(Decimal("0.01"))),
                "average_gpa": str(avg_gpa.quantize(Decimal("0.01"))),
                "result_published": bool(publish_row.is_published) if publish_row else False,
                "card": _card(student_obj, exam_term_id),
                "print": True,
            }
        )


class ExamMeritPrintAPIView(ExamTenantMixin, APIView):
    """Parity print payload for merit list report."""

    def get(self, request):
        exam_term_id = request.query_params.get("exam_id") or request.query_params.get("exam")
        class_id = request.query_params.get("class_id") or request.query_params.get("class")
        section_id = request.query_params.get("section_id") or request.query_params.get("section")

        if not exam_term_id or not class_id:
            return Response({"detail": "exam_id and class_id are required."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            exam_term_id = int(exam_term_id)
            class_id = int(class_id)
            section_id = int(section_id) if section_id not in (None, "") else None
        except (TypeError, ValueError):
            return Response({"detail": "Invalid exam/class/section ids."}, status=status.HTTP_400_BAD_REQUEST)

        if section_id == 0:
            section_id = None

        registers = ExamMarkRegister.objects.filter(
            exam_term_id=exam_term_id,
            school_class_id=class_id,
            **self.school_filter(request),
        ).select_related("student")
        if section_id:
            registers = registers.filter(section_id=section_id)

        grouped = {}
        for row in registers:
            item = grouped.setdefault(
                row.student_id,
                {
                    "student_id": row.student_id,
                    "admission_no": row.student.admission_no,
                    "student_name": f"{row.student.first_name} {row.student.last_name}".strip(),
                    "roll_no": row.student.roll_no,
                    "subjects": 0,
                    "total_marks": Decimal("0.00"),
                    "total_gpa": Decimal("0.00"),
                },
            )
            item["subjects"] += 1
            item["total_marks"] += row.total_marks or Decimal("0.00")
            item["total_gpa"] += row.total_gpa_point or Decimal("0.00")

        merit_rows = []
        for _, item in grouped.items():
            avg_gpa = Decimal("0.00")
            if item["subjects"] > 0:
                avg_gpa = item["total_gpa"] / Decimal(item["subjects"])
            merit_rows.append(
                {
                    "student_id": item["student_id"],
                    "admission_no": item["admission_no"],
                    "student_name": item["student_name"],
                    "roll_no": item["roll_no"],
                    "subject_count": item["subjects"],
                    "total_marks": str(item["total_marks"].quantize(Decimal("0.01"))),
                    "average_gpa": str(avg_gpa.quantize(Decimal("0.01"))),
                }
            )

        merit_rows.sort(key=lambda r: (Decimal(r["total_marks"]), Decimal(r["average_gpa"])), reverse=True)
        for idx, row in enumerate(merit_rows, start=1):
            row["position"] = idx

        class_obj = Class.objects.filter(id=class_id, **self.school_filter(request)).first()
        section_obj = Section.objects.filter(id=section_id).first() if section_id else None
        exam_obj = ExamType.objects.filter(id=exam_term_id, **self.school_filter(request)).first()

        return Response(
            {
                "search_info": {
                    "exam_name": exam_obj.title if exam_obj else "",
                    "class_name": class_obj.name if class_obj else "",
                    "section_name": section_obj.name if section_obj else "All Sections",
                },
                "merit_list": merit_rows,
                "print": True,
            }
        )


class SchoolScopedModelViewSet(viewsets.ModelViewSet):
    permission_classes = [permissions.IsAuthenticated]
    pagination_class = ApiPageNumberPagination
    permission_codes = {}

    def get_required_permission_code(self):
        action = getattr(self, "action", None)
        if action and action in self.permission_codes:
            return self.permission_codes[action]
        return self.permission_codes.get("*")

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        code = self.get_required_permission_code()
        if not code:
            return
        user = request.user
        if user.is_superuser:
            return
        if not user_may(request, code):
            raise PermissionDenied("You do not have permission to perform this action.")

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        if user.school_id:
            return queryset.filter(school_id=user.school_id)
        return queryset.none()

    def perform_create(self, serializer):
        user = self.request.user
        school = user.school or getattr(self.request, "school", None)
        if not school:
            raise PermissionDenied("School context is required.")
        serializer.save(school=school)


class ExamTypeViewSet(KeepsRecords, ExamTenantMixin, SchoolScopedModelViewSet):
    queryset = ExamType.objects.select_related("school").all()
    serializer_class = ExamTypeSerializer
    filterset_fields = ["is_active"]
    search_fields = ["title", "description"]
    ordering_fields = ["title", "created_at"]
    permission_codes = {"*": "examination.exam_type.view"}

    def perform_create(self, serializer):
        school = self.request.user.school
        serializer.save(school=school, academic_year=self.get_current_academic_year(school.pk))


class ExamGradeScaleGroupViewSet(KeepsRecords, SchoolScopedModelViewSet):
    deletes_with = ("exams.ExamGradeScale",)
    queryset = ExamGradeScaleGroup.objects.select_related("school").prefetch_related("bands").all()
    serializer_class = ExamGradeScaleGroupSerializer
    filterset_fields = ["style", "is_default"]
    search_fields = ["name"]
    ordering_fields = ["name", "created_at"]
    permission_codes = {"*": "examination.exam_type.view"}

    @action(detail=True, methods=["put"])
    @transaction.atomic
    def bands(self, request, pk=None):
        """Replace all grade bands together, so a row that is refused never leaves the scale half saved."""
        group = self.get_object()
        rows = request.data.get("bands")
        if not isinstance(rows, list) or not rows or not all(isinstance(row, dict) for row in rows):
            raise ValidationError({"bands": "Add at least one grade."})
        group.bands.all().delete()
        for row in rows:
            serializer = ExamGradeScaleSerializer(data={**row, "group": group.pk}, context=self.get_serializer_context())
            serializer.is_valid(raise_exception=True)
            serializer.save(school=group.school)
        return Response(ExamGradeScaleSerializer(group.bands.order_by("-min_percent"), many=True).data)


class ExamGradeScaleViewSet(SchoolScopedModelViewSet):
    queryset = ExamGradeScale.objects.select_related("school", "group").all()
    serializer_class = ExamGradeScaleSerializer
    filterset_fields = ["is_fail", "group"]
    search_fields = ["name"]
    ordering_fields = ["min_percent", "max_percent", "name"]
    permission_codes = {"*": "examination.exam_type.view"}


class ExamResultModerationFlagViewSet(SchoolScopedModelViewSet):
    queryset = ExamResultModerationFlag.objects.select_related("student", "school_class", "section", "exam_term").all()
    serializer_class = ExamResultModerationFlagSerializer
    filterset_fields = ["exam_term", "school_class", "section", "status"]
    search_fields = ["student__first_name", "student__last_name", "reason"]
    ordering_fields = ["created_at"]
    permission_codes = {"*": "examination.result_publish.view"}

    @action(detail=True, methods=["post"], url_path="approve")
    def approve(self, request, pk=None):
        return self._decide(request, approved=True)

    @action(detail=True, methods=["post"], url_path="reject")
    def reject(self, request, pk=None):
        return self._decide(request, approved=False)

    def _decide(self, request, approved):
        with transaction.atomic():
            flag = self.get_object()
            moderation.decide(flag, approved=approved, by=request.user)
        return Response(ExamResultModerationFlagSerializer(flag).data)


class ExamViewSet(KeepsRecords, SchoolScopedModelViewSet):
    queryset = Exam.objects.select_related("school", "academic_year", "exam_type").all()
    serializer_class = ExamSerializer
    filterset_fields = ["academic_year", "exam_type", "status", "start_date"]
    search_fields = ["name"]
    ordering_fields = ["start_date", "end_date", "created_at"]
    permission_codes = {
        "list": "examination.exam_type.view",
        "retrieve": "examination.exam_type.view",
        "create": "examination.exam_setup.view",
        "update": "examination.exam_setup.view",
        "partial_update": "examination.exam_setup.view",
        "destroy": "examination.exam_setup.view",
        "summary": "examination.exam_schedule_report.view",
        "publish_results": "examination.result_publish.view",
        "student_results": "examination.student_mark_sheet.view",
    }

    @action(detail=True, methods=["get"], url_path="summary")
    def summary(self, request, pk=None):
        exam = self.get_object()
        marks_qs = exam.marks.select_related("schedule")

        total_entries = marks_qs.count()
        absent_count = marks_qs.filter(absent=True).count()
        average_marks = marks_qs.filter(absent=False).aggregate(avg=Avg("obtained_marks")).get("avg")

        data = {
            "exam_id": exam.id,
            "name": exam.name,
            "status": exam.status,
            "schedule_count": exam.schedules.count(),
            "total_mark_entries": total_entries,
            "absent_count": absent_count,
            "average_marks": str(average_marks) if average_marks is not None else "0.00",
        }
        return Response(data)

    @action(detail=True, methods=["post"], url_path="publish-results")
    def publish_results(self, request, pk=None):
        exam = self.get_object()
        if not exam.marks.exists():
            raise ValidationError("Cannot publish result without mark entries.")

        exam.is_result_published = True
        exam.published_at = timezone.now()
        exam.published_by = request.user
        exam.status = Exam.STATUS_PUBLISHED
        exam.save(update_fields=["is_result_published", "published_at", "published_by", "status", "updated_at"])
        return Response({"exam_id": exam.id, "published": True, "published_at": exam.published_at})

    @action(detail=True, methods=["get"], url_path="student-results")
    def student_results(self, request, pk=None):
        exam = self.get_object()
        student_id = request.query_params.get("student_id")
        if not student_id:
            raise ValidationError({"student_id": "student_id query parameter is required."})

        marks_qs = exam.marks.select_related("schedule__subject", "student").filter(student_id=student_id)
        if not marks_qs.exists():
            return Response({"exam_id": exam.id, "student_id": student_id, "subjects": [], "total": "0.00"})

        grade_scales = ExamGradeScale.objects.filter(school_id=exam.school_id).order_by("-min_percent")

        subjects = []
        total = Decimal("0.00")
        for mark in marks_qs:
            full_marks = mark.schedule.full_marks or Decimal("0.00")
            obtained = Decimal("0.00") if mark.absent else mark.obtained_marks
            percent = Decimal("0.00")
            if full_marks > 0:
                percent = (obtained * Decimal("100.00")) / full_marks
            band = marks.grade_for(grade_scales, percent)
            grade_name, grade_gpa = (band.name, str(band.gpa)) if band else (None, None)

            total += obtained
            subjects.append(
                {
                    "subject": mark.schedule.subject.name,
                    "full_marks": str(full_marks),
                    "obtained_marks": str(obtained),
                    "percent": str(percent.quantize(Decimal("0.01"))),
                    "grade": grade_name,
                    "gpa": grade_gpa,
                    "absent": mark.absent,
                }
            )

        return Response(
            {
                "exam_id": exam.id,
                "student_id": int(student_id),
                "student_name": str(marks_qs.first().student),
                "subjects": subjects,
                "total": str(total),
                "result_published": exam.is_result_published,
            }
        )


class ExamScheduleViewSet(KeepsRecords, SchoolScopedModelViewSet):
    queryset = ExamSchedule.objects.select_related("school", "exam", "school_class", "section", "subject").all()
    serializer_class = ExamScheduleSerializer
    permission_codes = {"*": "examination.exam_schedule.view"}
    filterset_fields = ["exam", "school_class", "section", "subject", "exam_date"]
    search_fields = ["exam__name", "school_class__name", "subject__name", "room"]
    ordering_fields = ["exam_date", "start_time", "created_at"]


class ExamMarkViewSet(SchoolScopedModelViewSet):
    queryset = ExamMark.objects.select_related("school", "exam", "schedule", "student", "created_by").all()
    serializer_class = ExamMarkSerializer
    permission_codes = {"*": "examination.add_marks.view"}
    filterset_fields = ["exam", "schedule", "student", "absent"]
    search_fields = ["student__first_name", "student__last_name", "student__admission_no", "note"]
    ordering_fields = ["created_at", "obtained_marks"]

    def perform_create(self, serializer):
        user = self.request.user
        school = user.school or getattr(self.request, "school", None)
        if not school:
            raise PermissionDenied("School context is required.")
        serializer.save(school=school, created_by=user)


class OnlineExamIndexAPIView(ExamTenantMixin, APIView):
    """Parity for online exam index page payload."""

    def get(self, request):
        classes = Class.objects.filter(**self.school_filter(request)).order_by("numeric_order", "name")
        sections = Section.objects.filter(school_class_id__in=classes.values_list("id", flat=True)).order_by("name")
        subjects = Subject.objects.filter(**self.school_filter(request)).order_by("name")
        online_exams = OnlineExam.objects.filter(**self.school_filter(request)).select_related("school_class", "section", "subject").order_by("-id")

        return Response(
            {
                "classes": [{"id": c.id, "class_name": c.name} for c in classes],
                "sections": [{"id": s.id, "section_name": s.name, "class_id": s.school_class_id} for s in sections],
                "subjects": [{"id": s.id, "subject_name": s.name} for s in subjects],
                "online_exams": OnlineExamSerializer(online_exams, many=True).data,
            }
        )


class OnlineExamStoreAPIView(ExamTenantMixin, APIView):
    """Parity for online exam store flow."""

    @transaction.atomic
    def post(self, request):
        serializer = OnlineExamStoreRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        school = self.get_school(request)
        current_year = self.get_current_academic_year(school.id)
        class_id = data["class"]
        subject_id = data["subject"]
        title = data["title"]

        rows = []
        for section_id in data["section"]:
            duplicate = OnlineExam.objects.filter(
                school=school,
                school_class_id=class_id,
                section_id=section_id,
                subject_id=subject_id,
                title__iexact=title,
            ).exists()
            if duplicate:
                return Response({"message": "Duplicate name found!"}, status=status.HTTP_400_BAD_REQUEST)

            end_dt = timezone.datetime.combine(data["date"], data["end_time"])
            if timezone.is_naive(end_dt):
                end_dt = timezone.make_aware(end_dt, timezone.get_current_timezone())

            rows.append(
                OnlineExam(
                    school=school,
                    academic_year=current_year,
                    title=title,
                    school_class_id=class_id,
                    section_id=section_id,
                    subject_id=subject_id,
                    date=data["date"],
                    start_time=data["start_time"],
                    end_time=data["end_time"],
                    end_date_time=end_dt,
                    percentage=data.get("percentage") or Decimal("0.00"),
                    instruction=data.get("instruction") or "",
                    status=OnlineExam.STATUS_DRAFT,
                    auto_mark=data.get("auto_mark", False),
                )
            )

        OnlineExam.objects.bulk_create(rows)
        return Response({"message": "Operation successful"}, status=status.HTTP_201_CREATED)


class OnlineExamUpdateAPIView(ExamTenantMixin, APIView):
    """Parity for online exam update flow."""

    @transaction.atomic
    def post(self, request):
        serializer = OnlineExamUpdateRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        online_exam = OnlineExam.objects.filter(id=data["id"], **self.school_filter(request)).first()
        if not online_exam:
            return Response({"detail": "Online exam not found."}, status=status.HTTP_404_NOT_FOUND)

        section_id = data["section"][0]
        duplicate = OnlineExam.objects.filter(
            school_id=online_exam.school_id,
            school_class_id=data["class"],
            section_id=section_id,
            subject_id=data["subject"],
            title__iexact=data["title"],
        ).exclude(id=online_exam.id).exists()
        if duplicate:
            return Response({"message": "Duplicate name found!"}, status=status.HTTP_400_BAD_REQUEST)

        end_dt = timezone.datetime.combine(data["date"], data["end_time"])
        if timezone.is_naive(end_dt):
            end_dt = timezone.make_aware(end_dt, timezone.get_current_timezone())

        online_exam.title = data["title"]
        online_exam.school_class_id = data["class"]
        online_exam.section_id = section_id
        online_exam.subject_id = data["subject"]
        online_exam.date = data["date"]
        online_exam.start_time = data["start_time"]
        online_exam.end_time = data["end_time"]
        online_exam.end_date_time = end_dt
        online_exam.percentage = data.get("percentage") or Decimal("0.00")
        online_exam.instruction = data.get("instruction") or ""
        online_exam.auto_mark = data.get("auto_mark", False)
        online_exam.save()

        return Response({"message": "Operation successful"}, status=status.HTTP_200_OK)


class OnlineExamDeleteAPIView(ExamTenantMixin, APIView):
    def post(self, request):
        exam_id = request.data.get("id") or request.data.get("online_exam_id")
        if not exam_id:
            return Response({"detail": "id is required."}, status=status.HTTP_400_BAD_REQUEST)

        exam = OnlineExam.objects.filter(id=exam_id, **self.school_filter(request)).first()
        if not exam:
            return Response({"detail": "Online exam not found."}, status=status.HTTP_404_NOT_FOUND)

        exam.delete()
        return Response({"message": "Operation successful"}, status=status.HTTP_200_OK)


class OnlineExamPublishAPIView(ExamTenantMixin, APIView):
    def get(self, request, online_exam_id):
        exam = OnlineExam.objects.filter(id=online_exam_id, **self.school_filter(request)).first()
        if not exam:
            return Response({"detail": "Online exam not found."}, status=status.HTTP_404_NOT_FOUND)
        exam.status = OnlineExam.STATUS_PUBLISHED
        exam.save(update_fields=["status", "updated_at"])
        return Response({"message": "Operation successful"}, status=status.HTTP_200_OK)


class OnlineExamPublishCancelAPIView(ExamTenantMixin, APIView):
    def get(self, request, online_exam_id):
        exam = OnlineExam.objects.filter(id=online_exam_id, **self.school_filter(request)).first()
        if not exam:
            return Response({"detail": "Online exam not found."}, status=status.HTTP_404_NOT_FOUND)
        exam.status = OnlineExam.STATUS_DRAFT
        exam.save(update_fields=["status", "updated_at"])
        return Response({"message": "Operation successful"}, status=status.HTTP_200_OK)


class OnlineExamMarksRegisterAPIView(ExamTenantMixin, APIView):
    """Parity payload for online exam marks register screen."""

    def get(self, request, online_exam_id):
        exam = OnlineExam.objects.filter(id=online_exam_id, **self.school_filter(request)).select_related("school_class", "section", "subject").first()
        if not exam:
            return Response({"detail": "Online exam not found."}, status=status.HTTP_404_NOT_FOUND)

        students = Student.objects.filter(
            current_class_id=exam.school_class_id,
            current_section_id=exam.section_id,
            is_active=True,
            **self.school_filter(request),
        ).order_by(*by_roll(), "id")
        takes = OnlineExamTake.objects.filter(online_exam_id=exam.id, student_id__in=students.values_list("id", flat=True))
        present_students = list(takes.values_list("student_id", flat=True))

        return Response(
            {
                "online_exam": OnlineExamSerializer(exam).data,
                "students": [
                    {
                        "id": s.id,
                        "admission_no": s.admission_no,
                        "first_name": s.first_name,
                        "last_name": s.last_name,
                        "roll_no": s.roll_no,
                    }
                    for s in students
                ],
                "present_students": present_students,
            }
        )


class OnlineExamResultAPIView(ExamTenantMixin, APIView):
    """Parity payload for online exam result view."""

    def get(self, request, online_exam_id):
        exam = OnlineExam.objects.filter(id=online_exam_id, **self.school_filter(request)).select_related("school_class", "section", "subject").first()
        if not exam:
            return Response({"detail": "Online exam not found."}, status=status.HTTP_404_NOT_FOUND)

        takes = OnlineExamTake.objects.filter(online_exam_id=exam.id).select_related("student").order_by(*by_roll("student__"), "student_id")
        present_students = list(takes.values_list("student_id", flat=True))

        return Response(
            {
                "online_exam": OnlineExamSerializer(exam).data,
                "present_students": present_students,
                "students": OnlineExamTakeSerializer(takes, many=True).data,
                "total_marks": str((takes.aggregate(total=Avg("total_marks")).get("total") or Decimal("0.00"))),
            }
        )


class ExamPlanAdmitCardSettingAPIView(ExamTenantMixin, APIView):
    def get(self, request):
        school = self.get_school(request)
        year = self.get_current_academic_year(school.id)
        setting = AdmitCardSetting.objects.filter(school=school, academic_year=year).first()
        if not setting:
            setting = AdmitCardSetting.objects.filter(school=school).order_by("-id").first()
            if setting:
                setting.pk = None
                setting.academic_year = year
                setting.save()
            else:
                setting = AdmitCardSetting.objects.create(school=school, academic_year=year)
        return Response({"setting": AdmitCardSettingSerializer(setting).data})

    def post(self, request):
        school = self.get_school(request)
        year = self.get_current_academic_year(school.id)
        setting = AdmitCardSetting.objects.filter(school=school, academic_year=year).first()
        if not setting:
            setting = AdmitCardSetting(school=school, academic_year=year)

        serializer = AdmitCardSettingSerializer(setting, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save(school=school, academic_year=year)
        return Response({"message": "Operation successful", "setting": serializer.data}, status=status.HTTP_200_OK)


class ExamPlanSeatPlanSettingAPIView(ExamTenantMixin, APIView):
    def get(self, request):
        school = self.get_school(request)
        year = self.get_current_academic_year(school.id)
        setting = SeatPlanSetting.objects.filter(school=school, academic_year=year).first()
        if not setting:
            setting = SeatPlanSetting.objects.filter(school=school).order_by("-id").first()
            if setting:
                setting.pk = None
                setting.academic_year = year
                setting.save()
            else:
                setting = SeatPlanSetting.objects.create(school=school, academic_year=year)
        return Response({"setting": SeatPlanSettingSerializer(setting).data})

    def post(self, request):
        school = self.get_school(request)
        year = self.get_current_academic_year(school.id)
        setting = SeatPlanSetting.objects.filter(school=school, academic_year=year).first()
        if not setting:
            setting = SeatPlanSetting(school=school, academic_year=year)

        serializer = SeatPlanSettingSerializer(setting, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save(school=school, academic_year=year)
        return Response({"message": "Operation successful", "setting": serializer.data}, status=status.HTTP_200_OK)


class ExamPlanAdmitCardIndexAPIView(ExamTenantMixin, APIView):
    def get(self, request):
        classes = Class.objects.filter(**self.school_filter(request)).order_by("numeric_order", "name")
        sections = Section.objects.filter(school_class_id__in=classes.values_list("id", flat=True)).order_by("name")
        exams = ExamType.objects.filter(**self.school_filter(request), active_status=True).order_by("title")
        return Response(
            {
                "exams": [{"id": e.id, "title": e.title} for e in exams],
                "classes": [{"id": c.id, "class_name": c.name} for c in classes],
                "sections": [{"id": s.id, "section_name": s.name, "class_id": s.school_class_id} for s in sections],
            }
        )


class ExamPlanAdmitCardSearchAPIView(ExamTenantMixin, APIView):
    def post(self, request):
        serializer = ExamPlanSearchRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        has_schedule = ExamRoutine.objects.filter(
            Q(section_id=data["section"]) | Q(section__isnull=True),
            exam_term_id=data["exam"],
            school_class_id=data["class"],
            **self.school_filter(request),
        ).exists()
        if not has_schedule:
            return Response({"message": "This class has no timetable for this exam yet."}, status=status.HTTP_400_BAD_REQUEST)

        students = Student.objects.filter(
            current_class_id=data["class"],
            current_section_id=data["section"],
            is_active=True,
            **self.school_filter(request),
        ).order_by(*by_roll(), "id")
        current_year = self.get_current_academic_year(self.get_school(request).id)
        old_ids = list(
            AdmitCard.objects.filter(
                school=self.get_school(request),
                academic_year=current_year,
                exam_term_id=data["exam"],
                student_id__in=students.values_list("id", flat=True),
            ).values_list("student_id", flat=True)
        )

        return Response(
            {
                "exam_id": data["exam"],
                "class_id": data["class"],
                "section_id": data["section"],
                "records": [
                    {
                        "student_record_id": s.id,
                        "student_id": s.id,
                        "admission_no": s.admission_no,
                        "roll_no": s.roll_no,
                        "first_name": s.first_name,
                        "last_name": s.last_name,
                        "photo": s.photo or None,
                        "guardian_name": s.guardian.full_name if s.guardian_id else "",
                    }
                    for s in marks.in_roll_order(students.select_related("guardian"))
                ],
                "papers": admit_cards.papers_of(self.get_school(request).id, data["exam"], data["class"], data["section"]),
                "old_admit_ids": old_ids,
            }
        )


class ExamPlanAdmitCardGenerateAPIView(ExamTenantMixin, APIView):
    @transaction.atomic
    def post(self, request):
        serializer = ExamPlanGenerateRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        exam_type_id = serializer.validated_data["exam_type_id"]
        payload = serializer.validated_data.get("data") or {}

        selected_ids = []
        for value in payload.values():
            if isinstance(value, dict) and "student_record_id" in value:
                selected_ids.append(int(value["student_record_id"]))
        selected_ids = list(dict.fromkeys(selected_ids))
        if not selected_ids:
            return Response({"message": "No student selected."}, status=status.HTTP_400_BAD_REQUEST)

        school = self.get_school(request)
        year = self.get_current_academic_year(school.id)

        # --- School ownership ---
        # The exam type and every selected student must belong to the
        # authenticated user's school; otherwise no admit card is created.
        if not ExamType.objects.filter(id=exam_type_id, school=school).exists():
            return Response({"message": "Exam type not found."}, status=status.HTTP_404_NOT_FOUND)
        own_student_ids = set(
            Student.objects.filter(id__in=selected_ids, school=school).values_list("id", flat=True)
        )
        invalid_student_ids = [sid for sid in selected_ids if sid not in own_student_ids]
        if invalid_student_ids:
            return Response(
                {
                    "message": "Some selected students were not found in your school.",
                    "invalid_students": invalid_student_ids,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        # --- End School ownership ---
        
        # --- Fee Gate Check ---
        # examination-R imported a non-existent apps.fees.models.StudentFeeDues
        # here; demo2 (9b0e5f4b) switched to FeeService.student_balance (the Fees
        # module's ledger source of truth, positive = amount owed). Integrated
        # version: same rule, but only for students of the current school.
        from apps.fees.services import FeeService
        from .models import ExamFeeGate, ExamAdmitCardFeeOverride
        
        fee_gate_enabled = ExamFeeGate.objects.filter(school=school, is_enabled=True).exists()
        
        if fee_gate_enabled:
            # Check for students with pending dues
            school_students = {s.id: s for s in Student.objects.filter(id__in=selected_ids, school=school)}
            blocked_student_ids = []
            for student_id in selected_ids:
                student_obj = school_students.get(student_id)
                has_dues = student_obj is not None and FeeService.student_balance(student=student_obj) > 0
                if has_dues:
                    # Check if there is an override
                    has_override = ExamAdmitCardFeeOverride.objects.filter(
                        school=school,
                        exam_term_id=exam_type_id,
                        student_id=student_id
                    ).exists()
                    if not has_override:
                        blocked_student_ids.append(student_id)
            
            if blocked_student_ids:
                return Response(
                    {
                        "message": "Fee gate is active. Some selected students have pending dues and require a Principal override before their admit cards can be generated.",
                        "blocked_students": blocked_student_ids
                    },
                    status=status.HTTP_403_FORBIDDEN
                )
        # --- End Fee Gate Check ---

        created_rows = []
        for student_id in selected_ids:
            row, created = AdmitCard.objects.get_or_create(
                school=school,
                academic_year=year,
                exam_term_id=exam_type_id,
                student_id=student_id,
                defaults={"created_by": request.user, "student_record_id": student_id},
            )
            if created:
                created_rows.append(row)
        admit_cards.tell_parents(school, exam_type_id, [row.student_id for row in created_rows], by=request.user)

        cards = AdmitCard.objects.filter(
            school=school,
            academic_year=year,
            exam_term_id=exam_type_id,
            student_id__in=selected_ids,
        ).select_related("student")

        return Response(
            {
                "message": "Operation successful",
                "created_count": len(created_rows),
                "admitcards": AdmitCardSerializer(cards, many=True).data,
            },
            status=status.HTTP_200_OK,
        )


class ExamPlanAdmitCardMakeAllAPIView(ExamTenantMixin, APIView):
    """POST {exam}: admit cards for every class of the exam at once."""

    @transaction.atomic
    def post(self, request):
        asked = request.data.get("exam")
        school = self.get_school(request)
        exam = ExamType.objects.filter(pk=asked, school=school).first() if str(asked or "").isdigit() else None
        if exam is None:
            raise ValidationError({"detail": "Choose an exam of your school."})
        return Response(admit_cards.make_all(school, exam, self.get_current_academic_year(school.id), request.user))


class ExamPlanSeatPlanIndexAPIView(ExamTenantMixin, APIView):
    def get(self, request):
        classes = Class.objects.filter(**self.school_filter(request)).order_by("numeric_order", "name")
        sections = Section.objects.filter(school_class_id__in=classes.values_list("id", flat=True)).order_by("name")
        exams = ExamType.objects.filter(**self.school_filter(request), active_status=True).order_by("title")
        return Response(
            {
                "exams": [{"id": e.id, "title": e.title} for e in exams],
                "classes": [{"id": c.id, "class_name": c.name} for c in classes],
                "sections": [{"id": s.id, "section_name": s.name, "class_id": s.school_class_id} for s in sections],
            }
        )


class ExamPlanSeatPlanSearchAPIView(ExamTenantMixin, APIView):
    def post(self, request):
        serializer = ExamPlanSearchRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        has_schedule = ExamRoutine.objects.filter(
            Q(section_id=data["section"]) | Q(section__isnull=True),
            exam_term_id=data["exam"],
            school_class_id=data["class"],
            **self.school_filter(request),
        ).exists()
        if not has_schedule:
            return Response({"message": "This class has no timetable for this exam yet."}, status=status.HTTP_400_BAD_REQUEST)

        students = Student.objects.filter(
            current_class_id=data["class"],
            current_section_id=data["section"],
            is_active=True,
            **self.school_filter(request),
        ).order_by(*by_roll(), "id")
        current_year = self.get_current_academic_year(self.get_school(request).id)
        old_ids = list(
            SeatPlan.objects.filter(
                school=self.get_school(request),
                academic_year=current_year,
                exam_term_id=data["exam"],
                student_id__in=students.values_list("id", flat=True),
            ).values_list("student_id", flat=True)
        )

        return Response(
            {
                "exam_id": data["exam"],
                "class_id": data["class"],
                "section_id": data["section"],
                "records": [
                    {
                        "student_record_id": s.id,
                        "student_id": s.id,
                        "admission_no": s.admission_no,
                        "roll_no": s.roll_no,
                        "first_name": s.first_name,
                        "last_name": s.last_name,
                    }
                    for s in students
                ],
                "seat_plan_ids": old_ids,
            }
        )


class ExamPlanSeatPlanGenerateAPIView(ExamTenantMixin, APIView):
    @transaction.atomic
    def post(self, request):
        serializer = ExamPlanGenerateRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        exam_type_id = serializer.validated_data["exam_type_id"]
        payload = serializer.validated_data.get("data") or {}

        selected_ids = []
        for value in payload.values():
            if isinstance(value, dict) and "student_record_id" in value:
                selected_ids.append(int(value["student_record_id"]))
        selected_ids = list(dict.fromkeys(selected_ids))
        if not selected_ids:
            return Response({"message": "No student selected."}, status=status.HTTP_400_BAD_REQUEST)

        school = self.get_school(request)
        year = self.get_current_academic_year(school.id)
        created_rows = []
        for student_id in selected_ids:
            row, created = SeatPlan.objects.get_or_create(
                school=school,
                academic_year=year,
                exam_term_id=exam_type_id,
                student_id=student_id,
                defaults={"created_by": request.user, "student_record_id": student_id},
            )
            if created:
                created_rows.append(row)

        seats = SeatPlan.objects.filter(
            school=school,
            academic_year=year,
            exam_term_id=exam_type_id,
            student_id__in=selected_ids,
        ).select_related("student")

        return Response(
            {
                "message": "Operation successful",
                "created_count": len(created_rows),
                "seat_plans": SeatPlanSerializer(seats, many=True).data,
            },
            status=status.HTTP_200_OK,
        )


# ── Exam Marks Workflow: New Admin Endpoints ─────────────────────────────────


class ExamOpenForMarksEntryAPIView(ExamTenantMixin, APIView):
    """
    POST /api/v1/exams/exam-open-marks-entry/

    Sets the Exam status to 'marks_open' and creates CommunicationNotification
    for every teacher assigned to classes in this exam's scope.

    Body: { "exam_term_id": <int> }
    """

    def post(self, request):
        from apps.academics.models import ClassSubjectAssignment
        from apps.communication.models import CommunicationNotification
        from apps.core.models import AcademicYear

        school = self.get_school(request)
        exam_term_id = request.data.get("exam_term_id")
        if not exam_term_id:
            return Response({"detail": "exam_term_id is required."}, status=400)

        try:
            exam_type = ExamType.objects.get(id=exam_term_id, school=school)
        except ExamType.DoesNotExist:
            return Response({"detail": "Exam term not found."}, status=404)

        academic_year = AcademicYear.objects.filter(school=school, is_current=True).first()
        
        # Reuse the Exam for this term/year if one already exists.
        exam = (
            Exam.objects.filter(school=school, exam_type=exam_type, academic_year=academic_year)
            .order_by("id")
            .first()
            if academic_year
            else None
        )
        if exam is None:
            # Integration fix: the source called get_or_create with a non-existent
            # `title` field and no start/end dates (500 error). The Exam is now
            # built only from data the existing workflow already holds: name =
            # the exam term's title, dates = first/last date scheduled for this
            # term on the Exam Schedule page (ExamRoutine). Nothing is invented.
            if not academic_year:
                return Response(
                    {"detail": "No current academic year is set. Mark an academic year as current before opening marks entry."},
                    status=400,
                )
            from django.db.models import Max, Min

            schedule_dates = ExamRoutine.objects.filter(school=school, exam_term=exam_type).aggregate(
                start=Min("exam_date"), end=Max("exam_date")
            )
            if not schedule_dates["start"]:
                return Response(
                    {"detail": "This exam has no schedule yet. Add its dates on the Exam Schedule page before opening marks entry."},
                    status=400,
                )
            exam = Exam.objects.create(
                school=school,
                exam_type=exam_type,
                academic_year=academic_year,
                name=exam_type.title,
                start_date=schedule_dates["start"],
                end_date=schedule_dates["end"],
                status=Exam.STATUS_DRAFT,
            )

        if exam.status == Exam.STATUS_MARKS_OPEN:
            return Response({"detail": "Exam is already open for marks entry."}, status=400)

        # Get all class IDs configured in ExamSetup for this exam_type
        exam_class_ids = ExamSetup.objects.filter(
            school=school,
            exam_term=exam_type,
        ).values_list("school_class_id", flat=True).distinct()

        # Find teachers assigned to those classes
        teacher_assignments = ClassSubjectAssignment.objects.filter(
            school=school,
            school_class_id__in=exam_class_ids,
            active_status=True,
        ).select_related("teacher", "school_class", "section", "subject").distinct()

        # Update exam status
        exam.status = Exam.STATUS_MARKS_OPEN
        exam.save(update_fields=["status"])

        # Create in-app bell notifications for each unique teacher
        notified_teachers = set()
        notifications_to_create = []
        for assignment in teacher_assignments:
            teacher_user = assignment.teacher
            if not teacher_user or teacher_user.id in notified_teachers:
                continue
            notified_teachers.add(teacher_user.id)

            body_parts = []
            if assignment.school_class:
                body_parts.append(assignment.school_class.name)
            if assignment.subject:
                body_parts.append(assignment.subject.name)
            body_text = " – ".join(body_parts) if body_parts else "See Teacher Portal"
            if exam.end_date:
                body_text += f". Deadline: {exam.end_date.strftime('%d %b %Y')}."

            notifications_to_create.append(
                CommunicationNotification(
                    recipient=teacher_user,
                    school=school,
                    title=f"Marks entry open: {exam.name}",
                    body=body_text,
                    notification_type="system",
                    link_url="/teacher/exams/",
                )
            )

        if notifications_to_create:
            CommunicationNotification.objects.bulk_create(notifications_to_create)

        return Response({
            "success": True,
            "exam_id": exam.id,
            "exam_name": exam.name,
            "status": exam.status,
            "teachers_notified": len(notified_teachers),
        })


class ExamMarksSubmissionStatusAPIView(ExamTenantMixin, APIView):
    """
    GET /api/v1/exams/marks-submission-status/?exam_type_id=<int>

    Returns per-class, per-section, per-subject submission status:
      - 'pending'   : no ExamMarkRegister rows yet
      - 'submitted' : marks exist but not locked
      - 'locked'    : marks are locked (teacher submitted)

    Replaces crashes in Conduct & Marks when registers don't exist yet.
    """

    def get(self, request):
        school = self.get_school(request)
        exam_type_id = request.query_params.get("exam_type_id")
        if not exam_type_id:
            return Response({"detail": "exam_type_id is required."}, status=400)

        # All ExamSetup rows for this exam term
        setups = ExamSetup.objects.filter(
            school=school,
            exam_term_id=exam_type_id,
        ).select_related("school_class", "section", "subject")

        # Aggregate registered marks per (class, section, subject)
        register_counts = {}
        locked_counts = {}
        for reg in ExamMarkRegister.objects.filter(
            school=school,
            exam_term_id=exam_type_id,
        ).values("school_class_id", "section_id", "subject_id", "is_locked"):
            key = (reg["school_class_id"], reg["section_id"], reg["subject_id"])
            register_counts[key] = register_counts.get(key, 0) + 1
            if reg["is_locked"]:
                locked_counts[key] = locked_counts.get(key, 0) + 1

        # Group setups by (class, section, subject)
        seen = set()
        rows = []
        for s in setups:
            key = (s.school_class_id, s.section_id, s.subject_id)
            if key in seen:
                continue
            seen.add(key)

            count = register_counts.get(key, 0)
            locked = locked_counts.get(key, 0)

            if count == 0:
                submission_status = "pending"
                status_label = "Pending teacher entry"
            elif locked > 0:
                submission_status = "locked"
                status_label = "Locked"
            else:
                submission_status = "submitted"
                status_label = "Submitted"

            rows.append({
                "class_id": s.school_class_id,
                "class_name": s.school_class.name if s.school_class else "",
                "section_id": s.section_id,
                "section_name": s.section.name if s.section else "",
                "subject_id": s.subject_id,
                "subject_name": s.subject.name if s.subject else "",
                "status": submission_status,
                "status_label": status_label,
                "register_count": count,
            })

        return Response({"results": rows, "exam_type_id": exam_type_id})


class ExamFeeGateSettingAPIView(ExamTenantMixin, APIView):
    """
    GET  /api/v1/exams/fee-gate/        — returns current fee gate setting
    POST /api/v1/exams/fee-gate/        — enable/disable fee gate
    Body: { "is_enabled": true|false }
    """

    def get(self, request):
        from .models import ExamFeeGate
        school = self.get_school(request)
        gate = ExamFeeGate.objects.filter(school=school).first()
        return Response({
            "is_enabled": gate.is_enabled if gate else False,
            "enabled_at": gate.enabled_at.isoformat() if (gate and gate.enabled_at) else None,
        })

    def post(self, request):
        from .models import ExamFeeGate

        school = self.get_school(request)
        is_enabled = bool(request.data.get("is_enabled", False))

        gate, created = ExamFeeGate.objects.get_or_create(school=school)
        gate.is_enabled = is_enabled
        if is_enabled:
            gate.enabled_by = request.user
            gate.enabled_at = timezone.now()
        gate.save()

        return Response({
            "success": True,
            "is_enabled": gate.is_enabled,
        })


class ExamAdmitCardFeeCheckAPIView(ExamTenantMixin, APIView):
    """
    POST /api/v1/exams/admit-card-fee-check/

    Checks whether any selected students have outstanding dues (if fee gate is enabled).
    Returns a list of blocked students and their balances.

    Body: { "exam_type_id": int, "student_ids": [int, ...] }
    """

    def post(self, request):
        from .models import ExamFeeGate

        school = self.get_school(request)
        gate = ExamFeeGate.objects.filter(school=school).first()

        if not gate or not gate.is_enabled:
            return Response({"fee_gate_enabled": False, "blocked": []})

        student_ids = request.data.get("student_ids", [])
        if not student_ids:
            return Response({"fee_gate_enabled": True, "blocked": []})

        # Compute balance per student with the Fees module's ledger source of truth
        # (positive = outstanding, negative = credit). Integration fix: the source
        # filtered LedgerEntry by a non-existent `school` field (FieldError); only
        # students of the current school are evaluated.
        try:
            from apps.fees.services import FeeService
        except ImportError:
            return Response({"fee_gate_enabled": False, "blocked": [], "detail": "Fees module not available."})

        blocked = []
        for student_id in student_ids:
            student_obj = Student.objects.filter(id=student_id, school=school).first()
            if student_obj is None:
                continue
            balance = FeeService.student_balance(student=student_obj)

            if balance > 0:
                blocked.append({
                    "student_id": student_id,
                    "student_name": f"{student_obj.first_name} {student_obj.last_name}".strip() if student_obj else str(student_id),
                    "balance": float(balance),
                })

        return Response({
            "fee_gate_enabled": True,
            "blocked": blocked,
            "clear_count": len(student_ids) - len(blocked),
        })


class ExamAdmitCardFeeOverrideAPIView(ExamTenantMixin, APIView):
    """
    POST /api/v1/exams/admit-card-fee-override/

    Principal override: records the override audit entry and then generates the admit card.

    Body: {
        "exam_type_id": int,
        "student_id": int,
        "reason": str (mandatory)
    }
    """

    def post(self, request):
        from .models import ExamAdmitCardFeeOverride

        school = self.get_school(request)

        exam_type_id = request.data.get("exam_type_id")
        student_id = request.data.get("student_id")
        reason = (request.data.get("reason") or "").strip()

        if not exam_type_id or not student_id or not reason:
            return Response({"detail": "exam_type_id, student_id and reason are required."}, status=400)

        try:
            exam_type = ExamType.objects.get(id=exam_type_id, school=school)
            student = Student.objects.get(id=student_id, school=school)
        except (ExamType.DoesNotExist, Student.DoesNotExist):
            return Response({"detail": "ExamType or Student not found."}, status=404)

        # Current outstanding balance (Fees module ledger source of truth). Integration
        # fix: the source filtered LedgerEntry by a non-existent `school` field;
        # `student` is already validated against this school above.
        try:
            from apps.fees.services import FeeService
            balance = FeeService.student_balance(student=student)
        except ImportError:
            balance = 0

        with transaction.atomic():
            # Create audit record (immutable)
            ExamAdmitCardFeeOverride.objects.create(
                school=school,
                exam_term=exam_type,
                student=student,
                overridden_by=request.user,
                reason=reason,
                outstanding_balance=balance,
            )

            # Generate the admit card
            year = self.get_current_academic_year(school.id)
            card, created = AdmitCard.objects.get_or_create(
                school=school,
                academic_year=year,
                exam_term_id=exam_type_id,
                student_id=student_id,
                defaults={"created_by": request.user, "student_record_id": student_id},
            )

        return Response({
            "success": True,
            "overridden": True,
            "admit_card_id": card.id,
            "created": created,
            "student_id": student_id,
            "outstanding_balance": float(balance),
        })

