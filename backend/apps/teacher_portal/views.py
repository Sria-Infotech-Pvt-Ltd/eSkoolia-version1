"""
Teacher Portal API views.
Views: TeacherMeView, TeacherTimetableView, MyClassesView, StudentListView,
       TeacherAttendanceFetchView, TeacherAttendanceStoreView

Data-scope rule enforced in every view:
  user = request.user
  All querysets filtered by school=user.school AND assignment scope from utils.py.
  Never trust URL params for class/section access — always assert via utils.

Sprint 0: TeacherMeView — verified routing + data scope foundation.
Sprint 2: TeacherTimetableView — weekly timetable.
Sprint 3: MyClassesView, StudentListView — class list + student roster.
Sprint 5: TeacherAttendanceFetchView, TeacherAttendanceStoreView — attendance marking.
"""

from datetime import date as date_type, datetime

from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework import status as http_status
from rest_framework.exceptions import ParseError
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.core.refusals import refuse
from apps.students.roll_order import by_roll
from apps.users.authentication import SchoolJWTAuthentication as JWTAuthentication

from apps.attendance.holiday_utils import get_calendar_holiday
from apps.attendance.reasons import student_reason

from .permissions import IsTeacherPortalUser
from .utils import (
    assert_can_create_homework,
    build_my_classes,
    build_pending_items,
    build_student_credentials,
    build_student_profile,
    build_student_results,
    build_students_list,
    build_subject_scope_q,
    build_teaching_summary,
    build_todays_periods,
    build_weekly_timetable,
    get_current_academic_year,
    may_manage_logins,
)


class TeacherMeView(APIView):
    """
    GET /api/v1/teacher/me/

    Returns the authenticated teacher's full profile:
      - Personal details (name, photo, designation, department)
      - class_teacher_for: the section they are class teacher of (or null)
      - subject_assignments: all subjects they teach, grouped by subject,
        with (class, section, student_count) per assignment
      - pending_items: counts the frontend uses for notification chips

    The frontend uses subject_assignments to dynamically compute the
    home screen layout:
      - 1 subject across many classes → group by class grade
      - Multiple subjects → group by subject
      - class_teacher_for present → pin class teacher card at top

    No hardcoded layout logic. The portal adapts automatically when
    the school admin changes class or subject assignments.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request):
        user = request.user

        # Fetch staff with department and designation in one query
        from apps.hr.models import Staff
        try:
            staff = Staff.objects.select_related(
                'department', 'designation', 'school'
            ).get(user=user)
        except Staff.DoesNotExist:
            return Response(
                {"detail": "Staff profile not found. Contact your administrator."},
                status=404
            )

        # Build teaching summary using utils — this is the scope-aware data
        summary = build_teaching_summary(user)

        # Today's periods from ClassRoutineSlot
        todays_periods = build_todays_periods(user)

        pending_items = {
            **build_pending_items(user),
            'attendance_pending': bool(summary['class_teacher_for']),
        }

        # Safe photo URL — only if file actually exists
        photo_url = None
        if staff.staff_photo:
            try:
                photo_url = request.build_absolute_uri(staff.staff_photo.url)
            except Exception:
                photo_url = None

        return Response({
            'staff_id': staff.staff_no,
            'name': f"{staff.first_name} {staff.last_name}".strip(),
            'first_name': staff.first_name,
            'last_name': staff.last_name,
            'email': staff.email,
            'phone': staff.phone,
            'designation': staff.designation.name if staff.designation else '',
            'designation_id': staff.designation_id,
            'department': staff.department.name if staff.department else '',
            'department_id': staff.department_id,
            'photo_url': photo_url,

            # Class teacher assignment (null if subject-only teacher)
            'class_teacher_for': summary['class_teacher_for'],

            # All subject+class+section assignments — used to build the portal layout
            'subject_assignments': summary['subject_assignments'],

            # Today's timetable slots — used by TeacherDayPlanner widget
            'todays_periods': todays_periods,

            # Notification chips on the home screen
            'pending_items': pending_items,
        })


class TeacherTimetableView(APIView):
    """
    GET /api/v1/teacher/timetable/

    Returns the teacher's weekly timetable from ClassRoutineSlot,
    scoped to request.user only. Grouped by day (Mon–Sat).
    Includes KPI counts for the timetable screen header cards.

    Scope-enforced: teacher only sees their own slots.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request):
        timetable = build_weekly_timetable(request.user)
        return Response(timetable)


class MyClassesView(APIView):
    """
    GET /api/v1/teacher/my-classes/

    Returns all class+section pairs assigned to the requesting teacher —
    either as class teacher or as a subject teacher. Deduplicated and
    ordered by grade.

    Scope-safe by construction: queries only from the requesting user's
    own assignment records. No URL params — no injection possible.

    Response shape:
      [
        {
          class_id, class_name, section_id, section_name,
          is_class_teacher, subjects[], student_count
        },
        ...
      ]
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request):
        classes = build_my_classes(request.user)
        return Response(classes)


class StudentListView(APIView):
    """
    GET /api/v1/teacher/students/?class_id=<int>&section_id=<int>

    Returns the student roster for a specific class+section.

    Data-scope enforced:
      - 400 if class_id or section_id params are missing or non-integer
      - 403 if the teacher has no assignment in the requested class+section
        (raised inside build_students_list → assert_can_view_class)

    Response shape:
      [
        {
          id, student_id, name, roll_no, admission_no, gender,
          photo_url, attendance_pct, avg_score
        },
        ...
      ]

    attendance_pct and avg_score are placeholders (null) until
    Sprint 5 (Attendance) and Sprint 6 (Results) are built.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request):
        # Validate required params
        try:
            class_id   = int(request.query_params['class_id'])
            section_id = int(request.query_params['section_id'])
        except (KeyError, ValueError, TypeError):
            raise ParseError("Both class_id and section_id are required integer query params.")

        students = build_students_list(request.user, class_id, section_id)
        return Response(students)


class StudentProfileView(APIView):
    """
    GET /api/v1/teacher/students/<int:pk>/

    Returns a permission-scoped student profile.

    sections_available[] tells the frontend exactly which tabs to render.
    It is built server-side from the requesting teacher's live permission
    codes — not from a role name and not from any client-supplied value.

    Data-scope:
      - 404 if the student does not exist or is inactive/deleted.
      - 403 if the student is not in any class+section assigned to this teacher.

    Per-section data:
      overview     — always returned (basic demographics + guardian)
      academic     — exam marks (requires results.view)
      attendance   — last 90 days (requires attendance.view)
      behaviour    — incident history (requires behaviour.view)
      homework     — placeholder [] (Sprint 6)
      communication — placeholder [] (Sprint 7)
      notes        — placeholder null

    Sprint 4: read-only data for all tabs.
    edit_allowed per tab (attendance.manage, results.manage) is gated in
    the frontend via the same usePermissions().can() hook.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request, pk: int):
        profile = build_student_profile(request.user, pk)
        return Response(profile)


# ── Sprint 5: Credentials ────────────────────────────────────────────────────

class StudentCredentialsView(APIView):
    """
    GET /api/v1/teacher/students/<pk>/credentials/

    Returns portal account info (username, active status, last login) for:
      - The student themselves
      - Their guardian (parent portal account)

    Scope: teacher must be assigned to the student's class+section.
    Permission: students.view
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request, pk: int):
        data = build_student_credentials(request.user, pk)
        return Response(data)


