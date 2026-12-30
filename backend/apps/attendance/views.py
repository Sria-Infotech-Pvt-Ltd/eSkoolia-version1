from collections import defaultdict
import csv
from datetime import date, datetime
from io import BytesIO, StringIO

from apps.core.refusals import refuse
from apps.access_control.permission_classes import user_may
from apps.attendance.rates import attended_percent, count_types, low_attendance_count, this_year
from django.utils import timezone
from django.http import HttpResponse
from django.db import IntegrityError, models, transaction
from django.db.models import Count, Case, When, IntegerField, Max
from rest_framework import permissions, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.renderers import BaseRenderer
from rest_framework.response import Response
from rest_framework.views import APIView
from django.shortcuts import get_object_or_404
from config.pagination import ApiPageNumberPagination

from apps.core.models import AcademicYear, Class, Section
from apps.students.models import Student
from apps.students.roll_order import by_roll

from .absence import mark_reported_absences, reports_for
from .days_off import asked_range, class_week_offs, days_off, student_week_offs
from .holiday_utils import get_calendar_holiday
from .models import ATTENDANCE_TYPE_CHOICES, StudentAttendance
from .serializers import (
    StudentAttendanceSerializer,
    StudentAttendanceStoreRequestSerializer,
    StudentSearchRequestSerializer,
)
from .services import send_present_attendance_notifications

def _parse_academic_year_start(value):
    if value in (None, ""):
        return None
    text = str(value).strip()
    import re

    match = re.match(r"^(\d{4})(?:-(\d{2}|\d{4}))?$", text)
    if not match:
        return None
    start = int(match.group(1))
    return start if 2000 <= start <= 2100 else None

def _current_academic_year_start(today=None):
    today = today or date.today()
    return today.year if today.month >= 6 else today.year - 1

def _validate_month_for_academic_year(month_int, academic_year):
    """For the current academic year, allow months only up to current month.

    Past academic years are allowed to query all 12 months.
    """
    if not academic_year:
        return None
    start = _parse_academic_year_start(academic_year)
    if start is None:
        return "academic_year must be in YYYY-YY or YYYY-YYYY format."

    today = date.today()
    if start == _current_academic_year_start(today) and month_int > today.month:
        current_month_name = date(today.year, today.month, 1).strftime("%B")
        return f"For current academic year, month cannot be after {current_month_name}."
    return None

class AttendanceTenantMixin:
    permission_classes = [permissions.IsAuthenticated]

    def _required_permission_code(self):
        class_name = self.__class__.__name__.lower()
        if "import" in class_name or "downloadsample" in class_name:
            return "student_info.student_attendance_import.view"
        return "student_info.student_attendance.view"

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        user = request.user
        if user.school_id:
            mark_reported_absences(user.school_id)
        # NOTE: intentionally NOT `user.is_staff` — that's Django's generic staff
        # flag, not a school-specific permission grant, and let any is_staff=True
        # account skip the RBAC check regardless of assigned attendance permissions.
        if user.is_superuser or getattr(user, "is_school_admin", False):
            return
        code = self._required_permission_code()
        if code is None:
            return
        if not user_may(request, code):
            raise PermissionDenied("You do not have permission to perform this action.")

    def school_filter(self, request):
        return {"school_id": request.user.school_id}

class AbsenceReportListAPIView(AttendanceTenantMixin, APIView):
    """Absences that parents reported, today's and coming ones, for the whole school."""

    def get(self, request):
        return Response({"results": reports_for(request.user.school_id)})


