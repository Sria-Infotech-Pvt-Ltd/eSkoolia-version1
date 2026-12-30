"""
Parent Portal API views.

Data-scope rule: every query starts from request.user.guardian_profile.
Never trust URL params to identify which student to load — always assert
that the student belongs to the authenticated guardian.
"""

import calendar
from datetime import date, timedelta
from decimal import Decimal

from apps.attendance.rates import attended_percent
from django.db.models import Count, DecimalField, OuterRef, Q, Subquery, Sum, Value
from django.db.models.functions import Coalesce
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.users.authentication import SchoolJWTAuthentication as JWTAuthentication

from apps.students.leaving import visible_to_parent

from apps.fees.services import SCHOOL_TZ

from .permissions import IsParentPortalUser

WEEKDAY_ORDER = {"monday": 0, "tuesday": 1, "wednesday": 2, "thursday": 3, "friday": 4, "saturday": 5, "sunday": 6}


def _resolve_child(request):
    """
    Resolves ?child_id=<id> against the authenticated guardian's own
    children. Returns the Student instance, or raises NotFound / a 400
    ValidationError — never trusts child_id without this guardian check.

    Shared by every parent-portal view added from item 5 onward, so the
    "does this child belong to this guardian?" check is written exactly
    once.
    """
    from rest_framework.exceptions import NotFound, ValidationError
    from apps.students.models import Student

    guardian = request.user.guardian_profile
    child_id = request.query_params.get("child_id")
    if not child_id:
        raise ValidationError({"detail": "child_id is required."})

    try:
        return Student.objects.select_related("current_class", "current_section", "school").get(
            visible_to_parent(), id=child_id, guardian=guardian,
        )
    except (Student.DoesNotExist, ValueError):
        raise NotFound("Not found.")


def _current_academic_year(school):
    from apps.core.models import AcademicYear

    year = AcademicYear.objects.filter(school=school, is_current=True).first()
    if year is None:
        year = AcademicYear.objects.filter(school=school, is_active=True).first()
    return year


class ParentMeView(APIView):
    """
    GET /api/v1/parent/me/

    Returns the guardian's profile plus a lightweight children list
    (name, class, section — no heavy stats so the home screen loads fast).
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def get(self, request):
        guardian = request.user.guardian_profile

        children = (
            guardian.students.select_related("current_class", "current_section")
            .filter(visible_to_parent())
            .order_by("first_name", "last_name")
        )

        children_data = [
            {
                "id": s.id,
                "name": f"{s.first_name} {s.last_name}".strip(),
                "admission_no": s.admission_no,
                "roll_no": s.roll_no,
                "class_name": s.current_class.name if s.current_class else "",
                "section_name": s.current_section.name if s.current_section else "",
                "class_id": s.current_class_id,
                "section_id": s.current_section_id,
                "photo_url": s.photo or None,
                "gender": s.gender,
            }
            for s in children
        ]

        return Response(
            {
                "guardian_id": guardian.id,
                "name": guardian.full_name,
                "relation": guardian.relation,
                "phone": guardian.phone,
                "email": guardian.email,
                "occupation": guardian.occupation,
                "children": children_data,
                "children_count": len(children_data),
            }
        )


class ChildrenListView(APIView):
    """
    GET /api/v1/parent/children/

    Returns the guardian's children with attendance stats (last 90 days).
    Used by the My Children screen for the summary cards.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def get(self, request):
        guardian = request.user.guardian_profile

        children = (
            guardian.students.select_related("current_class", "current_section")
            .filter(visible_to_parent())
            .order_by("first_name", "last_name")
        )

        student_ids = [s.id for s in children]

        # Bulk attendance query — last 90 days, one DB round-trip
        cutoff = date.today() - timedelta(days=90)
        from apps.attendance.models import StudentAttendance

        att_map = {
            row["student_id"]: row
            for row in StudentAttendance.objects.filter(
                student_id__in=student_ids,
                attendance_date__gte=cutoff,
            )
            .values("student_id")
            .annotate(
                present=Count("id", filter=Q(attendance_type="P")),
                late=Count("id", filter=Q(attendance_type="L")),
                half_day=Count("id", filter=Q(attendance_type="F")),
                total=Count("id", filter=~Q(attendance_type="H")),
            )
        }

        result = []
        for s in children:
            att = att_map.get(s.id)
            if att and att["total"] > 0:
                pct = attended_percent(att["present"], att["late"], att["half_day"], att["total"] - att["present"] - att["late"] - att["half_day"])
            else:
                pct = None

            result.append(
                {
                    "id": s.id,
                    "name": f"{s.first_name} {s.last_name}".strip(),
                    "admission_no": s.admission_no,
                    "roll_no": s.roll_no,
                    "class_name": s.current_class.name if s.current_class else "",
                    "section_name": s.current_section.name if s.current_section else "",
                    "class_id": s.current_class_id,
                    "section_id": s.current_section_id,
                    "photo_url": s.photo or None,
                    "gender": s.gender,
                    "attendance_pct": pct,
                }
            )

        return Response(result)