class StudentResetPasswordView(APIView):
    """
    POST /api/v1/teacher/students/<pk>/reset-portal-password/

    Resets the portal password for a student or their guardian.

    Body: { target: "student" | "parent" }

    Generates a random 10-char password, sets must_change_password=True,
    and returns the new password once so the teacher can share it.

    For a teacher of the class who also manages logins.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def post(self, request, pk: int):
        from apps.students.models import Student
        from apps.users.passwords import check_may_manage, set_temporary_password
        from rest_framework.exceptions import NotFound, PermissionDenied as DRFPermissionDenied

        user = request.user
        if not may_manage_logins(user):
            raise DRFPermissionDenied("The office manages the logins. Please ask them to reset it.")

        school = getattr(user, 'school', None)
        try:
            student = Student.objects.select_related(
                'user', 'guardian', 'guardian__user'
            ).get(pk=pk, school=school, is_active=True, is_deleted=False)
        except Student.DoesNotExist:
            raise NotFound("Student not found.")

        target = request.data.get('target', 'student')

        if target == 'parent':
            guardian = student.guardian
            if not guardian or not guardian.user:
                return Response(
                    {'detail': 'Parent has no portal account.'},
                    status=http_status.HTTP_400_BAD_REQUEST,
                )
            target_user = guardian.user
        else:
            if not student.user:
                return Response(
                    {'detail': 'Student has no portal account.'},
                    status=http_status.HTTP_400_BAD_REQUEST,
                )
            target_user = student.user

        check_may_manage(user, target_user)  # a parent may also be an admin of the school
        new_password = set_temporary_password(target_user)

        return Response({
            'success':      True,
            'new_password': new_password,
            'username':     target_user.username,
            'target':       target,
        })


# ── Sprint 5: Attendance ──────────────────────────────────────────────────────

class TeacherAttendanceFetchView(APIView):
    """
    POST /api/v1/teacher/attendance/students/

    Returns the student roster for a class+section on a given date,
    with attendance status pre-filled from existing StudentAttendance rows.

    Body: { class_id: int, section_id: int, date: "YYYY-MM-DD" }

    Scope: only the class+section where the requesting teacher is class teacher.
    Response mirrors the admin student-search endpoint so the admin
    AttendanceTable component can be reused on the teacher portal unchanged.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def post(self, request):
        from .utils import assert_can_view_class, assert_can_mark_attendance
        from apps.students.models import Student
        from apps.attendance.models import StudentAttendance

        class_id = request.data.get("class_id")
        section_id = request.data.get("section_id")
        raw_date = request.data.get("date") or request.data.get("attendance_date")

        if not class_id or not section_id or not raw_date:
            return Response(
                {"success": False, "message": "class_id, section_id and date are required"},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        try:
            class_id = int(class_id)
            section_id = int(section_id)
            attendance_date = date_type.fromisoformat(str(raw_date))
        except (ValueError, TypeError):
            return Response(
                {"success": False, "message": "Invalid class_id, section_id or date format"},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        if attendance_date > date_type.today():
            return Response(
                {"success": False, "message": "Attendance cannot be marked for future dates"},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        # Any teacher assigned to this class/section can view attendance
        assert_can_view_class(request.user, class_id, section_id)

        # Only the class teacher of this section can edit — expose as can_edit for frontend
        can_edit = False
        try:
            assert_can_mark_attendance(request.user, class_id, section_id)
            can_edit = True
        except Exception:
            pass

        school_id = request.user.school_id
        from apps.attendance.absence import mark_reported_absences
        from apps.attendance.rates import low_attendance_count, this_year
        mark_reported_absences(school_id)
        from django.db.models import Q
        students = list(
            Student.objects.filter(
                current_class_id=class_id,
                is_active=True,
                school_id=school_id,
            )
            .filter(
                Q(current_section_id=section_id) | Q(current_section_id__isnull=True)
            )
            .order_by(*by_roll(), "id")
            .values("id", "admission_no", "first_name", "last_name", "roll_no")
        )

        student_ids = [s["id"] for s in students]
        attendance_rows: dict = {}
        for row in StudentAttendance.objects.filter(
            attendance_date=attendance_date,
            student_id__in=student_ids,
            school_id=school_id,
        ).order_by("-id"):
            if row.student_id not in attendance_rows:
                attendance_rows[row.student_id] = row

        table_students = []
        for student in students:
            sid = student["id"]
            att = attendance_rows.get(sid)
            table_students.append({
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
            })

        any_marked = any(att for att in attendance_rows.values())
        any_locked = any(att.is_locked for att in attendance_rows.values())
        calendar_holiday = get_calendar_holiday(school_id, attendance_date)

        return Response({
            "date": str(attendance_date),
            "class_id": class_id,
            "section_id": section_id,
            "students": table_students,
            "is_marked": any_marked,
            "is_locked": any_locked,
            "can_edit": can_edit,
            "is_holiday": calendar_holiday is not None,
            "holiday_name": calendar_holiday.name if calendar_holiday else None,
            "rte_at_risk": low_attendance_count(
                StudentAttendance.objects.filter(
                    student_id__in=student_ids, school_id=school_id, attendance_date__lte=attendance_date, **this_year(school_id),
                ),
                "student_id",
            ),
        })


class TeacherAttendanceStoreView(APIView):
    """
    POST /api/v1/teacher/attendance/store/

    Saves attendance for a class+section on a given date.
    Accepts the same payload format as the admin store endpoint so the
    admin useAttendance hook can be reused unchanged.

    Scope: only the class+section where the requesting teacher is class teacher.
    Locked rows cannot be updated (admin override only).
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    @staticmethod
    def _normalize_time(value):
        if value in (None, "", "—"):
            return None
        if hasattr(value, "hour"):
            return value
        if isinstance(value, str):
            for fmt in ["%H:%M", "%H:%M:%S"]:
                try:
                    return datetime.strptime(value.strip(), fmt).time()
                except ValueError:
                    continue
        raise ValueError("Invalid time format. Use HH:MM.")

    def post(self, request):
        from .utils import assert_can_mark_attendance
        from apps.students.models import Student
        from apps.attendance.models import StudentAttendance
        from apps.core.models import AcademicYear

        data = request.data
        class_id = data.get("class_id")
        section_id = data.get("section_id")
        raw_date = data.get("date")

        if not class_id or not section_id or not raw_date:
            return Response(
                {"success": False, "message": "class_id, section_id and date are required"},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        try:
            class_id = int(class_id)
            section_id = int(section_id)
            attendance_date = date_type.fromisoformat(str(raw_date))
        except (ValueError, TypeError):
            return Response(
                {"success": False, "message": "Invalid parameters"},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        if attendance_date > date_type.today():
            return Response(
                {"success": False, "message": "Cannot mark attendance for future dates"},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        if attendance_date < date_type.today():
            return Response(
                {"success": False, "message": "Cannot edit past attendance. Contact admin to make changes."},
                status=http_status.HTTP_403_FORBIDDEN,
            )

        assert_can_mark_attendance(request.user, class_id, section_id)

        school_id = request.user.school_id
        attendance_map = data.get("attendance") or {}
        note_map = data.get("note") or {}
        lunch_map = data.get("lunch") or {}
        arrival_time_map = data.get("arrival_time") or {}
        sign_in_time_map = data.get("sign_in_time") or {}
        sign_out_time_map = data.get("sign_out_time") or {}
        pickup_time_map = data.get("pickup_time") or {}
        pickup_by_map = data.get("pickup_by") or {}
        lock_attendance = bool(data.get("lock_attendance", False))

        maps = (attendance_map, note_map, lunch_map, arrival_time_map, sign_in_time_map, sign_out_time_map, pickup_time_map, pickup_by_map)
        if not all(isinstance(m, dict) for m in maps):
            return Response(
                {"success": False, "message": "Attendance must be given per student."},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        student_ids_raw = data.get("id") or list(attendance_map.keys())
        try:
            student_ids = [int(i) for i in student_ids_raw]
        except (ValueError, TypeError):
            return Response(
                {"success": False, "message": "Invalid student id list"},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        if not student_ids:
            return Response(
                {"success": False, "message": "No students provided"},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        valid_types = {"P", "A", "L", "F", "H"}
        for sid, atype in attendance_map.items():
            if atype not in valid_types:
                return Response(
                    {"success": False, "message": f"Invalid attendance type '{atype}'"},
                    status=http_status.HTTP_400_BAD_REQUEST,
                )

        student_map = Student.objects.filter(school_id=school_id).in_bulk(student_ids)

        ay = (
            AcademicYear.objects.filter(school_id=school_id, is_current=True).first()
            or AcademicYear.objects.filter(school_id=school_id).order_by("-start_date").first()
        )
        academic_year_id = ay.id if ay else None

        # A school-calendar holiday always wins over whatever type was submitted —
        # matches every other attendance write path (admin store, bulk import, chatbot mark).
        calendar_holiday = get_calendar_holiday(school_id, attendance_date)

        existing_map: dict = {}
        for row in StudentAttendance.objects.filter(
            student_id__in=student_ids,
            attendance_date=attendance_date,
            school_id=school_id,
        ).order_by("-id"):
            if row.student_id not in existing_map:
                existing_map[row.student_id] = row

        locked = [sid for sid, r in existing_map.items() if r.is_locked]
        if locked:
            return Response(
                {"success": False, "message": "Cannot update locked attendance. Only admin can override."},
                status=http_status.HTTP_400_BAD_REQUEST,
            )

        with transaction.atomic():
            StudentAttendance.objects.filter(
                student_id__in=student_ids,
                attendance_date=attendance_date,
                school_id=school_id,
            ).delete()

            for student_id in student_ids:
                if student_id not in student_map:
                    continue

                existing = existing_map.get(student_id)
                ex_type = existing.attendance_type if existing else None
                ex_note = existing.notes or "" if existing else ""
                ex_lunch = existing.lunch if existing else False
                ex_arrival = existing.arrival_time if existing else None
                ex_sign_in = existing.sign_in_time if existing else None
                ex_sign_out = existing.sign_out_time if existing else None
                ex_pickup = existing.pickup_time if existing else None
                ex_pickup_by = existing.pickup_by or "" if existing else ""

                sid_str = str(student_id)
                raw_type = attendance_map.get(sid_str) or attendance_map.get(student_id)
                new_type = "H" if calendar_holiday else (raw_type if raw_type else ex_type)
                if not new_type:
                    continue

                raw_note = note_map.get(sid_str)
                if raw_note is None:
                    raw_note = note_map.get(student_id)
                note_text = ex_note if raw_note is None else (raw_note or "")
                if calendar_holiday and not note_text:
                    note_text = "Holiday"
                elif not calendar_holiday:
                    note_text, problem = student_reason(student_map[student_id], attendance_date, new_type, note_text, existing)
                    if problem:
                        return refuse({"success": False, "message": problem})

                raw_lunch = lunch_map.get(sid_str)
                if raw_lunch is None:
                    raw_lunch = lunch_map.get(student_id)
                new_lunch = bool(raw_lunch) if raw_lunch is not None else ex_lunch

                try:
                    new_arrival = self._normalize_time(arrival_time_map.get(sid_str, arrival_time_map.get(student_id))) if (sid_str in arrival_time_map or student_id in arrival_time_map) else ex_arrival
                    new_sign_in = self._normalize_time(sign_in_time_map.get(sid_str, sign_in_time_map.get(student_id))) if (sid_str in sign_in_time_map or student_id in sign_in_time_map) else ex_sign_in
                    new_sign_out = self._normalize_time(sign_out_time_map.get(sid_str, sign_out_time_map.get(student_id))) if (sid_str in sign_out_time_map or student_id in sign_out_time_map) else ex_sign_out
                    new_pickup = self._normalize_time(pickup_time_map.get(sid_str, pickup_time_map.get(student_id))) if (sid_str in pickup_time_map or student_id in pickup_time_map) else ex_pickup
                except ValueError as e:
                    return refuse({"success": False, "message": str(e)})

                raw_pb = pickup_by_map.get(sid_str) or pickup_by_map.get(student_id)
                new_pickup_by = str(raw_pb).strip() if raw_pb is not None else ex_pickup_by

                StudentAttendance.objects.create(
                    student_id=student_id,
                    attendance_type=new_type,
                    notes=note_text,
                    lunch=new_lunch,
                    arrival_time=new_arrival,
                    sign_in_time=new_sign_in,
                    sign_out_time=new_sign_out,
                    pickup_time=new_pickup,
                    pickup_by=new_pickup_by,
                    attendance_date=attendance_date,
                    school_id=school_id,
                    academic_year_id=academic_year_id,
                    class_id=class_id,
                    section_id=section_id,
                    marked_by=request.user,
                    is_locked=lock_attendance,
                )

        response_payload = {"success": True, "message": "Attendance saved successfully"}
        if calendar_holiday is not None:
            response_payload["message"] = f"{attendance_date} is a holiday ({calendar_holiday.name}) — marked as Holiday."
            response_payload["holiday_name"] = calendar_holiday.name
        return Response(response_payload, status=http_status.HTTP_200_OK)


# ── Sprint 6: Homework ────────────────────────────────────────────────────────

class HomeworkListCreateView(APIView):
    """
    GET /api/v1/teacher/homework/
    Returns homework assignments for the authenticated teacher's scope.
    Scoped by get_subject_scope(user) — only homework in the teacher's
    assigned classes/subjects. Optional class_id/section_id/subject_id
    query params narrow further within that scope.

    POST /api/v1/teacher/homework/
    Creates a homework assignment. school, academic_year and created_by
    are set server-side. class_id/section_id/subject_id are validated
    against the teacher's subject scope via assert_can_create_homework —
    a teacher cannot create homework for a subject they don't teach.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request):
        from apps.academics.models import Homework
        from apps.academics.serializers import HomeworkSerializer

        user = request.user
        scope_q = build_subject_scope_q(user, 'class_id_ref_id', 'section_id_ref_id', 'subject_id_ref_id')
        qs = Homework.objects.select_related(
            'class_id_ref', 'section_id_ref', 'subject_id_ref', 'created_by',
        ).filter(scope_q, school=user.school, active_status=True)

        class_id = request.query_params.get('class_id')
        section_id = request.query_params.get('section_id')
        subject_id = request.query_params.get('subject_id')
        if class_id:
            qs = qs.filter(class_id_ref_id=class_id)
        if section_id:
            qs = qs.filter(section_id_ref_id=section_id)
        if subject_id:
            qs = qs.filter(subject_id_ref_id=subject_id)

        serializer = HomeworkSerializer(
            qs.order_by('-homework_date', '-created_at'), many=True, context={'request': request},
        )
        return Response(serializer.data)

    def post(self, request):
        from apps.academics.serializers import HomeworkSerializer

        user = request.user
        serializer = HomeworkSerializer(data=request.data, context={'request': request})
        serializer.is_valid(raise_exception=True)

        school_class = serializer.validated_data['class_id_ref']
        section = serializer.validated_data.get('section_id_ref')
        subject = serializer.validated_data['subject_id_ref']
        assert_can_create_homework(user, school_class.id, section.id if section else None, subject.id)

        academic_year = serializer.validated_data.get('academic_year') or get_current_academic_year(user.school)
        homework = serializer.save(school=user.school, academic_year=academic_year, created_by=user)
        from apps.communication import events
        events.homework_added(homework)
        return Response(
            HomeworkSerializer(homework, context={'request': request}).data, status=http_status.HTTP_201_CREATED,
        )


class HomeworkDetailView(APIView):
    """
    GET    /api/v1/teacher/homework/<id>/
    PATCH  /api/v1/teacher/homework/<id>/
    DELETE /api/v1/teacher/homework/<id>/

    Fetches, updates, or deletes a single homework assignment. In every
    case the homework's (class, section, subject) triplet is asserted
    against the teacher's subject scope before returning any data — a
    teacher cannot read or modify homework outside their own subjects,
    even by guessing an id.

    DELETE is a soft delete (active_status=False), matching the Homework
    model's existing active_status flag rather than removing the row.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def _get_homework(self, request, pk):
        from apps.academics.models import Homework
        from rest_framework.exceptions import NotFound

        user = request.user
        try:
            homework = Homework.objects.select_related(
                'class_id_ref', 'section_id_ref', 'subject_id_ref', 'created_by',
            ).get(pk=pk, school=user.school, active_status=True)
        except Homework.DoesNotExist:
            raise NotFound("Homework not found.")

        assert_can_create_homework(
            user, homework.class_id_ref_id, homework.section_id_ref_id, homework.subject_id_ref_id,
        )
        return homework

    def get(self, request, pk):
        from apps.academics.serializers import HomeworkSerializer
        homework = self._get_homework(request, pk)
        return Response(HomeworkSerializer(homework, context={'request': request}).data)

    def patch(self, request, pk):
        from apps.academics.serializers import HomeworkSerializer

        homework = self._get_homework(request, pk)
        serializer = HomeworkSerializer(homework, data=request.data, partial=True, context={'request': request})
        serializer.is_valid(raise_exception=True)

        # Re-check scope if the caller is moving the homework to a different class/section/subject
        new_class = serializer.validated_data.get('class_id_ref', homework.class_id_ref)
        new_section = serializer.validated_data.get('section_id_ref', homework.section_id_ref)
        new_subject = serializer.validated_data.get('subject_id_ref', homework.subject_id_ref)
        assert_can_create_homework(
            request.user, new_class.id, new_section.id if new_section else None, new_subject.id,
        )

        homework = serializer.save()
        return Response(HomeworkSerializer(homework, context={'request': request}).data)

    def delete(self, request, pk):
        homework = self._get_homework(request, pk)
        homework.active_status = False
        homework.save(update_fields=['active_status', 'updated_at'])
        return Response(status=http_status.HTTP_204_NO_CONTENT)


class HomeworkSubmissionsListView(APIView):
    """
    GET /api/v1/teacher/homework/<id>/submissions/

    Returns every student submission recorded against one homework
    assignment. The homework itself is scope-checked the same way as
    HomeworkDetailView before any submissions are returned.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request, pk):
        from apps.academics.models import Homework, HomeworkSubmission
        from apps.academics.serializers import HomeworkSubmissionSerializer
        from rest_framework.exceptions import NotFound

        user = request.user
        try:
            homework = Homework.objects.get(pk=pk, school=user.school, active_status=True)
        except Homework.DoesNotExist:
            raise NotFound("Homework not found.")

        assert_can_create_homework(
            user, homework.class_id_ref_id, homework.section_id_ref_id, homework.subject_id_ref_id,
        )

        submissions = HomeworkSubmission.objects.select_related('student', 'created_by').filter(
            homework=homework,
        ).order_by(*by_roll("student__"), 'student__first_name')
        return Response(
            HomeworkSubmissionSerializer(submissions, many=True, context={'request': request}).data,
        )


class HomeworkSubmissionGradeView(APIView):
    """
    PATCH /api/v1/teacher/homework/submissions/<id>/grade/

    Grades one student's homework submission — sets marks, complete_status
    and/or note. The parent homework is scope-checked before the update is
    allowed, same rule as every other homework endpoint. Only marks,
    complete_status and note may be changed here — homework/student links
    are immutable once a submission exists.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def patch(self, request, pk):
        from apps.academics.models import HomeworkSubmission
        from apps.academics.serializers import HomeworkSubmissionSerializer
        from rest_framework.exceptions import NotFound

        user = request.user
        try:
            submission = HomeworkSubmission.objects.select_related('homework', 'student').get(
                pk=pk, homework__school=user.school,
            )
        except HomeworkSubmission.DoesNotExist:
            raise NotFound("Submission not found.")

        homework = submission.homework
        assert_can_create_homework(
            user, homework.class_id_ref_id, homework.section_id_ref_id, homework.subject_id_ref_id,
        )

        allowed = {k: v for k, v in request.data.items() if k in ('marks', 'complete_status', 'note')}
        serializer = HomeworkSubmissionSerializer(
            submission, data=allowed, partial=True, context={'request': request},
        )
        serializer.is_valid(raise_exception=True)
        submission = serializer.save()
        homework.close_if_marked(user)
        return Response(HomeworkSubmissionSerializer(submission, context={'request': request}).data)


# ── Sprint 6: Lesson Plans ─────────────────────────────────────────────────────

class LessonGroupListCreateView(APIView):
    """
    GET /api/v1/teacher/lesson-groups/
    Lists Lesson rows ("lesson groups" — e.g. "Grammar Basics" for Class 4
    English) within the teacher's subject scope. This is the list a lesson
    plan's lesson_detail_id is picked from — added because
    LessonPlanListCreateView.post requires that id and nothing previously
    served it to the teacher portal (only the admin API could list/create
    Lesson rows).
    Optional class_id/section_id/subject_id query params narrow further.

    POST /api/v1/teacher/lesson-groups/
    Creates one or more Lesson rows. Body: class_id, section_id (optional),
    subject_id, lesson (a string, or a list of strings to bulk-create
    several titles at once — mirrors the admin's LessonGroupCreateSerializer
    bulk-create behaviour). school/user/created_by/updated_by are set
    server-side; scope-checked via assert_can_create_homework exactly like
    every other create endpoint in this module.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request):
        from apps.academics.models import Lesson
        from apps.academics.serializers import LessonSerializer

        user = request.user
        scope_q = build_subject_scope_q(user, 'school_class_id', 'section_id', 'subject_id')
        qs = Lesson.objects.select_related('school_class', 'section', 'subject').filter(
            scope_q, school=user.school, active_status=True,
        )

        class_id = request.query_params.get('class_id')
        section_id = request.query_params.get('section_id')
        subject_id = request.query_params.get('subject_id')
        if class_id:
            qs = qs.filter(school_class_id=class_id)
        if section_id:
            qs = qs.filter(section_id=section_id)
        if subject_id:
            qs = qs.filter(subject_id=subject_id)

        serializer = LessonSerializer(qs.order_by('lesson_title'), many=True, context={'request': request})
        return Response(serializer.data)

    def post(self, request):
        from apps.academics.models import Lesson
        from apps.academics.serializers import LessonSerializer

        user = request.user
        titles = request.data.get('lesson')
        titles = titles if isinstance(titles, list) else [titles] if titles else []
        titles = [str(t).strip() for t in titles if str(t).strip()]
        if not titles:
            raise ParseError("lesson (a title, or a list of titles) is required.")

        from apps.core.models import Class, Section, Subject
        from rest_framework.exceptions import NotFound

        try:
            school_class = Class.objects.get(pk=request.data.get('class_id'), school=user.school)
            subject = Subject.objects.get(pk=request.data.get('subject_id'), school=user.school)
        except (Class.DoesNotExist, Subject.DoesNotExist, ValueError, TypeError):
            raise NotFound("Invalid class or subject.")

        section = None
        section_id = request.data.get('section_id')
        if section_id:
            try:
                section = Section.objects.get(pk=section_id, school_class=school_class)
            except (Section.DoesNotExist, ValueError, TypeError):
                raise NotFound("Invalid section.")

        assert_can_create_homework(user, school_class.id, section.id if section else None, subject.id)

        academic_year = get_current_academic_year(user.school)
        created_rows = [
            Lesson.objects.create(
                school=user.school, academic_year=academic_year, school_class=school_class,
                section=section, subject=subject, lesson_title=title,
                user=user, created_by=user, updated_by=user,
            )
            for title in titles
        ]
        serializer = LessonSerializer(created_rows, many=True, context={'request': request})
        return Response(serializer.data, status=http_status.HTTP_201_CREATED)


class LessonPlanListCreateView(APIView):
    """
    GET /api/v1/teacher/lessons/
    Lists lesson plans (LessonPlanner rows) within the teacher's subject
    scope, filtered by get_subject_scope(user) on (class, section, subject).
    Optional class_id/section_id/subject_id/workflow_status query params
    narrow further within that scope.

    POST /api/v1/teacher/lessons/
    Creates a lesson plan. teacher and school are set server-side —
    class_id/subject_id (and section_id if present) must match a subject
    the requesting teacher is actually assigned to teach.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request):
        from apps.academics.models import LessonPlanner
        from apps.academics.serializers import LessonPlannerSerializer

        user = request.user
        scope_q = build_subject_scope_q(user, 'school_class_id', 'section_id', 'subject_id')
        qs = LessonPlanner.objects.select_related(
            'school_class', 'section', 'subject', 'lesson', 'topic', 'lesson_detail', 'topic_detail', 'teacher',
        ).prefetch_related('topics__topic').filter(scope_q, school=user.school)

        class_id = request.query_params.get('class_id')
        section_id = request.query_params.get('section_id')
        subject_id = request.query_params.get('subject_id')
        workflow_status = request.query_params.get('workflow_status')
        if class_id:
            qs = qs.filter(school_class_id=class_id)
        if section_id:
            qs = qs.filter(section_id=section_id)
        if subject_id:
            qs = qs.filter(subject_id=subject_id)
        if workflow_status:
            qs = qs.filter(workflow_status=workflow_status)

        serializer = LessonPlannerSerializer(qs.order_by('-lesson_date'), many=True, context={'request': request})
        return Response(serializer.data)

    def post(self, request):
        from apps.academics.serializers import LessonPlannerSerializer

        user = request.user
        serializer = LessonPlannerSerializer(data=request.data, context={'request': request})
        serializer.is_valid(raise_exception=True)

        school_class = serializer.validated_data['school_class']
        section = serializer.validated_data.get('section')
        subject = serializer.validated_data['subject']
        assert_can_create_homework(user, school_class.id, section.id if section else None, subject.id)

        academic_year = serializer.validated_data.get('academic_year') or get_current_academic_year(user.school)
        lesson_plan = serializer.save(
            school=user.school, academic_year=academic_year, teacher=user, created_by=user, updated_by=user,
        )
        return Response(
            LessonPlannerSerializer(lesson_plan, context={'request': request}).data,
            status=http_status.HTTP_201_CREATED,
        )


class LessonPlanDetailView(APIView):
    """
    GET   /api/v1/teacher/lessons/<id>/
    PATCH /api/v1/teacher/lessons/<id>/

    Returns / updates one lesson plan, including its topics (LessonPlanTopic
    rows via the serializer's `topics` field). Scope-checked the same way
    as the list/create endpoint — the lesson plan's (class, section,
    subject) triplet must be in the teacher's subject scope.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def _get_lesson_plan(self, request, pk):
        from apps.academics.models import LessonPlanner
        from rest_framework.exceptions import NotFound

        user = request.user
        try:
            lesson_plan = LessonPlanner.objects.select_related(
                'school_class', 'section', 'subject', 'lesson', 'topic', 'lesson_detail', 'topic_detail', 'teacher',
            ).prefetch_related('topics__topic').get(pk=pk, school=user.school)
        except LessonPlanner.DoesNotExist:
            raise NotFound("Lesson plan not found.")

        assert_can_create_homework(
            user, lesson_plan.school_class_id, lesson_plan.section_id, lesson_plan.subject_id,
        )
        return lesson_plan

    def get(self, request, pk):
        from apps.academics.serializers import LessonPlannerSerializer
        lesson_plan = self._get_lesson_plan(request, pk)
        return Response(LessonPlannerSerializer(lesson_plan, context={'request': request}).data)

    def patch(self, request, pk):
        from apps.academics.serializers import LessonPlannerSerializer

        lesson_plan = self._get_lesson_plan(request, pk)
        serializer = LessonPlannerSerializer(
            lesson_plan, data=request.data, partial=True, context={'request': request},
        )
        serializer.is_valid(raise_exception=True)

        new_class = serializer.validated_data.get('school_class', lesson_plan.school_class)
        new_section = serializer.validated_data.get('section', lesson_plan.section)
        new_subject = serializer.validated_data.get('subject', lesson_plan.subject)
        assert_can_create_homework(
            request.user, new_class.id, new_section.id if new_section else None, new_subject.id,
        )

        lesson_plan = serializer.save(updated_by=request.user)
        return Response(LessonPlannerSerializer(lesson_plan, context={'request': request}).data)


class LessonTopicListView(APIView):
    """
    GET /api/v1/teacher/lesson-topics/?lesson=<id>

    Lists LessonTopic groups (each with its nested LessonTopicDetail rows)
    for one Lesson. lesson is required. Scope-checked against the
    teacher's subject scope via the LessonTopic's own (class, section,
    subject).
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request):
        from apps.academics.models import LessonTopic
        from apps.academics.serializers import LessonTopicSerializer

        lesson_id = request.query_params.get('lesson')
        if not lesson_id:
            raise ParseError("lesson query param is required.")

        user = request.user
        scope_q = build_subject_scope_q(user, 'school_class_id', 'section_id', 'subject_id')
        qs = LessonTopic.objects.select_related(
            'school_class', 'section', 'subject', 'lesson',
        ).prefetch_related('topics').filter(scope_q, school=user.school, lesson_id=lesson_id, active_status=True)

        serializer = LessonTopicSerializer(qs, many=True, context={'request': request})
        return Response(serializer.data)


# ── Sprint 7: Notices & Messages ────────────────────────────────────────────────

class TeacherNoticesView(APIView):
    """
    GET /api/v1/teacher/notices/

    Returns published notices for the teacher's school. Filters to
    notices where inform_to is empty (broadcast to all) or contains
    'teacher' — mirrors apps.parent_portal.views.ParentNoticesView's
    'parent' check.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request):
        from apps.communication.models import NoticeBoard
        from apps.communication.notices import notice_is_for

        user = request.user
        role_ids = set(user.user_roles.values_list('role_id', flat=True))
        today = date_type.today()
        notices_qs = NoticeBoard.objects.filter(
            school=user.school,
            is_published=True,
            publish_on__lte=today,
        ).order_by('-publish_on', '-notice_date')[:50]

        result = []
        for n in notices_qs:
            if not notice_is_for(n, role_ids, 'teacher'):
                continue
            result.append({
                'id': n.id,
                'title': n.notice_title,
                'message': n.notice_message,
                'notice_date': str(n.notice_date),
                'publish_on': str(n.publish_on),
            })

        return Response(result)