class StudentAttendanceListCreateAPIView(AttendanceTenantMixin, APIView):
    def get(self, request):
        queryset = StudentAttendance.objects.select_related("student")
        if not request.user.school_id:
            return Response([])
        queryset = queryset.filter(school_id=request.user.school_id)

        params = request.query_params
        month_raw = params.get("month")
        year_raw = params.get("year")
        academic_year = params.get("academic_year")

        month_int = None
        if month_raw not in (None, ""):
            try:
                month_int = int(month_raw)
            except (TypeError, ValueError):
                return Response({"detail": "month must be numeric."}, status=status.HTTP_400_BAD_REQUEST)
            if month_int < 1 or month_int > 12:
                return Response({"detail": "month must be between 1 and 12."}, status=status.HTTP_400_BAD_REQUEST)
            month_rule_error = _validate_month_for_academic_year(month_int, academic_year)
            if month_rule_error:
                return Response({"detail": month_rule_error}, status=status.HTTP_400_BAD_REQUEST)

        if year_raw not in (None, ""):
            try:
                year_int = int(year_raw)
            except (TypeError, ValueError):
                return Response({"detail": "year must be numeric."}, status=status.HTTP_400_BAD_REQUEST)
            if year_int < 2000 or year_int > 2100:
                return Response({"detail": "year must be a valid 4-digit year."}, status=status.HTTP_400_BAD_REQUEST)

        filters = {}
        if params.get("class_id"):
            filters["class_id"] = params["class_id"]
        if params.get("section_id"):
            filters["section_id"] = params["section_id"]
        if params.get("student_id"):
            filters["student_id"] = params["student_id"]
        if params.get("date"):
            filters["attendance_date"] = params["date"]
        if params.get("month"):
            filters["attendance_date__month"] = params["month"]
        if params.get("year"):
            filters["attendance_date__year"] = params["year"]
        if params.get("academic_year_id"):
            filters["academic_year_id"] = params["academic_year_id"]
        if params.get("date_from"):
            filters["attendance_date__gte"] = params["date_from"]
        if params.get("date_to"):
            filters["attendance_date__lte"] = params["date_to"]

        if filters:
            queryset = queryset.filter(**filters)

        ordered_queryset = queryset.order_by("-attendance_date", "student_id")
        paginator = ApiPageNumberPagination()
        page = paginator.paginate_queryset(ordered_queryset, request)
        serializer = StudentAttendanceSerializer(page if page is not None else ordered_queryset, many=True)
        if page is not None:
            return paginator.get_paginated_response(serializer.data)
        return Response(serializer.data)

    def post(self, request):
        serializer = StudentAttendanceSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            serializer.save(school=request.user.school)
        except IntegrityError:
            return Response(
                {"detail": "Attendance already exists for this student on the selected date."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(serializer.data, status=status.HTTP_201_CREATED)

class StudentAttendanceRetrieveUpdateDeleteAPIView(AttendanceTenantMixin, APIView):
    def get_object(self, request, pk):
        queryset = StudentAttendance.objects.filter(school_id=request.user.school_id)
        return get_object_or_404(queryset, pk=pk)

    def get(self, request, pk):
        obj = self.get_object(request, pk)
        return Response(StudentAttendanceSerializer(obj).data)

    def put(self, request, pk):
        obj = self.get_object(request, pk)
        serializer = StudentAttendanceSerializer(obj, data=request.data)
        serializer.is_valid(raise_exception=True)
        serializer.save(school=request.user.school)
        return Response(serializer.data)

    def patch(self, request, pk):
        obj = self.get_object(request, pk)
        serializer = StudentAttendanceSerializer(obj, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save(school=request.user.school)
        return Response(serializer.data)

    def delete(self, request, pk):
        obj = self.get_object(request, pk)
        obj.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

class StudentAttendanceChatbotMarkAPIView(AttendanceTenantMixin, APIView):
    """
    Simplified upsert endpoint for chatbot call-logging.
    POST: { student_id, attendance_type (default A), notes, attendance_date (default today) }
    Creates or updates attendance record for a single student.
    Needs the same attendance permission as the attendance screen.
    """

    def post(self, request):
        from datetime import date as _date, datetime as _dt

        student_id = request.data.get("student_id")
        attendance_type = request.data.get("attendance_type", "A")
        notes = str(request.data.get("notes", ""))[:250]
        attendance_date_raw = request.data.get("attendance_date") or str(_date.today())

        if not student_id:
            return Response({"detail": "student_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        valid_types = [c[0] for c in ATTENDANCE_TYPE_CHOICES]
        if attendance_type not in valid_types:
            return Response(
                {"detail": f"attendance_type must be one of {valid_types}."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            attendance_date = _dt.strptime(str(attendance_date_raw), "%Y-%m-%d").date()
        except (ValueError, TypeError):
            return Response({"detail": "attendance_date must be YYYY-MM-DD."}, status=status.HTTP_400_BAD_REQUEST)

        if attendance_date > _date.today():
            return Response({"detail": "Cannot mark attendance for future dates."}, status=status.HTTP_400_BAD_REQUEST)

        school_filter = self.school_filter(request)
        try:
            student = Student.objects.select_related("current_class", "current_section", "school").get(
                id=student_id, **school_filter
            )
        except Student.DoesNotExist:
            return Response({"detail": "Student not found."}, status=status.HTTP_404_NOT_FOUND)

        # Superusers may have no school — use the student's own school as fallback
        school = getattr(request.user, "school", None) or student.school
        if school is None:
            return Response({"detail": "Cannot determine school for this user."}, status=status.HTTP_400_BAD_REQUEST)

        # Resolve active academic year (same logic as bulk store)
        academic_year = None
        school_id = school.id if school else getattr(request.user, "school_id", None)
        if school_id:
            academic_year = (
                AcademicYear.objects.filter(school_id=school_id, is_current=True).first()
                or AcademicYear.objects.filter(school_id=school_id).order_by("-start_date").first()
            )

        # A school-calendar holiday always wins over whatever type was requested.
        calendar_holiday = get_calendar_holiday(school_id, attendance_date)
        if calendar_holiday is not None:
            attendance_type = "H"
            notes = notes or "Holiday"

        obj, created = StudentAttendance.objects.update_or_create(
            school=school,
            student=student,
            attendance_date=attendance_date,
            academic_year=academic_year,
            defaults={
                "attendance_type": attendance_type,
                "notes": notes,
                "class_id": getattr(student, "current_class_id", None),
                "section_id": getattr(student, "current_section_id", None),
                "marked_by": request.user,
                "updated_by": request.user,
            },
        )

        return Response(
            {
                "id": obj.id,
                "student_id": student.id,
                "student_name": f"{student.first_name} {student.last_name}".strip(),
                "admission_no": student.admission_no,
                "attendance_type": obj.attendance_type,
                "attendance_date": str(obj.attendance_date),
                "notes": obj.notes,
                "class_name": student.current_class.name if student.current_class else "",
                "section_name": student.current_section.name if student.current_section else "",
                "created": created,
                "holiday_name": calendar_holiday.name if calendar_holiday else None,
            },
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


class StudentAttendanceIndexAPIView(AttendanceTenantMixin, APIView):
    """Parity with PHP index(): returns classes used in the criteria form."""

    def get(self, request):
        classes = Class.objects.filter(**self.school_filter(request)).order_by("numeric_order", "name")
        return Response([
            {"id": c.id, "class_name": c.name}
            for c in classes
        ])

class StudentSearchAPIView(AttendanceTenantMixin, APIView):
    """Parity with PHP studentSearch() with enhanced validation."""

    def post(self, request):
        req = StudentSearchRequestSerializer(data=request.data)
        req.is_valid(raise_exception=True)

        class_id = req.validated_data["class"]
        section_id = req.validated_data["section"]
        attendance_date = req.validated_data["attendance_date"]

        # Validate date is not in future
        from datetime import date as date_type
        if attendance_date > date_type.today():
            return Response(
                {"success": False, "message": "Attendance cannot be marked for future dates"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        include_legacy_payload = str(request.data.get("include_legacy_payload", "false")).lower() in {
            "1",
            "true",
            "yes",
        }

        first_section = Section.objects.filter(school_class_id=class_id).order_by("id").first()
        if first_section and first_section.id == section_id:
            section_filter = models.Q(current_section_id=section_id) | models.Q(current_section_id__isnull=True)
        else:
            section_filter = models.Q(current_section_id=section_id)

        students = list(
            Student.objects.filter(
            current_class_id=class_id,
            is_active=True,
            **self.school_filter(request),
            )
            .filter(section_filter)
            .order_by(*by_roll(), "id")
            .values("id", "admission_no", "first_name", "last_name", "roll_no")
        )

        attendance_type = ""

        # Query attendance by student_ids (not class/section) so records saved
        # without class_id/section_id are still found (backward-compatible).
        student_ids = [s["id"] for s in students]
        # Defensive against historical duplicate rows (academic_year=NULL bypasses
        # the unique constraint): order by -id so the dict-comprehension keeps
        # the most recently written row for each student.
        attendance_rows = {}
        for row in StudentAttendance.objects.filter(
            attendance_date=attendance_date,
            student_id__in=student_ids,
            **self.school_filter(request),
        ).order_by("-id"):
            if row.student_id not in attendance_rows:
                attendance_rows[row.student_id] = row

        table_students = []
        for student in students:
            sid = student["id"]
            att = attendance_rows.get(sid)
            if attendance_type == "" and att:
                attendance_type = att.attendance_type
            table_students.append(
                {
                    "id": sid,
                    "admission_no": student["admission_no"],
                    "first_name": student["first_name"],
                    "last_name": student["last_name"],
                    "roll_no": student["roll_no"],
                    "attendance_type": att.attendance_type if att else None,
                    "attendance_note": att.notes if att else "",
                    "arrival_time": att.arrival_time.strftime("%H:%M") if att and att.arrival_time else None,
                    "sign_in_time": att.sign_in_time.strftime("%H:%M") if att and att.sign_in_time else None,
                    "sign_out_time": att.sign_out_time.strftime("%H:%M") if att and att.sign_out_time else None,
                    "pickup_time": att.pickup_time.strftime("%H:%M") if att and att.pickup_time else None,
                    "pickup_by": att.pickup_by if att else "",
                    "lunch": att.lunch if att else False,
                }
            )

        calendar_holiday = get_calendar_holiday(request.user.school_id, attendance_date)
        response_data = {
            "date": attendance_date,
            "class_id": class_id,
            "section_id": section_id,
            "attendance_type": attendance_type,
            "students": table_students,
            "is_holiday": calendar_holiday is not None,
            "holiday_name": calendar_holiday.name if calendar_holiday else None,
        }

        # Optional backward-compatible payload for legacy clients.
        if include_legacy_payload:
            class_info = Class.objects.filter(id=class_id).first()
            section_info = Section.objects.filter(id=section_id).first()
            classes = Class.objects.filter(**self.school_filter(request)).order_by("numeric_order", "name")

            already_assigned_students = []
            new_students = []
            for student in students:
                sid = student["id"]
                att = attendance_rows.get(sid)
                if att:
                    already_assigned_students.append(
                        {
                            "id": att.id,
                            "student_id": att.student_id,
                            "attendance_type": att.attendance_type,
                            "notes": att.notes,
                            "lunch": att.lunch,
                        }
                    )
                else:
                    new_students.append(student)

            response_data.update(
                {
                    "classes": [{"id": c.id, "class_name": c.name} for c in classes],
                    "already_assigned_students": already_assigned_students,
                    "new_students": new_students,
                    "search_info": {
                        "class_name": class_info.name if class_info else "",
                        "section_name": section_info.name if section_info else "",
                        "date": attendance_date,
                    },
                }
            )

        return Response(response_data)

class StudentDaysOffAPIView(APIView):
    """Holidays and weekly offs for students. With class_id: for that class. Any signed-in user of the school may read it."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        first, last = asked_range(request)
        school_id = request.user.school_id
        classes = Class.objects.filter(school_id=school_id)
        class_id = request.query_params.get("class_id")
        if class_id:
            if not class_id.isdigit():
                return Response({"detail": "class_id must be a number."}, status=status.HTTP_400_BAD_REQUEST)
            offs = student_week_offs(school_id, get_object_or_404(classes, pk=class_id))
        else:
            offs = student_week_offs(school_id)
        levels, usual = class_week_offs(school_id)
        return Response({
            "days": {str(day): off for day, off in days_off(school_id, first, last, offs).items()},
            # Monday = 0, as levels may work on different days.
            "week_offs": {str(c.pk): sorted(levels.get(c.level, usual)) for c in classes},
        })


class StudentAttendanceStoreAPIView(AttendanceTenantMixin, APIView):
    """Parity with PHP studentAttendanceStore() with enhanced validation."""

    @staticmethod
    def _normalize_time(value):
        if value in (None, "", "—"):
            return None
        if hasattr(value, "hour") and hasattr(value, "minute"):
            return value
        if isinstance(value, str):
            text = value.strip()
            for fmt in ["%H:%M", "%H:%M:%S"]:
                try:
                    return datetime.strptime(text, fmt).time()
                except ValueError:
                    continue
        raise ValueError("Invalid time format. Use HH:MM.")

    def post(self, request):
        try:
            req = StudentAttendanceStoreRequestSerializer(data=request.data)
            req.is_valid(raise_exception=True)
            data = req.validated_data

            attendance_map = data.get("attendance") or data.get("attendance_type") or {}
            lunch_map = data.get("lunch") or {}
            arrival_time_map = data.get("arrival_time") or {}
            sign_in_time_map = data.get("sign_in_time") or {}
            sign_out_time_map = data.get("sign_out_time") or {}
            pickup_time_map = data.get("pickup_time") or {}
            pickup_by_map = data.get("pickup_by") or {}
            lock_attendance = data.get("lock_attendance", False)
            note_map_early = data.get("note") or data.get("attendance_note") or {}
            has_time_payload = any([arrival_time_map, sign_in_time_map, sign_out_time_map, pickup_time_map, pickup_by_map])
            has_note_payload = bool(note_map_early)

            if not attendance_map and not lunch_map and not has_time_payload and not has_note_payload:
                return Response(
                    {"success": False, "message": "Please provide attendance, lunch, time or note data"},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            attendance_ids = set(data.get("id", []))
            attendance_ids_str = {str(i) for i in attendance_ids}
            lunch_count = len([v for k, v in lunch_map.items() if str(k) in attendance_ids_str])
            status_count = len([v for k, v in attendance_map.items() if str(k) in attendance_ids_str])

            # Require full status coverage only for status submissions.
            if attendance_map and status_count != len(attendance_ids):
                return Response(
                    {"success": False, "message": "Please mark attendance for all students"},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            # Require full lunch coverage only for lunch-only submissions.
            if not attendance_map and lunch_map and lunch_count != len(attendance_ids):
                return Response(
                    {"success": False, "message": "Please mark lunch status for all students"},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            # Auto-detect a school-calendar holiday for this date so a teacher
            # doesn't have to remember to pass mark_holiday=True — an explicit
            # mark_holiday flag (e.g. a single-class school event) still wins.
            calendar_holiday = get_calendar_holiday(request.user.school_id, data.get("date"))
            is_calendar_holiday = calendar_holiday is not None

            school_scope = self.school_filter(request)
            student_scope = Student.objects.filter(id__in=attendance_ids, **school_scope)
            if data.get("class_id"):
                student_scope = student_scope.filter(current_class_id=data.get("class_id"))
            if data.get("section_id"):
                first_section = Section.objects.filter(school_class_id=data.get("class_id")).order_by("id").first() if data.get("class_id") else None
                if first_section and first_section.id == data.get("section_id"):
                    student_scope = student_scope.filter(
                        models.Q(current_section_id=data.get("section_id")) | models.Q(current_section_id__isnull=True)
                    )
                else:
                    student_scope = student_scope.filter(current_section_id=data.get("section_id"))

            students = list(student_scope.select_related("guardian"))
            if not students:
                return Response(
                    {"success": False, "message": "No students found for selected class and section"},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            student_map = {s.id: s for s in students}

            # Resolve a default academic_year for the school so the unique
            # constraint (school, academic_year, student, attendance_date) is
            # actually enforced. Without this, NULL academic_year sidesteps
            # SQL's uniqueness check and duplicate rows accumulate.
            from apps.core.models import AcademicYear as _AcademicYear
            default_academic_year_id = data.get("academic_year_id")
            if not default_academic_year_id and request.user.school_id:
                ay = (
                    _AcademicYear.objects
                    .filter(school_id=request.user.school_id, is_current=True)
                    .first()
                    or _AcademicYear.objects
                    .filter(school_id=request.user.school_id)
                    .order_by("-start_date")
                    .first()
                )
                default_academic_year_id = ay.id if ay else None

            note_map = data.get("note") or data.get("attendance_note") or {}

            # ── Performance: batch-fetch all existing attendance rows for this
            # (date, school) in ONE query instead of N per-student queries.
            # Build a dict keyed by student_id → latest record.
            existing_qs_all = (
                StudentAttendance.objects
                .filter(
                    student_id__in=attendance_ids,
                    attendance_date=data["date"],
                    **school_scope,
                )
                .order_by("student_id", "-id")  # latest first per student
            )
            existing_map: dict = {}
            for row in existing_qs_all:
                if row.student_id not in existing_map:
                    existing_map[row.student_id] = row

            # Check for locked rows before touching anything
            locked_students = [sid for sid, r in existing_map.items() if r.is_locked]
            if locked_students:
                return Response(
                    {"success": False, "message": "Cannot update locked attendance. Only admin can override."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            # Batch-delete ALL existing rows for these students on this date
            # (self-heals legacy duplicates that sneak past the NULL academic_year constraint)
            # and batch-insert fresh ones — all inside one transaction.
            with transaction.atomic():
                StudentAttendance.objects.filter(
                    student_id__in=attendance_ids,
                    attendance_date=data["date"],
                    **school_scope,
                ).delete()

                touched = 0
                for student_id in data["id"]:
                    if student_id not in student_map:
                        continue

                    existing_lunch = False
                    existing_type = None
                    existing_arrival_time = None
                    existing_sign_in_time = None
                    existing_sign_out_time = None
                    existing_pickup_time = None
                    existing_pickup_by = ""
                    existing_note = ""
                    # Use pre-fetched batch dict instead of per-student DB query
                    existing = existing_map.get(student_id)
                    if existing:
                        existing_lunch = existing.lunch
                        existing_type = existing.attendance_type
                        existing_arrival_time = existing.arrival_time
                        existing_sign_in_time = existing.sign_in_time
                        existing_sign_out_time = existing.sign_out_time
                        existing_pickup_time = existing.pickup_time
                        existing_pickup_by = existing.pickup_by or ""
                        existing_note = existing.notes or ""

                    attendance = StudentAttendance()
                    attendance.student_id = student_id
                    if data.get("mark_holiday") or is_calendar_holiday:
                        attendance.attendance_type = "H"
                        attendance.notes = "Holiday"
                    else:
                        raw_type = attendance_map.get(str(student_id))
                        if raw_type is None:
                            raw_type = attendance_map.get(student_id)
                        
                        if raw_type == "":
                            # An empty mark takes the child back to "not marked".
                            touched += 1
                            continue

                        # Validate attendance type
                        valid_types = ["P", "A", "L", "F", "H"]
                        if raw_type and raw_type not in valid_types:
                            return refuse({"success": False, "message": "Invalid attendance status"})
                        if raw_type:
                            attendance.attendance_type = raw_type
                        elif existing_type:
                            attendance.attendance_type = existing_type
                        else:
                            # Student not explicitly marked — skip creating a blank record
                            continue

                        raw_note = note_map.get(str(student_id))
                        if raw_note is None:
                            raw_note = note_map.get(student_id)
                        
                        # Keep previously stored reason when note is omitted in incremental updates.
                        note_text = existing_note if raw_note is None else (raw_note or "")
                        if len(note_text) > 1000:
                            return refuse({"success": False, "message": "Notes too long (max 1000 characters across all notes)"})
                        attendance.notes = note_text

                    raw_arrival = arrival_time_map.get(str(student_id), arrival_time_map.get(student_id))
                    raw_sign_in = sign_in_time_map.get(str(student_id), sign_in_time_map.get(student_id))
                    raw_sign_out = sign_out_time_map.get(str(student_id), sign_out_time_map.get(student_id))
                    raw_pickup = pickup_time_map.get(str(student_id), pickup_time_map.get(student_id))
                    raw_pickup_by = pickup_by_map.get(str(student_id), pickup_by_map.get(student_id))

                    try:
                        attendance.arrival_time = self._normalize_time(raw_arrival) if raw_arrival is not None else existing_arrival_time
                        attendance.sign_in_time = self._normalize_time(raw_sign_in) if raw_sign_in is not None else existing_sign_in_time
                        attendance.sign_out_time = self._normalize_time(raw_sign_out) if raw_sign_out is not None else existing_sign_out_time
                        attendance.pickup_time = self._normalize_time(raw_pickup) if raw_pickup is not None else existing_pickup_time
                    except ValueError as e:
                        return refuse({"success": False, "message": str(e)})

                    attendance.pickup_by = str(raw_pickup_by).strip() if raw_pickup_by is not None else existing_pickup_by

                    raw_lunch = lunch_map.get(str(student_id))
                    if raw_lunch is None:
                        raw_lunch = lunch_map.get(student_id)
                    attendance.lunch = bool(raw_lunch) if raw_lunch is not None else existing_lunch

                    attendance.attendance_date = data["date"]
                    attendance.school = request.user.school
                    attendance.academic_year_id = default_academic_year_id
                    attendance.class_id = data.get("class_id")
                    attendance.section_id = data.get("section_id")
                    attendance.marked_by = request.user
                    attendance.is_locked = lock_attendance
                    attendance.save()
                    touched += 1

                    if attendance_map and attendance.attendance_type == "P" and existing_type != "P":
                        student = student_map.get(student_id)
                        if student:
                            send_present_attendance_notifications(student, attendance.attendance_date)

                if not touched:
                    return refuse({"success": False, "message": "Mark attendance first, then add lunch, times or notes."})

            response_payload = {"success": True, "message": "Attendance saved successfully"}
            if calendar_holiday is not None:
                response_payload["holiday"] = {"name": calendar_holiday.name, "date": str(data["date"])}
                response_payload["message"] = f"{data['date']} is a holiday ({calendar_holiday.name}) — marked as Holiday."
            return Response(response_payload, status=status.HTTP_200_OK)
        except Exception as e:
            detail = getattr(e, "detail", None)
            if detail is not None:
                if isinstance(detail, dict):
                    first_message = "Validation failed"
                    for value in detail.values():
                        if isinstance(value, (list, tuple)) and value:
                            first_message = str(value[0])
                            break
                        if isinstance(value, str):
                            first_message = value
                            break
                    return Response(
                        {"success": False, "message": first_message, "field_errors": detail},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                return Response(
                    {"success": False, "message": str(detail)},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            return Response(
                {"success": False, "message": f"Failed to save attendance: {str(e)}"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

class StudentAttendanceHolidayAPIView(AttendanceTenantMixin, APIView):
    """Parity with PHP studentAttendanceHoliday()."""

    def post(self, request):
        class_id = request.data.get("class_id")
        section_id = request.data.get("section_id")
        attendance_date = request.data.get("attendance_date")
        purpose = request.data.get("purpose", "mark")

        students = Student.objects.filter(
            current_class_id=class_id,
            current_section_id=section_id,
            is_active=True,
            **self.school_filter(request),
        )

        if purpose == "mark":
            for student in students:
                existing = StudentAttendance.objects.filter(
                    student_id=student.id,
                    attendance_date=attendance_date,
                    **self.school_filter(request),
                ).first()
                if existing:
                    existing.delete()

                attendance = StudentAttendance(
                    attendance_type="H",
                    notes="Holiday",
                    attendance_date=attendance_date,
                    student_id=student.id,
                    school=request.user.school,
                    academic_year_id=request.data.get("academic_year_id"),
                    class_id=class_id,
                    section_id=section_id,
                )
                attendance.save()

        elif purpose == "unmark":
            for student in students:
                # Only remove the holiday placeholder — a plain student_id+date
                # filter here would also delete a real P/A/L mark already
                # recorded for that day if one exists.
                existing = StudentAttendance.objects.filter(
                    student_id=student.id,
                    attendance_date=attendance_date,
                    attendance_type="H",
                    **self.school_filter(request),
                ).first()
                if existing:
                    existing.delete()

        return Response({"status": "ok"}, status=status.HTTP_200_OK)

class StudentAttendanceMonthlyReportAPIView(AttendanceTenantMixin, APIView):
    def get(self, request):
        class_id = request.query_params.get("class_id")
        section_id = request.query_params.get("section_id")
        month = request.query_params.get("month")
        year = request.query_params.get("year")
        academic_year = request.query_params.get("academic_year")

        if not class_id or not section_id or not month or not year:
            return Response(
                {"detail": "class_id, section_id, month, year are required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            class_id_int = int(class_id)
            section_id_int = int(section_id)
            month_int = int(month)
            year_int = int(year)
        except (TypeError, ValueError):
            return Response(
                {"detail": "class_id, section_id, month, year must be numeric."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if month_int < 1 or month_int > 12:
            return Response(
                {"detail": "month must be between 1 and 12."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if year_int < 2000 or year_int > 2100:
            return Response(
                {"detail": "year must be a valid 4-digit year."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        month_rule_error = _validate_month_for_academic_year(month_int, academic_year)
        if month_rule_error:
            return Response({"detail": month_rule_error}, status=status.HTTP_400_BAD_REQUEST)

        records = (
            StudentAttendance.objects.filter(
                class_id=class_id_int,
                section_id=section_id_int,
                attendance_date__month=month_int,
                attendance_date__year=year_int,
                **self.school_filter(request),
            )
            .select_related("student")
            .order_by("student_id", "attendance_date")
        )

        grouped = defaultdict(lambda: {"P": 0, "A": 0, "L": 0, "F": 0, "H": 0, "name": "", "admission_no": ""})
        for rec in records:
            sid = rec.student_id
            grouped[sid]["name"] = f"{rec.student.first_name} {rec.student.last_name}".strip()
            grouped[sid]["admission_no"] = rec.student.admission_no
            grouped[sid][rec.attendance_type] = grouped[sid].get(rec.attendance_type, 0) + 1

        result = [
            {
                "student_id": sid,
                "admission_no": info["admission_no"],
                "name": info["name"],
                "present": info["P"],
                "absent": info["A"],
                "late": info["L"],
                "half_day": info["F"],
                "holiday": info["H"],
            }
            for sid, info in grouped.items()
        ]
        paginator = ApiPageNumberPagination()
        page = paginator.paginate_queryset(result, request)
        if page is not None:
            return paginator.get_paginated_response(page)
        return Response(result)

class StudentAttendanceImportAPIView(AttendanceTenantMixin, APIView):
    """Parity with PHP studentAttendanceImport() for criteria/form data."""

    def get(self, request):
        classes = Class.objects.filter(**self.school_filter(request)).order_by("numeric_order", "name")
        return Response(
            {
                "classes": [{"id": c.id, "class_name": c.name} for c in classes],
            }
        )

class StudentAttendanceDownloadSampleAPIView(AttendanceTenantMixin, APIView):
    """Parity with PHP downloadStudentAtendanceFile()."""
    
    # Allow any authenticated user to download sample (no special permission needed)
    def _required_permission_code(self):
        return None  # No permission code check for sample download

    def get(self, request):
        try:
            from openpyxl import Workbook
        except Exception:
            return Response({"detail": "openpyxl is required for sample export."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        workbook = Workbook()
        sheet = workbook.active
        sheet.title = "student_attendance_sheet"
        headers = [
            "admission_no",
            "attendance_date",
            "attendance_type",
            "note",
            "arrival_time",
            "sign_in_time",
            "sign_out_time",
            "pickup_time",
            "pickup_by",
            "lunch",
        ]
        sheet.append(headers)

        output = BytesIO()
        workbook.save(output)
        output.seek(0)

        response = HttpResponse(
            output.getvalue(),
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        response["Content-Disposition"] = 'attachment; filename="student_attendance_sheet.xlsx"'
        return response

class StudentAttendanceBulkStoreAPIView(AttendanceTenantMixin, APIView):
    """Parity with PHP studentAttendanceBulkStore()."""

    parser_classes = [MultiPartParser, FormParser]

    def _normalize_date(self, value):
        if value is None or value == "":
            return None
        if isinstance(value, date):
            return value
        if isinstance(value, datetime):
            return value.date()
        if isinstance(value, (int, float)):
            try:
                from openpyxl.utils.datetime import from_excel

                converted = from_excel(value)
                if isinstance(converted, datetime):
                    return converted.date()
                if isinstance(converted, date):
                    return converted
            except Exception:
                return None
        if isinstance(value, str):
            text = value.strip()
            for fmt in ["%Y-%m-%d", "%m/%d/%Y", "%d/%m/%Y", "%Y/%m/%d"]:
                try:
                    return datetime.strptime(text, fmt).date()
                except ValueError:
                    continue
        return None

    def post(self, request):
        attendance_date = request.data.get("attendance_date")
        class_id = request.data.get("class")
        section_id = request.data.get("section")
        uploaded_file = request.FILES.get("file")

        # Validation: Required fields
        if not attendance_date or not class_id or not section_id or not uploaded_file:
            return Response(
                {"detail": "attendance_date, file, class and section are required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Validation: File format
        ext = uploaded_file.name.split(".")[-1].lower() if "." in uploaded_file.name else ""
        if ext not in {"csv", "xlsx", "xls"}:
            return Response(
                {"detail": "The file must be a file of type: xlsx, csv or xls"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Validation: File size (5MB max)
        file_size_mb = uploaded_file.size / (1024 * 1024)
        if file_size_mb > 5:
            return Response(
                {"detail": f"File size exceeds 5MB limit (current: {file_size_mb:.2f}MB)"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Validation: Date format and range
        request_date = self._normalize_date(attendance_date)
        if not request_date:
            return Response({"detail": "Invalid attendance_date."}, status=status.HTTP_400_BAD_REQUEST)

        # Validation: Date not in future
        from datetime import date as date_type
        if request_date > date_type.today():
            return Response(
                {"detail": "Cannot import attendance for future dates."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        school_scope = self.school_filter(request)
        class_qs = Class.objects.filter(id=class_id, **school_scope)
        if not class_qs.exists():
            return Response({"detail": "Invalid class selected."}, status=status.HTTP_400_BAD_REQUEST)
        section_qs = Section.objects.filter(
            id=section_id, school_class_id=class_id, school_class__school_id=request.user.school_id
        )
        if not section_qs.exists():
            return Response({"detail": "Invalid section selected for class."}, status=status.HTTP_400_BAD_REQUEST)

        imported_rows = []
        errors: list[dict] = []
        row_number = 2  # Start from 2 (header is row 1)

        # Parse file
        if ext == "csv":
            try:
                content = uploaded_file.read().decode("utf-8", errors="ignore")
                reader = csv.DictReader(StringIO(content))
                for row in reader:
                    imported_rows.append((row_number, row))
                    row_number += 1
            except Exception as e:
                return Response(
                    {"detail": f"Failed to parse CSV file: {str(e)}"},
                    status=status.HTTP_400_BAD_REQUEST,
                )
        else:
            try:
                from openpyxl import load_workbook
            except Exception:
                return Response({"detail": "openpyxl is required for xlsx import."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

            try:
                workbook = load_workbook(uploaded_file, data_only=True)
                sheet = workbook.active
                rows = list(sheet.iter_rows(values_only=True))
                if not rows:
                    return Response({"detail": "File is empty."}, status=status.HTTP_400_BAD_REQUEST)

                headers = [str(h).strip() if h is not None else "" for h in rows[0]]
                header_map = {h: i for i, h in enumerate(headers)}

                for idx, row in enumerate(rows[1:], start=2):
                    row_dict = {}
                    for header, col_idx in header_map.items():
                        if col_idx < len(row):
                            row_dict[header] = row[col_idx]
                    imported_rows.append((idx, row_dict))
            except Exception as e:
                return Response(
                    {"detail": f"Failed to parse Excel file: {str(e)}"},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        school_filter = school_scope
        processed_count = 0
        failed_count = 0

        # A school-calendar holiday always wins, same as the other attendance
        # write paths — every row in this file gets forced to "H" regardless
        # of what the uploaded attendance_type column says.
        calendar_holiday = get_calendar_holiday(request.user.school_id, request_date)

        # Validate and process rows
        valid_attendance_types = ["P", "A", "L", "F", "H"]

        def normalize_time_for_import(raw_value):
            if raw_value in (None, "", "—"):
                return None
            if isinstance(raw_value, str):
                text = raw_value.strip()
            else:
                text = str(raw_value).strip()
            for fmt in ["%H:%M", "%H:%M:%S"]:
                try:
                    return datetime.strptime(text, fmt).time()
                except ValueError:
                    continue
            return "invalid"

        for row_num, row_data in imported_rows:
            row_errors = []
            admission_no = str(row_data.get("admission_no") or "").strip()
            attendance_type = str(row_data.get("attendance_type") or "").strip()
            note = str(row_data.get("note") or "").strip()
            arrival_time = normalize_time_for_import(row_data.get("arrival_time"))
            sign_in_time = normalize_time_for_import(row_data.get("sign_in_time"))
            sign_out_time = normalize_time_for_import(row_data.get("sign_out_time"))
            pickup_time = normalize_time_for_import(row_data.get("pickup_time"))
            pickup_by = str(row_data.get("pickup_by") or "").strip()
            lunch_text = str(row_data.get("lunch") or "").strip().lower()
            lunch_value = lunch_text in {"1", "true", "yes", "y", "t"}

            # Validate admission_no
            if not admission_no:
                row_errors.append({"field": "admission_no", "message": "Admission number is required"})

            # Validate attendance_type
            if attendance_type and attendance_type not in valid_attendance_types:
                row_errors.append({
                    "field": "attendance_type",
                    "message": "Invalid attendance type. Use one of P (Present), A (Absent), L (Late), F (Half Day), H (Holiday)."
                })

            # Validate note length
            if len(note) > 250:
                row_errors.append({"field": "note", "message": "Note cannot exceed 250 characters"})

            for field_name, value in [
                ("arrival_time", arrival_time),
                ("sign_in_time", sign_in_time),
                ("sign_out_time", sign_out_time),
                ("pickup_time", pickup_time),
            ]:
                if value == "invalid":
                    row_errors.append({"field": field_name, "message": "Invalid time format. Use HH:MM"})

            # A calendar holiday overrides whatever the file's attendance_type
            # column says, so run the cross-field check against the type that
            # will actually be saved.
            effective_type = "H" if calendar_holiday else attendance_type

            # Cross-field validation: time / pickup / lunch fields are not allowed
            # when the student is marked Absent (A) or Holiday (H).
            absent_like = effective_type in {"A", "H"}
            if absent_like:
                type_label = "Absent" if effective_type == "A" else "Holiday"
                disallowed_fields = [
                    ("sign_in_time", sign_in_time, sign_in_time not in (None, "invalid")),
                    ("sign_out_time", sign_out_time, sign_out_time not in (None, "invalid")),
                    ("arrival_time", arrival_time, arrival_time not in (None, "invalid")),
                    ("pickup_time", pickup_time, pickup_time not in (None, "invalid")),
                    ("pickup_by", pickup_by, bool(pickup_by)),
                    ("lunch", lunch_text, lunch_value),
                ]
                for field_name, _value, has_value in disallowed_fields:
                    if has_value:
                        row_errors.append({
                            "field": field_name,
                            "message": (
                                f"'{field_name}' is not allowed when attendance type is "
                                f"{type_label} ({attendance_type}). Clear this column or change "
                                f"the attendance type to P / L / F."
                            ),
                        })
                        # Report only the first conflicting field so the user can fix
                        # one issue at a time before re-uploading.
                        break

            if row_errors:
                for err in row_errors:
                    errors.append({
                        "row": row_num,
                        "field": err["field"],
                        "message": err["message"]
                    })
                failed_count += 1
                continue

            # Check student exists
            student = Student.objects.filter(admission_no=admission_no, **school_filter).first()
            if not student:
                errors.append({
                    "row": row_num,
                    "field": "admission_no",
                    "message": f"Admission number '{admission_no}' was not found in this school."
                })
                failed_count += 1
                continue

            # Ensure uploaded admission number belongs to the selected class and section.
            selected_class_id = int(class_id)
            selected_section_id = int(section_id)
            if student.current_class_id != selected_class_id or student.current_section_id != selected_section_id:
                errors.append({
                    "row": row_num,
                    "field": "admission_no",
                    "message": (
                        f"Admission number '{admission_no}' does not belong to the selected "
                        "class/section."
                    ),
                })
                failed_count += 1
                continue

            try:
                # Delete existing attendance for this student on the date
                StudentAttendance.objects.filter(
                    student_id=student.id,
                    attendance_date=request_date,
                    **school_filter,
                ).delete()

                # Create new attendance record
                attendance = StudentAttendance()
                attendance.student_id = student.id
                attendance.attendance_date = request_date
                attendance.attendance_type = effective_type or "P"
                attendance.notes = note or ("Holiday" if calendar_holiday else "")
                attendance.arrival_time = None if arrival_time == "invalid" else arrival_time
                attendance.sign_in_time = None if sign_in_time == "invalid" else sign_in_time
                attendance.sign_out_time = None if sign_out_time == "invalid" else sign_out_time
                attendance.pickup_time = None if pickup_time == "invalid" else pickup_time
                attendance.pickup_by = pickup_by
                attendance.lunch = lunch_value
                attendance.school = request.user.school
                attendance.academic_year_id = request.data.get("academic_year_id")
                attendance.class_id = class_id
                attendance.section_id = section_id
                attendance.save()

                processed_count += 1
            except Exception as e:
                errors.append({
                    "row": row_num,
                    "field": "system",
                    "message": f"Failed to save record: {str(e)[:100]}"
                })
                failed_count += 1

        # Determine response based on results
        if processed_count == 0 and failed_count > 0:
            # All failed
            return Response(
                {
                    "success": False,
                    "message": f"Failed to import any records. {failed_count} errors found.",
                    "data": {
                        "imported": 0,
                        "failed": failed_count,
                        "errors": errors[:50]  # Limit to first 50 errors
                    }
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        elif failed_count > 0:
            # Partial success
            message = f"{processed_count} records imported, {failed_count} failed"
            if calendar_holiday:
                message += f" — {request_date} is a holiday ({calendar_holiday.name}), all imported rows were marked Holiday"
            return Response(
                {
                    "success": True,
                    "message": message,
                    "data": {
                        "imported": processed_count,
                        "failed": failed_count,
                        "errors": errors[:50],  # Limit to first 50 errors
                        "holiday": {"name": calendar_holiday.name, "date": str(request_date)} if calendar_holiday else None,
                    }
                },
                status=status.HTTP_200_OK,
            )
        else:
            # Full success
            message = f"Successfully imported {processed_count} attendance records"
            if calendar_holiday:
                message += f" — {request_date} is a holiday ({calendar_holiday.name}), all rows were marked Holiday"
            return Response(
                {
                    "success": True,
                    "message": message,
                    "data": {
                        "imported": processed_count,
                        "failed": 0,
                        "errors": [],
                        "holiday": {"name": calendar_holiday.name, "date": str(request_date)} if calendar_holiday else None,
                    }
                },
                status=status.HTTP_200_OK,
            )

class ClassAttendanceSummaryAPIView(AttendanceTenantMixin, APIView):
    """Returns per-class attendance breakdown for a given date."""

    def get(self, request):
        from datetime import date as date_type
        date_str = request.query_params.get("date") or str(date_type.today())
        try:
            parsed_date = datetime.strptime(date_str, "%Y-%m-%d").date()
        except ValueError:
            return Response(
                {"success": False, "message": "Invalid date format. Use YYYY-MM-DD."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        school_filter = self.school_filter(request)

        # Per-class student totals — query directly from Student model using current_class FK
        student_counts = (
            Student.objects.filter(is_active=True, **school_filter)
            .exclude(current_class=None)
            .values("current_class_id")
            .annotate(count=Count("id"))
        )
        total_by_class: dict[int, int] = {row["current_class_id"]: row["count"] for row in student_counts}

        # Per-class attendance aggregates for the date — only count students
        # who are still active (so deactivated students don't push counts > total).
        # `signed_in` counts present rows that have a sign-in time. It is extra
        # information only: a child marked Present is present without it.
        active_student_ids = Student.objects.filter(is_active=True, **school_filter).values_list("id", flat=True)
        # Dedupe to the latest row per student per date — historical duplicate
        # rows (academic_year=NULL bypasses the unique constraint) would
        # otherwise inflate present/absent/late counts above class strength.
        latest_ids = (
            StudentAttendance.objects
            .filter(attendance_date=parsed_date, student_id__in=list(active_student_ids), **school_filter)
            .values("student_id")
            .annotate(latest_id=Max("id"))
            .values("latest_id")
        )
        rows = (
            StudentAttendance.objects
            .filter(id__in=latest_ids)
            .values("class_id")
            .annotate(
                present=Count(Case(When(attendance_type="P", then=1), output_field=IntegerField())),
                signed_in=Count(Case(
                    When(attendance_type="P", sign_in_time__isnull=False, then=1),
                    output_field=IntegerField(),
                )),
                absent=Count(Case(When(attendance_type="A", then=1), output_field=IntegerField())),
                half_day=Count(Case(When(attendance_type="F", then=1), output_field=IntegerField())),
                late=Count(Case(When(attendance_type="L", then=1), output_field=IntegerField())),
                holiday=Count(Case(When(attendance_type="H", then=1), output_field=IntegerField())),
            )
        )

        counts_by_class: dict[int, dict] = {}
        for row in rows:
            cid = row["class_id"]
            if cid is not None:
                counts_by_class[cid] = {
                    "present": row["present"] or 0,
                    "signed_in": row["signed_in"] or 0,
                    "absent": row["absent"] or 0,
                    "late": row["late"] or 0,
                    "half_day": row["half_day"] or 0,
                    "holiday": row["holiday"] or 0,
                }

        # Build result using union of both sets so all classes are represented
        all_class_ids = set(total_by_class.keys()) | set(counts_by_class.keys())
        result = []
        for cls_id in all_class_ids:
            total = total_by_class.get(cls_id, 0)
            c = counts_by_class.get(cls_id, {"present": 0, "signed_in": 0, "absent": 0, "late": 0, "half_day": 0, "holiday": 0})
            # Clamp to total to be defensive against stray duplicates.
            present = min(c["present"], total) if total else c["present"]
            signed_in = min(c["signed_in"], total) if total else c["signed_in"]
            absent = min(c["absent"], total) if total else c["absent"]
            late = min(c["late"], total) if total else c["late"]
            holiday = min(c["holiday"], total) if total else c["holiday"]
            # holiday days aren't "unmarked" — they were auto-marked by the school calendar.
            half_day = min(c["half_day"], total) if total else c["half_day"]
            marked = present + absent + late + half_day + holiday
            result.append({
                "class_id": cls_id,
                "total": total,
                "present": present,
                "signed_in": signed_in,
                "absent": absent,
                "late": late,
                "half_day": half_day,
                "holiday": holiday,
                "unmarked": max(0, total - marked),
                "pct": attended_percent(present, late, half_day, absent, digits=0) or 0,
            })

        return Response({"date": date_str, "classes": result})

class StudentAttendanceDailySummaryAPIView(AttendanceTenantMixin, APIView):
    """Returns aggregated attendance counts for a given date (school-wide)."""

    def get(self, request):
        from datetime import date as date_type
        date_str = request.query_params.get("date") or str(date_type.today())
        try:
            parsed_date = datetime.strptime(date_str, "%Y-%m-%d").date()
        except ValueError:
            return Response(
                {"success": False, "message": "Invalid date format. Use YYYY-MM-DD."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        school_filter = self.school_filter(request)

        total = Student.objects.filter(is_active=True, **school_filter).count()

        daily_queryset = StudentAttendance.objects.filter(
            attendance_date=parsed_date,
            **school_filter,
        )
        latest_ids = daily_queryset.values("student_id").annotate(latest_id=Max("id")).values("latest_id")

        latest_rows = StudentAttendance.objects.filter(id__in=latest_ids)

        counts = latest_rows.aggregate(
            present=Count(Case(When(attendance_type="P", then=1), output_field=IntegerField())),
            absent=Count(Case(When(attendance_type="A", then=1), output_field=IntegerField())),
            late=Count(Case(When(attendance_type="L", then=1), output_field=IntegerField())),
            half_day=Count(Case(When(attendance_type="F", then=1), output_field=IntegerField())),
            holiday=Count(Case(When(attendance_type="H", then=1), output_field=IntegerField())),
        )
        absent_with_reason = latest_rows.filter(attendance_type="A").exclude(notes__isnull=True).exclude(notes="").count()

        present = counts.get("present") or 0
        absent = counts.get("absent") or 0
        late = counts.get("late") or 0
        holiday = counts.get("holiday") or 0
        # holiday days aren't "unmarked" — they were auto-marked by the school calendar.
        half_day = counts.get("half_day") or 0
        marked = present + absent + late + half_day + holiday
        unmarked = max(0, total - marked)

        return Response({
            "date": date_str,
            "total_students": total,
            "present": present,
            "absent": absent,
            "holiday": holiday,
            "absent_with_reason": absent_with_reason,
            "late": late,
            "half_day": half_day,
            "unmarked": unmarked,
            "present_pct": attended_percent(present, late, half_day, absent, digits=0) or 0,
            # Since the year began, up to the day being looked at.
            "rte_at_risk": low_attendance_count(
                StudentAttendance.objects.filter(
                    student__is_active=True, attendance_date__lte=parsed_date, **school_filter, **this_year(request.user.school_id),
                ),
                "student_id",
            ),
        })


class StudentAttendanceDashboardAPIView(AttendanceTenantMixin, APIView):
    """Returns dashboard data for the home screen widget.
    
    Includes:
    - Today's attendance percentage and counts
    - Last 5 days trend
    - Teacher marking coverage
    - Last updated timestamp
    - Pending classes (optional)
    """

    def get(self, request):
        from datetime import date as date_type, timedelta
        
        date_str = request.query_params.get("date") or str(date_type.today())
        try:
            parsed_date = datetime.strptime(date_str, "%Y-%m-%d").date()
        except ValueError:
            return Response(
                {"success": False, "message": "Invalid date format. Use YYYY-MM-DD."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        school_filter = self.school_filter(request)

        # Get total active students
        total = Student.objects.filter(is_active=True, **school_filter).count()

        # Get today's attendance data
        daily_queryset = StudentAttendance.objects.filter(
            attendance_date=parsed_date,
            **school_filter,
        )
        latest_ids = daily_queryset.values("student_id").annotate(latest_id=Max("id")).values("latest_id")
        latest_rows = StudentAttendance.objects.filter(id__in=latest_ids)

        counts = latest_rows.aggregate(
            present=Count(Case(When(attendance_type="P", then=1), output_field=IntegerField())),
            absent=Count(Case(When(attendance_type="A", then=1), output_field=IntegerField())),
            late=Count(Case(When(attendance_type="L", then=1), output_field=IntegerField())),
            half_day=Count(Case(When(attendance_type="F", then=1), output_field=IntegerField())),
            leave=Count(Case(When(attendance_type="H", then=1), output_field=IntegerField())),
        )

        present = counts.get("present") or 0
        absent = counts.get("absent") or 0
        late = counts.get("late") or 0
        leave = counts.get("leave") or 0

        # Calculate percentage
        attendance_pct = attended_percent(present, late, counts.get("half_day"), absent) or 0

        # Last 5 days that were marked: Sundays and holidays have nothing to show
        trend = []
        marked_days = (
            StudentAttendance.objects.filter(attendance_date__lte=parsed_date, **school_filter)
            .exclude(attendance_type="H").order_by("-attendance_date")
            .values_list("attendance_date", flat=True).distinct()[:5]
        )
        for trend_date in reversed(list(marked_days)):
            trend_ids = (
                StudentAttendance.objects.filter(attendance_date=trend_date, **school_filter)
                .values("student_id").annotate(latest_id=Max("id")).values("latest_id")
            )
            trend_counts = StudentAttendance.objects.filter(id__in=trend_ids).aggregate(**count_types())
            trend.append(attended_percent(**trend_counts) or 0)

        # Get last marked time
        last_marked = latest_rows.filter(marked_at__isnull=False).order_by("-marked_at").first()
        last_updated = timezone.localtime(last_marked.marked_at).strftime("%I:%M %p") if last_marked else "—"

        # Count total teachers and marked teachers
        from apps.hr.models import Staff
        total_teachers = Staff.objects.filter(status="active", school_id=school_filter.get("school_id")).count() if school_filter.get("school_id") else Staff.objects.filter(status="active").count()
        
        # Count sections that have marked attendance (at least one student marked)
        marked_sections = (
            StudentAttendance.objects
            .filter(attendance_date=parsed_date, **school_filter)
            .values("section_id")
            .distinct()
            .count()
        )
        marked_teachers = min(marked_sections, total_teachers)  # Cap at total teachers

        # Get pending classes (sections without attendance marked)
        section_filter = {}
        if school_filter.get("school_id"):
            section_filter = {"school_class__school_id": school_filter.get("school_id")}
        
        all_sections = Section.objects.filter(**section_filter).values_list("id", "name")
        pending_classes = []
        for section_id, section_name in all_sections:
            has_attendance = StudentAttendance.objects.filter(
                section_id=section_id,
                attendance_date=parsed_date,
                **school_filter,
            ).exists()
            if not has_attendance:
                pending_classes.append({
                    "name": section_name or f"Section {section_id}",
                    "section_id": str(section_id),
                })

        return Response({
            "attendance_percentage": attendance_pct,
            "present": present,
            "absent": absent,
            "leave": leave,
            "late": late,
            "marked_teachers": marked_teachers,
            "total_teachers": total_teachers,
            "last_updated": last_updated,
            "trend": trend,
            "pending_classes": pending_classes,
        })


class StudentAttendanceExportAPIView(AttendanceTenantMixin, APIView):
    """Exports attendance rows in CSV/XLSX format.

    XLSX output follows the Attendance Report spec: two sheets (Details + Summary),
    styled header block, color-coded rows, autofilter, freeze panes, group separators,
    and conditional formatting on the summary sheet.
    """

    # Force a single passthrough renderer + ignore the `format` URL kwarg/query
    # param so a `?format=xlsx` from old clients does not break content negotiation
    # (DRF would otherwise 404 looking for an "xlsx" renderer).
    class _PassthroughRenderer(BaseRenderer):
        media_type = "*/*"
        format = "*"
        charset = None
        render_style = "binary"

        def render(self, data, accepted_media_type=None, renderer_context=None):
            return data

    renderer_classes = [_PassthroughRenderer]

    def perform_content_negotiation(self, request, force=False):
        renderer = self.renderer_classes[0]()
        return (renderer, renderer.media_type)

    def get(self, request):
        # Note: do NOT use `format` as the query-param name — DRF's content
        # negotiation interprets it and 404s when value is `xlsx`. Use `fmt`.
        format_type = (request.query_params.get("fmt") or request.query_params.get("format") or "csv").lower()
        class_id = request.query_params.get("class_id")
        section_id = request.query_params.get("section_id")
        month = request.query_params.get("month")
        year = request.query_params.get("year")
        academic_year = request.query_params.get("academic_year")
        date_value = request.query_params.get("date")
        date_from = request.query_params.get("date_from")
        date_to = request.query_params.get("date_to")

        if month not in (None, ""):
            try:
                month_int = int(month)
            except (TypeError, ValueError):
                return Response({"detail": "month must be numeric."}, status=status.HTTP_400_BAD_REQUEST)
            if month_int < 1 or month_int > 12:
                return Response({"detail": "month must be between 1 and 12."}, status=status.HTTP_400_BAD_REQUEST)
            month_rule_error = _validate_month_for_academic_year(month_int, academic_year)
            if month_rule_error:
                return Response({"detail": month_rule_error}, status=status.HTTP_400_BAD_REQUEST)

        if year not in (None, ""):
            try:
                year_int = int(year)
            except (TypeError, ValueError):
                return Response({"detail": "year must be numeric."}, status=status.HTTP_400_BAD_REQUEST)
            if year_int < 2000 or year_int > 2100:
                return Response({"detail": "year must be a valid 4-digit year."}, status=status.HTTP_400_BAD_REQUEST)

        queryset = StudentAttendance.objects.select_related("student").filter(**self.school_filter(request))
        if class_id:
            queryset = queryset.filter(class_id=class_id)
        if section_id:
            queryset = queryset.filter(section_id=section_id)
        if month:
            queryset = queryset.filter(attendance_date__month=month)
        if year:
            queryset = queryset.filter(attendance_date__year=year)
        if date_value:
            queryset = queryset.filter(attendance_date=date_value)
        if date_from:
            queryset = queryset.filter(attendance_date__gte=date_from)
        if date_to:
            queryset = queryset.filter(attendance_date__lte=date_to)

        if format_type == "xlsx":
            return self._export_xlsx(
                request, queryset,
                class_id=class_id, section_id=section_id,
                month=month, year=year,
                date_value=date_value, date_from=date_from, date_to=date_to,
            )

        # ---- CSV (legacy) ----
        rows = [
            [
                att.student.admission_no,
                f"{att.student.first_name} {att.student.last_name}".strip(),
                att.student.roll_no,
                str(att.attendance_date),
                att.attendance_type,
                att.notes,
                att.arrival_time.strftime("%H:%M") if att.arrival_time else "",
                att.sign_in_time.strftime("%H:%M") if att.sign_in_time else "",
                att.sign_out_time.strftime("%H:%M") if att.sign_out_time else "",
                att.pickup_time.strftime("%H:%M") if att.pickup_time else "",
                att.pickup_by,
                "Yes" if att.lunch else "No",
            ]
            for att in queryset.order_by("attendance_date", "student_id")
        ]
        headers = [
            "admission_no", "student_name", "roll_no", "attendance_date",
            "attendance_type", "note", "arrival_time", "sign_in_time",
            "sign_out_time", "pickup_time", "pickup_by", "lunch",
        ]
        output = StringIO()
        writer = csv.writer(output)
        writer.writerow(headers)
        writer.writerows(rows)
        # Prepend UTF-8 BOM so Excel detects the encoding and displays
        # non-ASCII names/notes correctly (otherwise they render as mojibake
        # / "unknown language" characters when opened on Windows).
        body = "\ufeff" + output.getvalue()
        response = HttpResponse(body.encode("utf-8"), content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = 'attachment; filename="student_attendance_export.csv"'
        return response

    # ------------------------------------------------------------------
    # XLSX builder (styled, two-sheet, per spec)
    # ------------------------------------------------------------------
    def _export_xlsx(self, request, queryset, *, class_id, section_id,
                     month, year, date_value, date_from, date_to):
        try:
            from openpyxl import Workbook
            from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
            from openpyxl.utils import get_column_letter
            from openpyxl.formatting.rule import ColorScaleRule
        except Exception:
            return Response(
                {"detail": "openpyxl is required for xlsx export."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        # ---- Resolve names ----
        rows_qs = list(
            queryset.select_related(None).select_related("student")
            .defer("student__medical_notes", "student__vaccinations", "student__documents_due")
            .order_by("attendance_date", "class_id", "section_id", "student_id")
        )

        class_ids = {r.class_id for r in rows_qs if r.class_id}
        section_ids = {r.section_id for r in rows_qs if r.section_id}
        # Fetch classes with numeric_order so we can sort correctly (Grade 1 < Grade 2 … < Grade 10)
        classes_qs = Class.objects.filter(id__in=class_ids)
        classes_map = {c.id: c.name for c in classes_qs}
        # Map class_id → numeric_order for proper sequential sorting
        class_order_map = {c.id: (c.numeric_order, c.name) for c in classes_qs}
        sections_map = {s.id: s.name for s in Section.objects.filter(id__in=section_ids)}

        # School name
        school_name = "School"
        try:
            from apps.tenancy.models import School
            sid = getattr(request.user, "school_id", None)
            if sid:
                sch = School.objects.filter(id=sid).first()
                if sch and getattr(sch, "name", None):
                    school_name = sch.name
        except Exception:
            pass

        # ---- Status helpers ----
        STATUS_MAP = {"P": "Present", "A": "Absent", "L": "Late", "F": "Half Day", "H": "Holiday"}

        def status_label(att):
            base = STATUS_MAP.get(att.attendance_type, att.attendance_type or "")
            # Derive "Early Sign-Out" for present rows where stay < 60 min
            if base == "Present" and att.sign_in_time and att.sign_out_time:
                try:
                    base_dt = datetime.combine(att.attendance_date, att.sign_in_time)
                    out_dt = datetime.combine(att.attendance_date, att.sign_out_time)
                    if (out_dt - base_dt).total_seconds() < 3600:
                        return "Early Sign-Out"
                except Exception:
                    pass
            return base

        # ---- Styles ----
        navy = "1A237E"
        header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
        title_font = Font(name="Calibri", size=16, bold=True, color="FFFFFF")
        subtitle_font = Font(name="Calibri", size=12, bold=True)
        meta_font = Font(name="Calibri", size=10, italic=True, color="424242")
        navy_fill = PatternFill("solid", fgColor=navy)
        center = Alignment(horizontal="center", vertical="center", wrap_text=True)
        left = Alignment(horizontal="left", vertical="center", wrap_text=True)
        right = Alignment(horizontal="right", vertical="center")
        thin = Side(style="thin", color="CFD8DC")
        border = Border(left=thin, right=thin, top=thin, bottom=thin)

        STATUS_STYLE = {
            "Present":        {"bg": "E8F5E9", "fg": "1B5E20"},
            "Absent":         {"bg": "FFEBEE", "fg": "B71C1C"},
            "Late":           {"bg": "FFF8E1", "fg": "E65100"},
            "Early Sign-Out": {"bg": "E3F2FD", "fg": "0D47A1"},
            "Half Day":       {"bg": "F3E5F5", "fg": "4A148C"},
            "Holiday":        {"bg": "ECEFF1", "fg": "37474F"},
        }
        group_fill = PatternFill("solid", fgColor="ECEFF1")
        group_font = Font(name="Calibri", size=10, bold=True, color="263238")

        # ---- Determine report metadata ----
        def fmt_month(d):
            return d.strftime("%B %Y") if d else ""

        if date_from and date_to:
            try:
                df = datetime.strptime(date_from, "%Y-%m-%d").date()
                dt = datetime.strptime(date_to, "%Y-%m-%d").date()
                if df.month == dt.month and df.year == dt.year:
                    title_period = fmt_month(df)
                else:
                    title_period = f"{df.strftime('%d %b %Y')} – {dt.strftime('%d %b %Y')}"
                file_period = f"{df.strftime('%d%b')}_{dt.strftime('%d%b_%Y')}"
            except Exception:
                title_period = f"{date_from} – {date_to}"
                file_period = f"{date_from}_{date_to}"
        elif month and year:
            try:
                d = date(int(year), int(month), 1)
                title_period = fmt_month(d)
                file_period = d.strftime("%B_%Y")
            except Exception:
                title_period = f"{month}/{year}"
                file_period = f"{month}_{year}"
        elif date_value:
            try:
                d = datetime.strptime(date_value, "%Y-%m-%d").date()
                title_period = d.strftime("%d %B %Y")
                file_period = d.strftime("%d%b_%Y")
            except Exception:
                title_period = date_value
                file_period = date_value
        elif rows_qs:
            d = rows_qs[0].attendance_date
            title_period = fmt_month(d)
            file_period = d.strftime("%B_%Y")
        else:
            today = date.today()
            title_period = fmt_month(today)
            file_period = today.strftime("%B_%Y")

        # Filter description
        if class_id and section_id:
            cls_name = classes_map.get(int(class_id), f"[ID: {class_id}]") if str(class_id).isdigit() else class_id
            sec_name = sections_map.get(int(section_id), f"[ID: {section_id}]") if str(section_id).isdigit() else section_id
            filter_label = f"Filter: Class: {cls_name} — Section: {sec_name}"
            file_filter = f"{cls_name}_{sec_name}".replace(" ", "")
        elif class_id:
            cls_name = classes_map.get(int(class_id), f"[ID: {class_id}]") if str(class_id).isdigit() else class_id
            filter_label = f"Filter: Class: {cls_name}"
            file_filter = str(cls_name).replace(" ", "")
        elif section_id:
            sec_name = sections_map.get(int(section_id), f"[ID: {section_id}]") if str(section_id).isdigit() else section_id
            filter_label = f"Filter: Section: {sec_name}"
            file_filter = f"Section{sec_name}".replace(" ", "")
        else:
            filter_label = "Filter: All Classes"
            file_filter = "All_Classes"

        # Academic year — derive from earliest year in data (Apr–Mar). Fall back to current year.
        if rows_qs:
            sample_year = rows_qs[0].attendance_date.year
            sample_month = rows_qs[0].attendance_date.month
        else:
            sample_year = date.today().year
            sample_month = date.today().month
        ay_start = sample_year if sample_month >= 4 else sample_year - 1
        academic_year = f"{ay_start}–{ay_start + 1}"

        # ---- Build workbook ----
        wb = Workbook()
        ws = wb.active
        ws.title = "Attendance Details"

        columns = [
            ("S.No", 6),
            ("Date", 14),
            ("Day", 12),
            ("Academic Year", 14),
            ("Month", 12),
            ("Class", 16),
            ("Section", 14),
            ("Student ID", 12),
            ("Student Name", 24),
            ("Status", 16),
            ("Sign-In Time", 13),
            ("Sign-Out Time", 13),
            ("Remarks / Reason", 32),
        ]
        last_col = len(columns)
        last_col_letter = get_column_letter(last_col)

        # ---- Header block (rows 1-4) ----
        ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=last_col)
        c = ws.cell(row=1, column=1, value=school_name)
        c.font = title_font
        c.fill = navy_fill
        c.alignment = center
        ws.row_dimensions[1].height = 32

        ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=last_col)
        c = ws.cell(row=2, column=1, value=f"Attendance Report — {title_period}")
        c.font = subtitle_font
        c.alignment = center
        ws.row_dimensions[2].height = 22

        ws.merge_cells(start_row=3, start_column=1, end_row=3, end_column=last_col)
        c = ws.cell(row=3, column=1, value=f"Academic Year: {academic_year}")
        c.font = meta_font
        c.alignment = center

        ws.merge_cells(start_row=4, start_column=1, end_row=4, end_column=last_col)
        c = ws.cell(row=4, column=1, value=filter_label)
        c.font = meta_font
        c.alignment = center

        # Row 5 blank separator
        header_row_idx = 6

        # Column widths
        for i, (_, w) in enumerate(columns, start=1):
            ws.column_dimensions[get_column_letter(i)].width = max(w, 10)

        # ---- Column header row ----
        for i, (h, _) in enumerate(columns, start=1):
            cell = ws.cell(row=header_row_idx, column=i, value=h)
            cell.font = header_font
            cell.fill = navy_fill
            cell.alignment = center
            cell.border = border
        ws.row_dimensions[header_row_idx].height = 28

        # ---- Build data rows, grouped by class/section when multi-class ----
        # Sort: Class (numeric_order) → Section name → Date ascending → Student Name
        def sort_key(att):
            cls_order, cls_name = class_order_map.get(att.class_id or 0, (9999, ""))
            sec_name = sections_map.get(att.section_id or 0, "")
            name = (
                f"{att.student.first_name} {att.student.last_name}".strip().lower()
                if att.student else ""
            )
            return (cls_order, cls_name, sec_name, att.attendance_date.toordinal(), name)
        rows_sorted = sorted(rows_qs, key=sort_key)

        unique_classes = {r.class_id for r in rows_sorted}
        multi_class = len(unique_classes) > 1

        current_row = header_row_idx + 1
        sno = 0
        # Group buckets for separator headers
        looks = {}
        from itertools import groupby
        def group_keyer(att):
            return (att.class_id, att.section_id)

        for group_key, group_iter in groupby(rows_sorted, key=group_keyer):
            group_list = list(group_iter)
            if multi_class:
                cls_n = classes_map.get(group_key[0] or 0, f"[ID: {group_key[0]}]")
                sec_n = sections_map.get(group_key[1] or 0, f"[ID: {group_key[1]}]")
                # Count distinct students (not record count) for a meaningful label
                distinct_students = len({a.student_id for a in group_list})
                school_days = len({a.attendance_date for a in group_list})
                pres = sum(1 for a in group_list if a.attendance_type in ("P", "L"))
                absn = sum(1 for a in group_list if a.attendance_type == "A")
                latn = sum(1 for a in group_list if a.attendance_type == "L")
                att_pct = round((pres / len(group_list)) * 100) if group_list else 0
                group_label = (
                    f"  {cls_n}  —  Section {sec_n}  |  "
                    f"{distinct_students} students  |  {school_days} school day(s)  |  "
                    f"Present: {pres}  Absent: {absn}  Late: {latn}  |  Avg: {att_pct}%"
                )
                ws.merge_cells(start_row=current_row, start_column=1, end_row=current_row, end_column=last_col)
                gc = ws.cell(row=current_row, column=1, value=group_label)
                gc.fill = group_fill
                gc.font = group_font
                gc.alignment = left
                ws.row_dimensions[current_row].height = 22
                current_row += 1

            for att in group_list:
                sno += 1
                full_name = (
                    f"{att.student.first_name} {att.student.last_name}".strip()
                    if att.student else f"[ID: {att.student_id}]"
                )
                if not full_name:
                    full_name = f"[ID: {att.student_id}]"
                status_text = status_label(att)
                style = STATUS_STYLE.get(status_text)

                cls_n = classes_map.get(att.class_id or 0, f"[ID: {att.class_id}]" if att.class_id else "")
                sec_n = sections_map.get(att.section_id or 0, f"[ID: {att.section_id}]" if att.section_id else "")

                values = [
                    sno,
                    att.attendance_date,
                    att.attendance_date.strftime("%A"),
                    academic_year,
                    att.attendance_date.strftime("%B"),
                    cls_n,
                    sec_n,
                    att.student.admission_no if att.student else att.student_id,
                    full_name,
                    status_text,
                    att.sign_in_time.strftime("%H:%M") if att.sign_in_time else "",
                    att.sign_out_time.strftime("%H:%M") if att.sign_out_time else "",
                    att.notes or "",
                ]
                for i, val in enumerate(values, start=1):
                    cell = ws.cell(row=current_row, column=i, value=val)
                    # A year of attendance is over a million cells; each look is worked out once.
                    look = looks.get((i, status_text))
                    if look is not None:
                        cell._style = look
                        continue
                    cell.border = border
                    if i == 2:  # Date column
                        cell.number_format = "DD MMM YYYY"
                        cell.alignment = center
                    elif i in (1, 3, 4, 5, 7, 10, 11, 12):
                        cell.alignment = center
                    elif i == 8:
                        cell.alignment = right
                    else:
                        cell.alignment = left
                    if style:
                        cell.fill = PatternFill("solid", fgColor=style["bg"])
                        cell.font = Font(name="Calibri", size=10, color=style["fg"])
                    looks[(i, status_text)] = cell._style
                current_row += 1

        # AutoFilter + freeze panes — freeze header rows only (not columns) so
        # users can freely scroll right without losing context.
        if current_row > header_row_idx + 1:
            ws.auto_filter.ref = f"A{header_row_idx}:{last_col_letter}{current_row - 1}"
        ws.freeze_panes = f"A{header_row_idx + 1}"  # freeze just the header rows

        # ---- Sheet 2: Summary ----
        ws2 = wb.create_sheet("Summary")
        sum_cols = [
            ("Class", 18), ("Section", 14), ("Total Students", 14),
            ("Present", 10), ("Absent", 10), ("Late", 10),
            ("Early Sign-Out", 14), ("Attendance %", 14),
        ]
        for i, (_, w) in enumerate(sum_cols, start=1):
            ws2.column_dimensions[get_column_letter(i)].width = w

        # Title row
        ws2.merge_cells(start_row=1, start_column=1, end_row=1, end_column=len(sum_cols))
        tc = ws2.cell(row=1, column=1, value=f"{school_name} — Attendance Summary ({title_period})")
        tc.font = title_font
        tc.fill = navy_fill
        tc.alignment = center
        ws2.row_dimensions[1].height = 30

        # Header row
        for i, (h, _) in enumerate(sum_cols, start=1):
            cell = ws2.cell(row=3, column=i, value=h)
            cell.font = header_font
            cell.fill = navy_fill
            cell.alignment = center
            cell.border = border
        ws2.row_dimensions[3].height = 26

        # Aggregate
        from collections import defaultdict as _dd
        bucket = _dd(lambda: {"students": set(), "P": 0, "A": 0, "L": 0, "ESO": 0})
        for att in rows_sorted:
            key = (att.class_id, att.section_id)
            b = bucket[key]
            b["students"].add(att.student_id)
            stext = status_label(att)
            if stext == "Early Sign-Out":
                b["ESO"] += 1
                b["P"] += 1  # still counted as present for attendance %
            elif att.attendance_type == "P":
                b["P"] += 1
            elif att.attendance_type == "A":
                b["A"] += 1
            elif att.attendance_type == "L":
                b["L"] += 1

        sum_row = 4
        sorted_keys = sorted(
            bucket.keys(),
            key=lambda k: (
                class_order_map.get(k[0] or 0, (9999, ""))[0],
                class_order_map.get(k[0] or 0, (9999, ""))[1],
                sections_map.get(k[1] or 0, ""),
            ),
        )
        tot_students = tot_p = tot_a = tot_l = tot_eso = 0
        for k in sorted_keys:
            b = bucket[k]
            cls_n = classes_map.get(k[0] or 0, f"[ID: {k[0]}]" if k[0] else "—")
            sec_n = sections_map.get(k[1] or 0, f"[ID: {k[1]}]" if k[1] else "—")
            total = len(b["students"])
            pct = round(((b["P"] + b["L"]) / total) * 100, 1) if total else 0.0
            row_vals = [cls_n, sec_n, total, b["P"], b["A"], b["L"], b["ESO"], pct / 100.0]
            for i, v in enumerate(row_vals, start=1):
                cell = ws2.cell(row=sum_row, column=i, value=v)
                cell.border = border
                if i == 8:
                    cell.number_format = "0.0%"
                    cell.alignment = right
                elif i in (3, 4, 5, 6, 7):
                    cell.alignment = right
                else:
                    cell.alignment = left
            tot_students += total
            tot_p += b["P"]
            tot_a += b["A"]
            tot_l += b["L"]
            tot_eso += b["ESO"]
            sum_row += 1

        # Totals row
        tot_pct = round(((tot_p + tot_l) / tot_students) * 100, 1) if tot_students else 0.0
        totals = ["TOTAL", "", tot_students, tot_p, tot_a, tot_l, tot_eso, tot_pct / 100.0]
        for i, v in enumerate(totals, start=1):
            cell = ws2.cell(row=sum_row, column=i, value=v)
            cell.font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
            cell.fill = navy_fill
            cell.border = border
            if i == 8:
                cell.number_format = "0.0%"
                cell.alignment = right
            elif i in (3, 4, 5, 6, 7):
                cell.alignment = right
            else:
                cell.alignment = left

        # Conditional 3-color scale on Attendance % column (H4..H{sum_row-1})
        if sum_row > 4:
            rule = ColorScaleRule(
                start_type="num", start_value=0, start_color="FFCDD2",
                mid_type="num", mid_value=0.85, mid_color="FFF9C4",
                end_type="num", end_value=1, end_color="C8E6C9",
            )
            ws2.conditional_formatting.add(f"H4:H{sum_row - 1}", rule)
            ws2.auto_filter.ref = f"A3:H{sum_row - 1}"
        ws2.freeze_panes = "A4"

        # ---- Filename ----
        filename = f"Attendance_{file_filter}_{file_period}.xlsx"

        output = BytesIO()
        wb.save(output)
        output.seek(0)
        response = HttpResponse(
            output.getvalue(),
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        response["Content-Disposition"] = f'attachment; filename="{filename}"'
        return response

class StudentAttendanceReportInsightsAPIView(AttendanceTenantMixin, APIView):
    """Weekly and reason insights used by richer attendance reports."""

    def get(self, request):
        class_id = request.query_params.get("class_id")
        section_id = request.query_params.get("section_id")
        month = request.query_params.get("month")
        year = request.query_params.get("year")
        academic_year = request.query_params.get("academic_year")
        if not month or not year:
            return Response({"detail": "month and year are required."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            month_int = int(month)
            year_int = int(year)
        except (TypeError, ValueError):
            return Response({"detail": "month and year must be numeric."}, status=status.HTTP_400_BAD_REQUEST)

        if month_int < 1 or month_int > 12:
            return Response({"detail": "month must be between 1 and 12."}, status=status.HTTP_400_BAD_REQUEST)

        if year_int < 2000 or year_int > 2100:
            return Response({"detail": "year must be a valid 4-digit year."}, status=status.HTTP_400_BAD_REQUEST)

        month_rule_error = _validate_month_for_academic_year(month_int, academic_year)
        if month_rule_error:
            return Response({"detail": month_rule_error}, status=status.HTTP_400_BAD_REQUEST)

        queryset = StudentAttendance.objects.filter(
            attendance_date__month=month_int,
            attendance_date__year=year_int,
            **self.school_filter(request),
        )
        if class_id:
            queryset = queryset.filter(class_id=class_id)
        if section_id:
            queryset = queryset.filter(section_id=section_id)

        weekly = defaultdict(lambda: {"present": 0, "absent": 0, "late": 0, "half_day": 0})
        for att in queryset:
            # Use Sun-Sat calendar week to match the frontend's getWeekRanges() logic.
            # Find the Sunday that starts this week, then count how many full Sun-Sat
            # blocks from the 1st of the month have passed.
            day = att.attendance_date.day
            dow = att.attendance_date.weekday()  # Mon=0 … Sun=6
            # Convert to Sun=0 … Sat=6
            dow_sun = (dow + 1) % 7
            # Day of the Sunday that started this week (may be < 1 if month starts mid-week)
            week_start_day = day - dow_sun
            # Find what day-of-month the first occurrence of that weekday-Sunday is
            first_of_month_dow_sun = (att.attendance_date.replace(day=1).weekday() + 1) % 7
            # Week index = how many Sunday starts have passed since start of month
            # first week starts at day (1 - first_of_month_dow_sun) which may be ≤ 0
            first_week_sunday = 1 - first_of_month_dow_sun  # may be ≤ 0 (previous month)
            week = ((week_start_day - first_week_sunday) // 7) + 1
            if att.attendance_type == "P":
                weekly[week]["present"] += 1
            elif att.attendance_type == "A":
                weekly[week]["absent"] += 1
            elif att.attendance_type == "L":
                weekly[week]["late"] += 1
            elif att.attendance_type == "F":
                weekly[week]["half_day"] += 1

        reason_rows = queryset.filter(attendance_type="A").exclude(notes="").values("notes").annotate(count=Count("id")).order_by("-count")[:10]
        late_rows = queryset.filter(attendance_type="L").exclude(notes="").values("notes").annotate(count=Count("id")).order_by("-count")[:10]

        weekly_result = []
        for week in sorted(weekly.keys()):
            data = weekly[week]
            weekly_result.append(
                {
                    "week": week,
                    "present": data["present"],
                    "absent": data["absent"],
                    "late": data["late"],
                    "present_pct": attended_percent(**data, digits=2) or 0,
                }
            )

        return Response(
            {
                "weekly": weekly_result,
                "top_absent_reasons": [{"reason": r["notes"], "count": r["count"]} for r in reason_rows],
                "top_late_reasons": [{"reason": r["notes"], "count": r["count"]} for r in late_rows],
            }
        )