class ChildDetailView(APIView):
    """
    GET /api/v1/parent/children/<id>/

    Returns one child's full profile: basic info, 90-day attendance summary,
    recent exam marks, and behaviour points total.

    The child must belong to the authenticated guardian — returns 404 otherwise
    (same as "not found" to avoid enumeration attacks).
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def get(self, request, pk):
        guardian = request.user.guardian_profile
        from apps.students.models import Student

        try:
            student = Student.objects.select_related(
                "current_class", "current_section"
            ).get(visible_to_parent(), id=pk, guardian=guardian)
        except Student.DoesNotExist:
            return Response({"detail": "Not found."}, status=404)

        # ── Attendance — last 90 days ──────────────────────────────────────────
        cutoff = date.today() - timedelta(days=90)
        from apps.attendance.models import StudentAttendance

        att = StudentAttendance.objects.filter(
            student=student,
            school=student.school,
            attendance_date__gte=cutoff,
        ).aggregate(
            present=Count("id", filter=Q(attendance_type="P")),
            late=Count("id", filter=Q(attendance_type="L")),
            absent=Count("id", filter=Q(attendance_type="A")),
            half_day=Count("id", filter=Q(attendance_type="F")),
            total=Count("id", filter=~Q(attendance_type="H")),
        )

        att_pct = None
        if att["total"]:
            att_pct = attended_percent(**att)

        # ── Recent exam marks ─────────────────────────────────────────────────
        from apps.exams.marks import results_of

        marks_data = results_of(student, published_only=True)

        # ── Behaviour points ──────────────────────────────────────────────────
        from apps.behaviour.models import AssignedIncident
        from apps.students.subjects import subjects_of

        beh = AssignedIncident.objects.filter(
            student=student,
            school=student.school,
        ).aggregate(total=Sum("point"))
        behaviour_points = beh["total"] or 0

        # ── Guardians linked to this student — same shape/fallback logic as
        #    apps.students.serializers.StudentSerializer.get_guardians() ──────
        guardian_links = list(student.guardian_links.select_related("guardian").order_by("-is_primary", "id"))
        if guardian_links:
            guardians_data = [
                {
                    "id": link.guardian_id,
                    "full_name": link.guardian.full_name,
                    "relation": link.guardian.relation,
                    "phone": link.guardian.phone,
                    "email": link.guardian.email,
                    "occupation": link.guardian.occupation,
                    "is_primary": link.is_primary,
                }
                for link in guardian_links
            ]
        elif student.guardian_id:
            g = student.guardian
            guardians_data = [{
                "id": g.id, "full_name": g.full_name, "relation": g.relation,
                "phone": g.phone, "email": g.email, "occupation": g.occupation, "is_primary": True,
            }]
        else:
            guardians_data = []

        return Response(
            {
                "id": student.id,
                "name": f"{student.first_name} {student.last_name}".strip(),
                "first_name": student.first_name,
                "middle_name": student.middle_name,
                "last_name": student.last_name,
                "admission_no": student.admission_no,
                "roll_no": student.roll_no,
                "class_name": student.current_class.name if student.current_class else "",
                "section_name": student.current_section.name if student.current_section else "",
                "class_id": student.current_class_id,
                "section_id": student.current_section_id,
                "photo_url": student.photo or None,
                "gender": student.gender,
                "custom_gender": student.custom_gender,
                "date_of_birth": student.date_of_birth.isoformat() if student.date_of_birth else None,
                "blood_group": student.blood_group,
                "attendance": {
                    "present": att["present"],
                    "late": att["late"],
                    "absent": att["absent"],
                    "half_day": att["half_day"],
                    "total": att["total"],
                    "pct": att_pct,
                },
                "recent_marks": marks_data,
                "behaviour_points": behaviour_points,
                "subjects": subjects_of(student),
                # ── Onboarding-captured profile data (as recorded at admission) ──
                "contact": {
                    "phone": student.phone,
                    "email": student.email,
                    "emergency_contact_name": student.emergency_contact_name,
                    "emergency_contact_phone": student.emergency_contact_phone,
                },
                "address": {
                    "address_line": student.address_line,
                    "landmark": student.landmark,
                    "city": student.city,
                    "district": student.district,
                    "state": student.state,
                    "pincode": student.pincode,
                },
                "background": {
                    "mother_tongue": student.mother_tongue,
                    "other_mother_tongue": student.other_mother_tongue,
                    "religion": student.religion,
                    "nationality": student.nationality,
                    "other_nationality": student.other_nationality,
                },
                "admission": {
                    "admission_type": student.admission_type,
                    "previous_school_name": student.previous_school_name,
                    "rte_certificate_no": student.rte_certificate_no,
                    "stream": student.stream,
                    "transport_modes": student.transport_modes,
                    "transport_custom": student.transport_custom,
                },
                "identity_documents": {
                    "apaar_id": student.apaar_id,
                    "aadhaar_no": student.aadhaar_no,
                    "pen": student.pen,
                    "digilocker_mobile": student.digilocker_mobile,
                    "abc_id": student.abc_id,
                },
                "physical": {
                    "height_cm": student.height_cm,
                    "weight_kg": student.weight_kg,
                    "eye_colour": student.eye_colour,
                    "hair_colour": student.hair_colour,
                    "complexion": student.complexion,
                    "build": student.build,
                    "identity_marks": student.identity_marks,
                },
                "medical": {
                    "vision": student.vision,
                    "medical_conditions": student.medical_conditions,
                    "allergies": student.allergies,
                    "current_medications": student.current_medications,
                    "treating_doctor": student.treating_doctor,
                    "vaccinations": student.vaccinations,
                    "medical_notes": student.medical_notes,
                    "is_pwd": student.is_pwd,
                    "disability_types": student.disability_types,
                    "disability_percent": student.disability_percent,
                    "disability_accommodations": student.disability_accommodations,
                    "disability_notes": student.disability_notes,
                },
                "guardians": guardians_data,
            }
        )


class ChildAttendanceCalendarView(APIView):
    """
    GET /api/v1/parent/attendance/?child_id=<id>&month=YYYY-MM

    Returns daily attendance records for the given child and month, plus
    school holidays. child_id is validated against the guardian's children.
    month defaults to the current month.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def get(self, request):
        guardian = request.user.guardian_profile

        # ── Resolve child ──────────────────────────────────────────────────────
        child_id = request.query_params.get("child_id")
        if not child_id:
            return Response({"detail": "child_id is required."}, status=400)

        from apps.students.models import Student

        try:
            student = Student.objects.get(
                visible_to_parent(), id=child_id, guardian=guardian
            )
        except Student.DoesNotExist:
            return Response({"detail": "Not found."}, status=404)

        # ── Resolve month ──────────────────────────────────────────────────────
        month_param = request.query_params.get("month")
        today = date.today()
        if month_param:
            try:
                year, month = (int(p) for p in month_param.split("-"))
            except (ValueError, AttributeError):
                return Response({"detail": "month must be YYYY-MM."}, status=400)
        else:
            year, month = today.year, today.month

        _, last_day = calendar.monthrange(year, month)
        month_start = date(year, month, 1)
        month_end = date(year, month, last_day)

        # ── Attendance records ─────────────────────────────────────────────────
        from apps.attendance.models import StudentAttendance

        att_qs = StudentAttendance.objects.filter(
            student=student,
            school=student.school,
            attendance_date__gte=month_start,
            attendance_date__lte=month_end,
        ).values("attendance_date", "attendance_type").order_by("attendance_date")

        days = [
            {"date": str(r["attendance_date"]), "type": r["attendance_type"]}
            for r in att_qs
        ]

        # ── Summary counts ─────────────────────────────────────────────────────
        type_map: dict[str, int] = {}
        for d in days:
            type_map[d["type"]] = type_map.get(d["type"], 0) + 1

        total_school_days = sum(v for k, v in type_map.items() if k != "H")
        present = type_map.get("P", 0)
        late = type_map.get("L", 0)
        summary = {
            "present": present,
            "absent": type_map.get("A", 0),
            "late": late,
            "half_day": type_map.get("F", 0),
            "total": total_school_days,
            "pct": attended_percent(present, late, type_map.get("F", 0), type_map.get("A", 0)),
        }

        # ── Holidays ───────────────────────────────────────────────────────────
        from apps.attendance.days_off import days_off, student_week_offs

        offs = days_off(guardian.school_id, month_start, month_end, student_week_offs(guardian.school_id, student.current_class))
        holidays = [{"date": str(day), "title": off["name"]} for day, off in sorted(offs.items()) if off["kind"] == "holiday"]
        weekly_offs = [str(day) for day, off in sorted(offs.items()) if off["kind"] == "weekly_off"]

        return Response(
            {
                "year": year,
                "month": month,
                "child_id": student.id,
                "child_name": f"{student.first_name} {student.last_name}".strip(),
                "days": days,
                "holidays": holidays,
                "weekly_offs": weekly_offs,
                "summary": summary,
            }
        )