class TeacherAbsencesView(APIView):
    """GET /api/v1/teacher/absences/ — absences parents reported for the section this person is class teacher of."""

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request):
        from apps.attendance.absence import reports_for
        from .utils import get_attendance_scope

        return Response({"results": reports_for(request.user.school_id, get_attendance_scope(request.user))})


class TeacherClassUpdatesView(APIView):
    """
    GET  /api/v1/teacher/updates/  updates of every class and section this teacher teaches
    POST /api/v1/teacher/updates/  {class_id, section_id, kind, title, message}
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request):
        from apps.communication.class_updates import updates_for
        from .utils import get_student_view_scope

        return Response(updates_for(request.user.school_id, get_student_view_scope(request.user), request.user))

    def post(self, request):
        from apps.communication import events
        from apps.communication.class_updates import ClassUpdateSerializer, as_row
        from .utils import assert_can_view_class

        serializer = ClassUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        assert_can_view_class(request.user, data["class_id"], data["section_id"])
        update = serializer.save(school=request.user.school, created_by=request.user)
        events.class_update_added(update)
        return Response(as_row(update, request.user), status=http_status.HTTP_201_CREATED)


class TeacherClassUpdateDeleteView(APIView):
    """DELETE /api/v1/teacher/updates/<id>/ — only what this teacher wrote."""

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def delete(self, request, pk):
        from apps.communication.models import ClassUpdate

        get_object_or_404(ClassUpdate, pk=pk, school_id=request.user.school_id, created_by=request.user).delete()
        return Response(status=http_status.HTTP_204_NO_CONTENT)


class TeacherMessagesView(APIView):
    """
    GET  /api/v1/teacher/messages/
    Returns in-app messages where the teacher is sender or recipient.

    POST /api/v1/teacher/messages/
    Creates an in-app message. sender is set server-side to request.user;
    recipient_id must be supplied in the body.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request):
        from django.db.models import Q
        from apps.communication.models import InAppMessage
        from apps.communication.serializers import InAppMessageSerializer

        user = request.user
        messages = InAppMessage.objects.select_related('sender', 'recipient').filter(
            Q(sender=user) | Q(recipient=user),
        ).order_by('-created_at')[:200]
        return Response(InAppMessageSerializer(messages, many=True, context={'request': request}).data)

    def post(self, request):
        from apps.communication.realtime import push_new_message
        from apps.communication.serializers import InAppMessageSerializer

        user = request.user
        serializer = InAppMessageSerializer(data=request.data, context={'request': request})
        serializer.is_valid(raise_exception=True)
        message = serializer.save(sender=user, school=user.school)
        push_new_message(message)
        from apps.communication import events
        events.message_received(message)
        return Response(
            InAppMessageSerializer(message, context={'request': request}).data, status=http_status.HTTP_201_CREATED,
        )