class ChildFeesView(APIView):
    """
    GET /api/v1/parent/fees/?child_id=<id>

    Returns fee assignments for the given child, grouped by fees group,
    with per-item paid/due amounts computed via a single aggregate query.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def get(self, request):
        guardian = request.user.guardian_profile

        child_id = request.query_params.get("child_id")
        if not child_id:
            return Response({"detail": "child_id is required."}, status=400)

        from apps.students.models import Student

        try:
            student = Student.objects.get(
                visible_to_parent(), id=child_id, guardian=guardian
            )
        except Student.DoesNotExist:
            return Response({"detail": "Not found."}, status=404)

        from apps.fees.models import FeeAssignment, Payment
        from apps.fees.naming import FeeNamer

        # Aggregate paid per assignment in one query
        paid_sub = (
            Payment.objects.filter(assignment=OuterRef("pk"), status="posted")
            .values("assignment")
            .annotate(total=Sum("amount_paid"))
            .values("total")
        )

        assignments = (
            FeeAssignment.objects.select_related("fees_type", "fees_type__fees_group", "academic_year")
            .filter(student=student)
            .annotate(paid_total=Coalesce(Subquery(paid_sub), Value(Decimal("0.00")), output_field=DecimalField()))
            .order_by("fees_type__fees_group__name", "due_date")
        )

        # Build grouped structure
        name_fee = FeeNamer()
        groups: dict[str, list] = {}
        total_billed = total_paid_sum = total_due = Decimal("0.00")

        for a in assignments:
            off = a.discount_amount + a.concession_amount
            net = max(a.amount - off, Decimal("0.00"))
            paid = a.paid_total
            due = max(net - paid, Decimal("0.00"))
            total_due += due
            total_billed += net
            total_paid_sum += paid

            group_name = a.fees_type.fees_group.name if a.fees_type and a.fees_type.fees_group else "General"
            groups.setdefault(group_name, []).append(
                {
                    "id": a.id,
                    "fee_name": name_fee(a),
                    "amount": float(a.amount),
                    "discount": float(off),
                    "net_amount": float(net),
                    "paid_amount": float(paid),
                    "due_amount": float(due),
                    "due_date": str(a.due_date),
                    "status": a.status,
                }
            )

        return Response(
            {
                "child_id": student.id,
                "child_name": f"{student.first_name} {student.last_name}".strip(),
                "summary": {
                    "total_billed": float(total_billed),
                    "total_paid": float(total_paid_sum),
                    "total_due": float(total_due),
                },
                "groups": [
                    {"group_name": name, "items": items}
                    for name, items in groups.items()
                ],
                "payments": [
                    {
                        "id": p.id,
                        "receipt_no": f"PMT-{p.id}",
                        "paid_on": str(timezone.localtime(p.paid_at, SCHOOL_TZ).date()),
                        "paid_for": p.paid_for,
                        "amount": float(p.amount_paid),
                        "method": p.get_method_display(),
                        "status": p.status,
                        "status_label": p.get_status_display(),
                    }
                    for p in Payment.objects.filter(student=student).order_by("-paid_at", "-id")
                ],
            }
        )


class ParentNoticesView(APIView):
    """
    GET /api/v1/parent/notices/

    Returns published notices for the guardian's school.
    Filters to notices where inform_to is empty (all) or contains 'parent'.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def get(self, request):
        guardian = request.user.guardian_profile

        from apps.communication.models import NoticeBoard
        from apps.communication.notices import notice_is_for

        role_ids = set(request.user.user_roles.values_list("role_id", flat=True))
        today = date.today()
        notices_qs = NoticeBoard.objects.filter(
            school=guardian.school,
            is_published=True,
            publish_on__lte=today,
        ).order_by("-publish_on", "-notice_date")[:50]

        result = []
        for n in notices_qs:
            if not notice_is_for(n, role_ids, "parent"):
                continue
            result.append(
                {
                    "id": n.id,
                    "title": n.notice_title,
                    "message": n.notice_message,
                    "notice_date": str(n.notice_date),
                    "publish_on": str(n.publish_on),
                }
            )

        return Response(result)


class ParentClassUpdatesView(APIView):
    """GET /api/v1/parent/updates/?child_id=<id> — what the teachers told this child's class."""

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def get(self, request):
        from apps.communication.class_updates import updates_for

        student = _resolve_child(request)
        return Response(updates_for(student.school_id, [(student.current_class_id, student.current_section_id)]))


class ParentAbsencesView(APIView):
    """
    GET  /api/v1/parent/absences/?child_id=<id>  the child's reported absences, newest first
    POST /api/v1/parent/absences/?child_id=<id>  {from_date, to_date, reason, note}
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def get(self, request):
        from apps.attendance.absence import as_row, mark_reported_absences

        student = _resolve_child(request)
        mark_reported_absences(student.school_id)
        rows = student.absence_reports.filter(cancelled_at__isnull=True).select_related("reported_by")[:20]
        return Response([as_row(r) for r in rows])

    def post(self, request):
        from apps.attendance.absence import as_row, mark_reported_absences
        from apps.communication import events
        from .serializers import AbsenceReportSerializer

        student = _resolve_child(request)
        if student.status != "active":
            return Response({"detail": f"{student.first_name} is no longer in this school."}, status=400)
        serializer = AbsenceReportSerializer(data=request.data, context={"student": student})
        serializer.is_valid(raise_exception=True)
        report = serializer.save(student=student, school=student.school, reported_by=request.user)
        mark_reported_absences(student.school_id)
        events.absence_reported(report)
        return Response(as_row(report), status=201)


class ParentAbsenceWithdrawView(APIView):
    """DELETE /api/v1/parent/absences/<id>/ — the child will come after all."""

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def delete(self, request, pk):
        from rest_framework.exceptions import NotFound, ValidationError

        from apps.attendance.absence import take_back
        from apps.attendance.models import AbsenceReport
        from apps.communication import events

        report = AbsenceReport.objects.filter(
            pk=pk, student__guardian=request.user.guardian_profile, cancelled_at__isnull=True,
        ).select_related("student", "school").first()
        if not report:
            raise NotFound("Not found.")
        if report.to_date < timezone.localdate():
            raise ValidationError({"detail": "This absence is already over."})
        take_back(report)
        events.absence_reported(report, withdrawn=True)
        return Response(status=204)


# ── Item 5: Academics — Timetable, Homework, Syllabus ──────────────────────────

def class_timetable(student):
    """The week of the student's class and section, in day and time order."""
    from apps.academics.models import ClassRoutineSlot

    if not student.current_class_id:
        return []

    year = _current_academic_year(student.school)
    qs = ClassRoutineSlot.objects.select_related("subject", "teacher", "period").filter(
        school=student.school,
        school_class_id=student.current_class_id,
        section_id=student.current_section_id,
        active_status=True,
        is_break=False,
    )
    if year:
        qs = qs.filter(academic_year=year)

    slots = [
        {
            "day_of_week": slot.day,
            "period_number": slot.period.period if slot.period else None,
            "subject": slot.subject.name if slot.subject else "",
            "teacher": (
                f"{slot.teacher.first_name} {slot.teacher.last_name}".strip()
                if slot.teacher else ""
            ),
            "start_time": slot.start_time.strftime("%H:%M") if slot.start_time else None,
            "end_time": slot.end_time.strftime("%H:%M") if slot.end_time else None,
            "room": slot.room or "",
        }
        for slot in qs
    ]
    slots.sort(key=lambda s: (WEEKDAY_ORDER.get(s["day_of_week"], 99), s["start_time"] or ""))
    return slots