# ── Sprint 6: Student Results tab ───────────────────────────────────────────────

class StudentResultsView(APIView):
    """
    GET /api/v1/teacher/students/<pk>/results/

    Returns exam marks for one student — the Results tab on the student
    profile. Scope-checked via assert_can_view_class (through
    build_student_results) exactly like StudentProfileView.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request, pk):
        results = build_student_results(request.user, pk)
        return Response(results)


class StudentReportCardView(APIView):
    """The published report card of a child, when Report Card Setup opens it to this teacher."""

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request, pk):
        from rest_framework.exceptions import PermissionDenied

        from apps.exams.report_card import teacher_may_open, whole_card
        from apps.students.models import Student

        student = get_object_or_404(
            Student.objects.select_related("current_class", "current_section"), pk=pk, school_id=request.user.school_id, is_deleted=False)
        if not teacher_may_open(request.user, student):
            raise PermissionDenied("The school has not opened this child's report card to you.")
        return Response(whole_card(student, published_only=True))


# ── Sprint 8: Marks Entry ──────────────────────────────────────────────────────

class TeacherExamListView(APIView):
    """
    GET /api/v1/teacher/exam-marks/

    Returns all ExamTypes (exam terms) where marks_open status is set AND
    the teacher has at least one ClassSubjectAssignment in those classes.
    Used to populate the Marks Entry landing screen.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request):
        from apps.exams.models import Exam, ExamSetup
        from apps.academics.models import ClassSubjectAssignment

        user = request.user
        school = getattr(user, 'school', None)
        if not school:
            return Response([])

        year = get_current_academic_year(school)

        # Get all (class_id, section_id, subject_id) triplets for this teacher
        subj_qs = ClassSubjectAssignment.objects.filter(
            teacher=user, school=school, active_status=True,
        )
        if year:
            subj_qs = subj_qs.filter(academic_year=year)

        teacher_scope = list(subj_qs.values('school_class_id', 'section_id', 'subject_id'))
        if not teacher_scope:
            return Response([])

        class_ids = list({s['school_class_id'] for s in teacher_scope})

        # Find exams that are open for marks entry
        open_exams = Exam.objects.filter(
            school=school,
            status=Exam.STATUS_MARKS_OPEN,
        )
        if year:
            open_exams = open_exams.filter(academic_year=year)

        results = []
        for exam in open_exams.select_related('exam_type'):
            # Find ExamSetups relevant to this teacher's scope
            setups = ExamSetup.objects.filter(
                school=school,
                exam_term=exam.exam_type,
                school_class_id__in=class_ids,
            ).select_related('school_class', 'section', 'subject')

            # Filter to teacher's exact scope
            scoped_setups = [
                s for s in setups
                if any(
                    t['school_class_id'] == s.school_class_id
                    and t['section_id'] == s.section_id
                    and t['subject_id'] == s.subject_id
                    for t in teacher_scope
                )
            ]

            if not scoped_setups:
                continue

            # Group by class+section+subject
            scope_summary = {}
            for s in scoped_setups:
                key = (s.school_class_id, s.section_id, s.subject_id)
                if key not in scope_summary:
                    scope_summary[key] = {
                        'class_id': s.school_class_id,
                        'class_name': s.school_class.name if s.school_class else '',
                        'section_id': s.section_id,
                        'section_name': s.section.name if s.section else '',
                        'subject_id': s.subject_id,
                        'subject_name': s.subject.name if s.subject else '',
                    }
            
            # Determine status by checking ExamMarkRegister
            from apps.exams.models import ExamMarkRegister
            for scope in scope_summary.values():
                registers = ExamMarkRegister.objects.filter(
                    school=school,
                    exam_term_id=exam.exam_type_id,
                    school_class_id=scope['class_id'],
                    section_id=scope['section_id'],
                    subject_id=scope['subject_id'],
                )
                
                status = 'pending'
                if registers.exists():
                    if registers.filter(is_locked=True).exists():
                        status = 'locked'
                    else:
                        status = 'submitted'
                        
                results.append({
                    'exam_id': exam.id,
                    'exam_name': exam.name,
                    'exam_type': exam.exam_type.title if exam.exam_type else '',
                    'class_id': scope['class_id'],
                    'class_name': scope['class_name'],
                    'section_id': scope['section_id'],
                    'section_name': scope['section_name'],
                    'subject_id': scope['subject_id'],
                    'subject_name': scope['subject_name'],
                    'status': status,
                    'end_date': str(exam.end_date) if exam.end_date else None,
                })

        return Response(results)