class ParentTimetableView(APIView):
    """
    GET /api/v1/parent/timetable/?child_id=<id>

    Returns the child's weekly timetable — every ClassRoutineSlot for the
    child's current_class + current_section. child_id is validated against
    the guardian's own children via _resolve_child before any query runs.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def get(self, request):
        student = _resolve_child(request)
        return Response({"child_id": student.id, "slots": class_timetable(student)})


class ParentHomeworkView(APIView):
    """
    GET /api/v1/parent/homework/?child_id=<id>

    Returns Homework records for the child's current class (class-wide
    homework, plus homework scoped to the child's own section), ordered by
    homework_date desc. Each row includes the child's own submission
    (status/marks/note) if the teacher has recorded one.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def get(self, request):
        from django.db.models import Q
        from apps.academics.models import Homework, HomeworkSubmission

        student = _resolve_child(request)
        if not student.current_class_id:
            return Response([])

        homeworks = list(
            Homework.objects.select_related("subject_id_ref", "section_id_ref")
            .filter(
                Q(section_id_ref__isnull=True) | Q(section_id_ref_id=student.current_section_id),
                school=student.school,
                class_id_ref_id=student.current_class_id,
                active_status=True,
            )
            .order_by("-homework_date")
        )

        submissions = {
            s.homework_id: s
            for s in HomeworkSubmission.objects.filter(
                homework_id__in=[h.id for h in homeworks], student=student,
            )
        }

        result = []
        for h in homeworks:
            submission = submissions.get(h.id)
            result.append({
                "id": h.id,
                "subject": h.subject_id_ref.name if h.subject_id_ref else "",
                "section_name": h.section_id_ref.name if h.section_id_ref else "",
                "homework_date": str(h.homework_date),
                "submission_date": str(h.submission_date),
                "description": h.description,
                "file": h.file or None,
                "marks": float(h.marks) if h.marks is not None else None,
                "submission": (
                    {
                        "complete_status": submission.complete_status,
                        "marks": float(submission.marks) if submission.marks is not None else None,
                        "note": submission.note,
                        "file": submission.file or None,
                    }
                    if submission else None
                ),
            })

        return Response(result)