class TeacherExamStudentsView(APIView):
    """
    GET /api/v1/teacher/exam-marks/students/
        ?exam_type_id=<int>&class_id=<int>&section_id=<int>&subject_id=<int>

    Returns the student list + existing mark register rows for a given
    exam scope. Used to populate the marks entry grid.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def post(self, request):
        from apps.exams import marks
        from apps.exams.models import Exam
        from apps.core.models import Class as SchoolClass, Section, Subject

        user = request.user
        data = request.data

        try:
            exam_id      = int(data['exam_id'])
            class_id     = int(data['class_id'])
            section_id   = int(data['section_id']) if data.get('section_id') else 0
            subject_id   = int(data['subject_id'])
        except (KeyError, ValueError, TypeError):
            return Response(
                {'detail': 'exam_id, class_id, section_id and subject_id are required.'},
                status=400,
            )
            
        exam = get_object_or_404(Exam, id=exam_id, school=request.user.school)
        exam_type_id = exam.exam_type_id

        # Scope check — teacher must be assigned to this class+section+subject
        from .utils import get_subject_scope
        scope = get_subject_scope(user)
        if (class_id, section_id, subject_id) not in scope:
            return Response(
                {'detail': 'You are not assigned to teach this subject in this class and section.'},
                status=403,
            )

        school = user.school

        setups, sheet_rows = marks.sheet(school.id, exam_type_id, class_id, subject_id, section_id)
        components = [{'id': setup.id, 'exam_title': setup.exam_title, 'exam_mark': setup.exam_mark} for setup in setups]

        formatted_students = []
        for s in marks.in_roll_order(marks.students_in(school.id, class_id, section_id)):
            row = sheet_rows[s.id]
            register = row['register']
            formatted_students.append({
                'student_id': s.id, 'student_record_id': s.id, 'student': s.id, 'class': class_id, 'section': section_id,
                'name': f'{s.first_name} {s.last_name}'.strip(), 'first_name': s.first_name, 'last_name': s.last_name,
                'roll_no': s.roll_no or '', 'admission_no': s.admission_no or '',
                'register_id': register.id if register else None,
                'marks': row['marks'], 'is_absent': row['is_absent'], 'is_locked': row['is_locked'],
                'teacher_remarks': register.teacher_remarks if register else '',
                'total_marks': str(register.total_marks) if register else '0',
                'total_gpa_point': str(register.total_gpa_point) if register else '0',
                'total_gpa_grade': register.total_gpa_grade if register else '',
            })

        search_info = {
            'exam_name': exam.name,
            'class_name': SchoolClass.objects.get(id=class_id).name if SchoolClass.objects.filter(id=class_id).exists() else '',
            'section_name': Section.objects.get(id=section_id).name if section_id and Section.objects.filter(id=section_id).exists() else '',
            'subject_name': Subject.objects.get(id=subject_id).name if Subject.objects.filter(id=subject_id).exists() else '',
        }
        
        return Response({
            'exam_id': exam_id,
            'class_id': class_id,
            'section_id': section_id,
            'subject_id': subject_id,
            'search_info': search_info,
            'marks_entry_form': components,
            'students': formatted_students,
            'is_locked': any(row['is_locked'] for row in sheet_rows.values()),
        })


class TeacherExamMarksSaveView(APIView):
    """
    POST /api/v1/teacher/exam-marks/save/

    Bulk-saves or updates ExamMarkRegister + ExamMarkRegisterPart rows.
    Only allowed while marks are not locked.

    Body:
    {
      "exam_type_id": int,
      "class_id": int,
      "section_id": int,
      "subject_id": int,
      "students": [
        {
          "student_record_id": int,
          "is_absent": bool,
          "teacher_remarks": str,
          "marks": { "<setup_id>": "42.5" }   # an empty mark means not entered yet
        }
      ]
    }
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def post(self, request):
        from apps.exams import marks
        from apps.exams.models import Exam

        user = request.user
        data = request.data

        try:
            exam_id      = int(data['exam_id'])
            class_id     = int(data['class_id'])
            section_id   = int(data['section_id']) if data.get('section_id') else 0
            subject_id   = int(data['subject_id'])
        except (KeyError, ValueError, TypeError):
            return Response({'detail': 'Missing required fields.'}, status=400)

        exam = get_object_or_404(Exam, id=exam_id, school=request.user.school)
        exam_type_id = exam.exam_type_id

        rows = data.get('students', [])
        if not rows:
            return Response({'detail': 'No students provided.'}, status=400)

        # Scope check
        from .utils import get_subject_scope
        scope = get_subject_scope(user)
        if (class_id, section_id, subject_id) not in scope:
            return Response({'detail': 'Not in your scope.'}, status=403)

        school = user.school

        done = marks.save_marks(
            school=school, academic_year=get_current_academic_year(school), exam_term_id=exam_type_id,
            class_id=class_id, section_id=section_id, subject_id=subject_id, by=user,
            rows=[
                {'student': row.get('student_record_id'), 'marks': row.get('marks'),
                 'absent': row.get('is_absent'), 'remarks': row.get('teacher_remarks')}
                for row in rows
            ],
        )
        return Response({**done, 'success': True})