class ParentSyllabusView(APIView):
    """
    GET /api/v1/parent/syllabus/?child_id=<id>

    Returns LessonTopic groups (with their nested LessonTopicDetail rows)
    for every subject taught in the child's current class+section —
    the syllabus / topic-coverage view.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def get(self, request):
        from django.db.models import Q
        from apps.academics.models import LessonTopic, LessonTopicDetail

        student = _resolve_child(request)
        if not student.current_class_id:
            return Response([])

        topics_qs = (
            LessonTopic.objects.select_related("subject", "lesson")
            .filter(
                Q(section__isnull=True) | Q(section_id=student.current_section_id),
                school=student.school,
                school_class_id=student.current_class_id,
                active_status=True,
            )
            .order_by("subject__name", "lesson__lesson_title")
        )

        details_by_lesson: dict = {}
        for d in LessonTopicDetail.objects.filter(lesson_id__in=[t.lesson_id for t in topics_qs]):
            details_by_lesson.setdefault(d.lesson_id, []).append(d)

        result = []
        for t in topics_qs:
            details = details_by_lesson.get(t.lesson_id, [])
            done = sum(1 for d in details if d.completed_status == "Completed")
            result.append({
                "id": t.id,
                "subject": t.subject.name if t.subject else "",
                "lesson_name": t.lesson.lesson_title if t.lesson else "",
                "topics_done": done,
                "topics_total": len(details),
                "topics": [
                    {"title": d.topic_title, "status": d.completed_status or "Pending"}
                    for d in details
                ],
            })

        return Response(result)


# ── Item 6: Exam Results and Report Card ────────────────────────────────────────

class ParentResultsView(APIView):
    """
    GET /api/v1/parent/results/?child_id=<id>

    Returns the child's exam marks, grouped by exam type (term).
    Only marks whose result the school has published are returned — unpublished results stay invisible to parents.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def get(self, request):
        from apps.exams.marks import results_of

        student = _resolve_child(request)
        groups: dict = {}
        for row in results_of(student, published_only=True):
            groups.setdefault(row["term"], []).append(row)

        return Response({
            "child_id": student.id,
            "terms": [{"term": term, "marks": rows} for term, rows in groups.items()],
        })


class ParentExamsView(APIView):
    """GET /api/v1/parent/exams/?child_id=<id>: when and where the child's exams are, and whether the admit card is out."""

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def get(self, request):
        from apps.exams.admit_cards import exams_of

        return Response(exams_of(_resolve_child(request)))


class ParentReportCardView(APIView):
    """
    GET /api/v1/parent/results/report-card/?child_id=<id>

    Returns one row per subject per term, suitable for a report-card grid:
    subject, term, obtained, full_marks, pass_marks, grade, pass_fail.
    Grade is looked up from ExamGradeScale by percentage; only published
    exam results are included.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def get(self, request):
        from apps.exams.report_card import whole_card

        return Response(whole_card(_resolve_child(request), published_only=True))


# ── Item 7: Messages (Two-Way) ───────────────────────────────────────────────────

class ParentMessagesView(APIView):
    """
    GET  /api/v1/parent/messages/
    Returns in-app messages where request.user (the guardian's portal
    account) is sender or recipient.

    POST /api/v1/parent/messages/
    Creates a message to the school/teacher. sender is set server-side to
    request.user; recipient_id must be supplied in the body.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def get(self, request):
        from django.db.models import Q
        from apps.communication.models import InAppMessage
        from apps.communication.serializers import InAppMessageSerializer

        user = request.user
        messages = InAppMessage.objects.select_related("sender", "recipient").filter(
            Q(sender=user) | Q(recipient=user),
        ).order_by("-created_at")[:200]
        return Response(InAppMessageSerializer(messages, many=True, context={"request": request}).data)

    def post(self, request):
        from apps.communication.realtime import push_new_message
        from apps.communication.serializers import InAppMessageSerializer

        user = request.user
        guardian = user.guardian_profile
        serializer = InAppMessageSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        message = serializer.save(sender=user, school=guardian.school)
        push_new_message(message)
        from apps.communication import events
        events.message_received(message)
        return Response(
            InAppMessageSerializer(message, context={"request": request}).data, status=201,
        )