class TeacherExamRemarksView(APIView):
    """
    POST /api/v1/teacher/exam-marks/remarks/

    Ready remarks for the sheet on the screen, for the teacher to choose from and change. Nothing is saved.
    Body: the same scope as saving, and "students": [{"student", "marks", "absent"}]
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def post(self, request):
        from apps.exams import remarks
        from apps.exams.models import Exam
        from .utils import get_subject_scope

        data = request.data
        try:
            exam_id, class_id, subject_id = (int(data[key]) for key in ('exam_id', 'class_id', 'subject_id'))
            section_id = int(data.get('section_id') or 0)
        except (KeyError, ValueError, TypeError):
            return Response({'detail': 'exam_id, class_id, section_id and subject_id are required.'}, status=400)
        rows = data.get('students')
        if not isinstance(rows, list) or not 0 < len(rows) <= 500:
            return Response({'detail': 'No students provided.'}, status=400)
        exam = get_object_or_404(Exam, id=exam_id, school=request.user.school)
        if (class_id, section_id, subject_id) not in get_subject_scope(request.user):
            return Response({'detail': 'You are not assigned to teach this subject in this class and section.'}, status=403)
        return Response({'remarks': remarks.suggest(request.user.school_id, exam.exam_type_id, class_id, subject_id, section_id or None, rows)})


class TeacherExamMarksLockView(APIView):
    """
    POST /api/v1/teacher/exam-marks/lock/

    Locks all ExamMarkRegister rows for a given scope.
    After locking, teacher cannot edit. Admin must unlock.

    Body: { "exam_type_id": int, "class_id": int, "section_id": int, "subject_id": int }
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def post(self, request):
        from apps.exams import marks
        from apps.exams.models import Exam

        user = request.user
        data = request.data

        try:
            exam_id      = int(data['exam_id'])
            class_id     = int(data['class_id'])
            section_id   = int(data['section_id']) if data.get('section_id') else 0
            subject_id   = int(data['subject_id'])
        except (KeyError, ValueError, TypeError):
            return Response({'detail': 'Missing required fields.'}, status=400)
            
        exam = get_object_or_404(Exam, id=exam_id, school=request.user.school)
        exam_type_id = exam.exam_type_id

        # Scope check
        from .utils import get_subject_scope
        scope = get_subject_scope(user)
        if (class_id, section_id, subject_id) not in scope:
            return Response({'detail': 'Not in your scope.'}, status=403)

        school = user.school

        locked_count = marks.lock(
            school=school, exam_term_id=exam_type_id, class_id=class_id, section_id=section_id, subject_id=subject_id, by=user)

        return Response({'locked': locked_count, 'success': True})