# ── Item 8: Behaviour Log ────────────────────────────────────────────────────────

class ParentBehaviourView(APIView):
    """
    GET /api/v1/parent/behaviour/?child_id=<id>

    Returns AssignedIncident records for the child — incident_title,
    point, date, note. child_id is validated against the guardian's own
    children via _resolve_child.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def get(self, request):
        from apps.behaviour.models import AssignedIncident

        student = _resolve_child(request)

        incidents_qs = AssignedIncident.objects.select_related("incident").filter(
            student=student, school=student.school,
        ).order_by("-created_at")

        result = [
            {
                "id": ai.id,
                "incident_title": ai.incident.title if ai.incident else "",
                "point": ai.point,
                "date": timezone.localtime(ai.created_at).date().isoformat(),
                "note": ai.incident.description if ai.incident else "",
            }
            for ai in incidents_qs
        ]
        return Response(result)


# ── Item 9: Health Log ───────────────────────────────────────────────────────────

class ParentHealthView(APIView):
    """
    GET /api/v1/parent/health/?child_id=<id>

    Returns the child's medical profile fields as captured at admission —
    vision, medical_conditions, allergies, vaccinations, is_pwd,
    disability_types, etc. child_id is validated against the guardian's
    own children via _resolve_child.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def get(self, request):
        student = _resolve_child(request)

        return Response({
            "child_id": student.id,
            "vision": student.vision,
            "medical_conditions": student.medical_conditions,
            "allergies": student.allergies,
            "current_medications": student.current_medications,
            "treating_doctor": student.treating_doctor,
            "vaccinations": student.vaccinations,
            "medical_notes": student.medical_notes,
            "is_pwd": student.is_pwd,
            "disability_types": student.disability_types,
            "disability_percent": student.disability_percent,
            "disability_accommodations": student.disability_accommodations,
            "disability_notes": student.disability_notes,
        })


# ── Item 7 support: who can a parent message? ───────────────────────────────────

class ChildTeachersView(APIView):
    """
    GET /api/v1/parent/teachers/?child_id=<id>

    Returns the child's teachers — class teacher plus every subject
    teacher for the child's current class+section — each with their
    portal user id, so the Messages compose flow has someone to message.
    Added for the same reason apps.teacher_portal.utils.build_student_credentials
    now returns account ids: there was no recipient directory endpoint at
    all, so composing a fresh message had nowhere to source a recipient_id
    from.
    """

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsParentPortalUser]

    def get(self, request):
        from django.db.models import Q
        from apps.academics.class_teachers import class_teachers_of
        from apps.academics.models import ClassSubjectAssignment

        student = _resolve_child(request)
        if not student.current_class_id:
            return Response([])

        teachers: dict = {
            t.pk: {"id": t.pk, "name": t.get_full_name() or t.username, "role": "Class Teacher"}
            for t in class_teachers_of(student)
        }

        subj_qs = ClassSubjectAssignment.objects.select_related("teacher", "subject").filter(
            Q(section_id__isnull=True) | Q(section_id=student.current_section_id),
            school_class_id=student.current_class_id,
            school=student.school,
            active_status=True,
        )
        for sa in subj_qs:
            if sa.teacher_id and sa.teacher_id not in teachers:
                teachers[sa.teacher_id] = {
                    "id": sa.teacher_id,
                    "name": f"{sa.teacher.first_name} {sa.teacher.last_name}".strip() or sa.teacher.username,
                    "role": sa.subject.name if sa.subject else "Subject Teacher",
                }

        return Response(list(teachers.values()))