# ── Sprint 8: Notification Bell ──────────────────────────────────────────────

class TeacherNotificationListView(APIView):
    """
    GET /api/v1/teacher/notifications/
    Returns in-app CommunicationNotification records for this teacher.
    Newest first. Unread count included in meta.

    PATCH /api/v1/teacher/notifications/<id>/read/
    Marks a single notification as read.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request):
        from apps.communication.models import CommunicationNotification
        from django.utils import timezone

        user = request.user
        qs = CommunicationNotification.objects.filter(
            recipient=user,
        ).order_by('-created_at')[:50]

        notifications = []
        unread_count = 0
        for n in qs:
            if not n.is_read:
                unread_count += 1
            notifications.append({
                'id': n.id,
                'title': n.title,
                'body': n.body,
                'notification_type': n.notification_type,
                'link_url': n.link_url,
                'is_read': n.is_read,
                'read_at': n.read_at.isoformat() if n.read_at else None,
                'created_at': n.created_at.isoformat(),
            })

        return Response({'unread_count': unread_count, 'notifications': notifications})


class TeacherNotificationMarkReadView(APIView):
    """
    PATCH /api/v1/teacher/notifications/<int:pk>/read/
    Marks a single notification as read.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def patch(self, request, pk):
        from apps.communication.models import CommunicationNotification
        from django.utils import timezone

        try:
            notif = CommunicationNotification.objects.get(pk=pk, recipient=request.user)
        except CommunicationNotification.DoesNotExist:
            return Response({'detail': 'Not found.'}, status=404)

        if not notif.is_read:
            notif.is_read = True
            notif.read_at = timezone.now()
            notif.save(update_fields=['is_read', 'read_at'])

        return Response({'success': True, 'id': pk})

