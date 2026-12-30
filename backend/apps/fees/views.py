import re
from django.shortcuts import get_object_or_404
from django.db import transaction
from django.db.models import ProtectedError, Sum, Q, F, ExpressionWrapper, DecimalField, Subquery, OuterRef, Count, Value, prefetch_related_objects
from django.db.models.functions import Coalesce
from django.http import HttpResponse
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework import status, permissions
from decimal import Decimal
from datetime import date, timedelta
import csv
from django.utils import timezone

from apps.core.refusals import refuse
from .models import FeesGroup, FeesType, FeeAssignment, Payment, TermSettings, FeeSchedule, ConcessionRule, LateFeeRule, PaymentReconciliation, DueInteraction, AuditEvent
from .serializers import FeesGroupSerializer, FeesTypeSerializer, FeeAssignmentSerializer, PaymentSerializer, TermSettingsSerializer, FeeScheduleSerializer, ConcessionRuleSerializer, LateFeeRuleSerializer, PaymentReconciliationSerializer, DueInteractionSerializer
from .services import FeeService, FeeServiceError, PENDING_PAYMENT_STATUSES, SCHOOL_TZ, overdue_fees, paid_between, schedule_total, school_today, split_amount
from config.pagination import ApiPageNumberPagination
from apps.core.name_search import full_name_q
from apps.students.models import Student
from apps.core.models import AcademicYear, Class
from apps.access_control.permission_classes import CodeByMethod, user_may

# --- Base Views for Reusability ---

ANY_FEES_CODE = ("fees.fees_group.view", "fees.fees_type.view", "fees.fees_master.view",
    "fees.fees_collection.view", "fees.fees_due.view", "fees.fees_carry_forward.view")


class BaseFeeAPIView(APIView):
    """A base view with shared permission and pagination logic."""
    permission_classes = [permissions.IsAuthenticated, CodeByMethod]
    read_code = ANY_FEES_CODE
    write_code = "fees.fees_master.view"

    def get_paginated_response(self, queryset, serializer_class, request):
        paginator = ApiPageNumberPagination()
        page = paginator.paginate_queryset(queryset, request, view=self)
        if page is not None:
            serializer = serializer_class(page, many=True)
            return paginator.get_paginated_response(serializer.data)
        serializer = serializer_class(queryset, many=True)
        return Response(serializer.data)

# --- FeesGroup Views ---

class FeesGroupListCreateAPIView(BaseFeeAPIView):
    write_code = "fees.fees_group.view"

    def get(self, request):
        groups = FeesGroup.objects.filter(academic_year__school=request.user.school)

        # Filter by academic year if provided
        academic_year = request.query_params.get('academic_year')
        if academic_year:
            groups = groups.filter(academic_year_id=academic_year)

        return self.get_paginated_response(groups, FeesGroupSerializer, request)

    def post(self, request):
        serializer = FeesGroupSerializer(data=request.data, context={'request': request})
        if serializer.is_valid():
            serializer.save(created_by=request.user)
            return Response(serializer.data, status=status.HTTP_201_CREATED)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

class FeesGroupDetailAPIView(BaseFeeAPIView):
    write_code = "fees.fees_group.view"

    def get_object(self, pk, user):
        return get_object_or_404(FeesGroup, pk=pk, academic_year__school=user.school)

    def get(self, request, pk):
        group = self.get_object(pk, request.user)
        serializer = FeesGroupSerializer(group)
        return Response(serializer.data)

    def patch(self, request, pk):
        group = self.get_object(pk, request.user)
        serializer = FeesGroupSerializer(group, data=request.data, partial=True, context={'request': request})
        if serializer.is_valid():
            serializer.save()
            return Response(serializer.data)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    def delete(self, request, pk):
        group = self.get_object(pk, request.user)
        try:
            with transaction.atomic():
                group.schedules.all().delete()
                group.fee_types.all().delete()
                group.delete()
        except ProtectedError:
            students = FeeAssignment.objects.filter(fees_type__fees_group=group).values("student").distinct().count()
            return Response(
                {"message": f"{group.name} cannot be deleted because its fees are already given to {students} student{'' if students == 1 else 's'}. The payment records must stay."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(status=status.HTTP_204_NO_CONTENT)

# --- FeesType Views (similar pattern) ---

class FeesTypeListCreateAPIView(BaseFeeAPIView):
    write_code = "fees.fees_type.view"

    def get(self, request):
        queryset = FeesType.objects.filter(academic_year__school=request.user.school)
        if (request.query_params.get("academic_year") or "").isdigit():
            queryset = queryset.filter(academic_year_id=request.query_params["academic_year"])

        search = (request.query_params.get("search") or "").strip()
        if search:
            queryset = queryset.filter(Q(name__icontains=search) | Q(gl_code__icontains=search))

        status_filter = (request.query_params.get("status") or "").strip().lower()
        if status_filter in {"active", "inactive"}:
            queryset = queryset.filter(status=status_filter)

        sort_by = (request.query_params.get("sort_by") or "name").strip().lower()
        sort_dir = (request.query_params.get("sort_dir") or "asc").strip().lower()
        sort_map = {
            "name": "name",
            "gl_code": "gl_code",
            "status": "status",
            "created_date": "created_at",
            "updated_date": "updated_at",
        }
        order_field = sort_map.get(sort_by, "name")
        prefix = "-" if sort_dir == "desc" else ""
        queryset = queryset.order_by(f"{prefix}{order_field}", "id")

        return self.get_paginated_response(queryset, FeesTypeSerializer, request)

    def post(self, request):
        serializer = FeesTypeSerializer(data=request.data, context={'request': request})
        if serializer.is_valid():
            serializer.save(created_by=request.user)
            return Response(serializer.data, status=status.HTTP_201_CREATED)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

class FeesTypeDetailAPIView(BaseFeeAPIView):
    write_code = "fees.fees_type.view"

    def get_object(self, pk, user):
        return get_object_or_404(FeesType, pk=pk, academic_year__school=user.school)

    def get(self, request, pk):
        fee_type = self.get_object(pk, request.user)
        serializer = FeesTypeSerializer(fee_type)
        return Response(serializer.data)

    def patch(self, request, pk):
        fee_type = self.get_object(pk, request.user)
        serializer = FeesTypeSerializer(fee_type, data=request.data, partial=True, context={'request': request})
        if serializer.is_valid():
            serializer.save()
            return Response(serializer.data)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    def delete(self, request, pk):
        fee_type = self.get_object(pk, request.user)
        from django.db import transaction, IntegrityError
        from django.db.models import ProtectedError
        try:
            with transaction.atomic():
                fee_type.schedules.all().delete()
                fee_type.delete()
            return Response(status=status.HTTP_204_NO_CONTENT)
        except (ProtectedError, IntegrityError):
            return Response(
                {"message": "Cannot delete this fee type because it has active fee assignments or payments."},
                status=status.HTTP_400_BAD_REQUEST
            )

# --- FeeAssignment Views ---

logger = __import__('logging').getLogger(__name__)

def _save_assignment(assignment, request):
    """Checks and saves a change to an assigned fee, through the ledger and the audit trail."""
    serializer = FeeAssignmentSerializer(assignment, data=request.data, partial=True, context={'request': request})
    serializer.is_valid(raise_exception=True)
    try:
        assignment = FeeService.update_assignment(
            assignment=assignment, user=request.user, reason=request.data.get('reason') or '', **serializer.validated_data,
        )
    except FeeServiceError as exc:
        return Response({'amount': [str(exc)]}, status=status.HTTP_400_BAD_REQUEST)
    return Response(FeeAssignmentSerializer(assignment).data)


class FeeAssignmentListCreateAPIView(BaseFeeAPIView):
    def get(self, request):
        try:
            assignments = (
                FeeAssignment.objects
                .filter(academic_year__school=request.user.school)
                .select_related('fees_type', 'student', 'academic_year')
                .prefetch_related('payments')
            )

            academic_year = request.query_params.get('academic_year')
            if academic_year:
                assignments = assignments.filter(academic_year_id=academic_year)

            student = request.query_params.get('student')
            if student:
                assignments = assignments.filter(student_id=student)

            return self.get_paginated_response(assignments, FeeAssignmentSerializer, request)
        except Exception as exc:
            logger.exception("FeeAssignment list failed for user %s: %s", request.user, exc)
            raise

    @transaction.atomic
    def post(self, request):
        # Upsert: check BEFORE full validation so edits with a null due_date
        # (e.g. Half-Yearly schedules that have no date set) still reach the
        # partial-update path instead of being rejected by the date validator.
        ay_id = request.data.get('academic_year')
        st_id = request.data.get('student')
        ft_id = request.data.get('fees_type')
        if ay_id and st_id and ft_id:
            # One save at a time per student, so two clicks cannot charge the same fee twice.
            Student.objects.select_for_update().filter(pk=st_id, school=request.user.school).first()
            saved = list(FeeAssignment.objects.filter(
                academic_year_id=ay_id,
                student_id=st_id,
                fees_type_id=ft_id,
                academic_year__school=request.user.school,
            )[:2])
            if len(saved) > 1:
                return Response(
                    {'detail': 'This fee is already assigned to the student in instalments. Change the instalments instead.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if saved:
                return _save_assignment(saved[0], request)
        # No existing assignment — full validation then create
        serializer = FeeAssignmentSerializer(data=request.data, context={'request': request})
        if serializer.is_valid():
            # by_schedule: charge it month by month or term by term, the way the fee schedule says
            by_schedule = request.data.get('by_schedule') is True
            assign = FeeService.assign_in_instalments if by_schedule else FeeService.assign_fees
            made = assign(
                created_by=request.user,
                reason=request.data.get('reason', ''),
                **serializer.validated_data,
            )
            first, count = (made[0], len(made)) if by_schedule else (made, 1)
            return Response({**FeeAssignmentSerializer(first).data, 'instalments': count}, status=status.HTTP_201_CREATED)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

class FeeAssignmentDetailAPIView(BaseFeeAPIView):
    def get_object(self, pk, user):
        return get_object_or_404(FeeAssignment, pk=pk, academic_year__school=user.school)

    def get(self, request, pk):
        assignment = self.get_object(pk, request.user)
        serializer = FeeAssignmentSerializer(assignment)
        return Response(serializer.data)

    def patch(self, request, pk):
        return _save_assignment(self.get_object(pk, request.user), request)

    def delete(self, request, pk):
        assignment = self.get_object(pk, request.user)
        try:
            FeeService.remove_assignment(assignment=assignment, user=request.user, reason=request.data.get('reason') or '')
        except FeeServiceError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(status=status.HTTP_204_NO_CONTENT)

# --- Students for the payment desk ---

class FeeStudentListAPIView(BaseFeeAPIView):
    """Only what the fee screens show about a student, so fee staff need no Students permission."""

    def get(self, request):
        students = Student.objects.filter(school=request.user.school, is_deleted=False).order_by("first_name", "last_name", "id")
        if request.query_params.get("academic_year"):
            students = students.filter(academic_year_id=request.query_params["academic_year"])
        search = (request.query_params.get("search") or "").strip()
        if search:
            students = students.filter(full_name_q(search) | Q(admission_no__icontains=search))
        paginator = ApiPageNumberPagination()
        page = paginator.paginate_queryset(
            students.values("id", "admission_no", "first_name", "last_name", "roll_no", "current_class", "current_section", "is_active",
                            current_class_name=F("current_class__name"), current_section_name=F("current_section__name")),
            request, view=self,
        )
        return paginator.get_paginated_response(list(page))


# --- Payment Views ---

class PaymentListCreateAPIView(BaseFeeAPIView):
    write_code = "fees.fees_collection.view"

    def get(self, request):
        payments = Payment.objects.filter(assignment__academic_year__school=request.user.school).select_related("student")
        student = request.query_params.get("student") or request.query_params.get("student_id")
        if student:
            payments = payments.filter(student_id=student)
        return self.get_paginated_response(payments, PaymentSerializer, request)

    def post(self, request):
        serializer = PaymentSerializer(data=request.data, context={'request': request})
        if serializer.is_valid():
            try:
                payment = FeeService.post_payment(collected_by=request.user, **serializer.validated_data)
            except FeeServiceError as exc:
                return Response({"amount_paid": [str(exc)]}, status=status.HTTP_400_BAD_REQUEST)
            from apps.communication import events
            events.fee_received(payment)
            return Response(PaymentSerializer(payment).data, status=status.HTTP_201_CREATED)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

class PaymentDetailAPIView(BaseFeeAPIView):
    write_code = "fees.fees_collection.view"

    def get_object(self, pk, user):
        return get_object_or_404(Payment, pk=pk, assignment__academic_year__school=user.school)

    def get(self, request, pk):
        payment = self.get_object(pk, request.user)
        serializer = PaymentSerializer(payment)
        return Response(serializer.data)

    def delete(self, request, pk):
        payment = self.get_object(pk, request.user)
        # A payment is never erased: it is marked reversed (or bounced, for a cheque still being cleared).
        try:
            FeeService.transition_payment(
                payment=payment, user=request.user, reason=request.data.get('reason') or '',
                to_status='bounced' if payment.status == 'pending_clearance' else 'reversed',
            )
        except FeeServiceError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(status=status.HTTP_204_NO_CONTENT)

# --- Custom Action Views ---

class FeeAssignmentSummaryAPIView(BaseFeeAPIView):
    def get(self, request):
        queryset = FeeAssignment.objects.filter(academic_year__school=request.user.school)
        total_assigned = queryset.aggregate(total=Sum("amount"))["total"] or Decimal("0.00")
        total_discount = queryset.aggregate(total=Sum("discount_amount"))["total"] or Decimal("0.00")
        total_concession = queryset.aggregate(total=Sum("concession_amount"))["total"] or Decimal("0.00")
        total_net = total_assigned - total_discount - total_concession
        
        paid_total = Payment.objects.filter(assignment__in=queryset, status='posted').aggregate(total=Sum("amount_paid"))["total"] or Decimal("0.00")
        due_total = total_net - paid_total

        data = {
            "count": queryset.count(),
            "total_assigned": str(total_assigned),
            "total_discount": str(total_discount),
            "total_concession": str(total_concession),
            "total_net": str(total_net),
            "total_paid": str(paid_total),
            "total_due": str(due_total),
        }
        return Response(data)

class FeesHomeAPIView(BaseFeeAPIView):
    """Fees Command Center home dashboard: Task Queue + Audit Trail.

    Response shape must match the frontend's FeesHomeData type exactly
    (frontend/lib/fees-api.ts) — {tasks: [...], audit_trail: [...]}.
    The stat cards and Live Payment Feed on the same page are populated by
    separate, already-existing endpoints (assignments/summary/, payments/).
    """

    def get(self, request):
        school = request.user.school
        return Response({
            "tasks": self._build_tasks(school),
            "audit_trail": self._build_audit_trail(school),
        })

    def _build_tasks(self, school):
        tasks = []

        count = overdue_fees(school.pk).values("student_id").distinct().count()
        if count:
            tasks.append({
                "id": "overdue-dues",
                "color": "red",
                "title": f"{count} student{'s' if count != 1 else ''} with overdue fees",
                "desc": "Fee assignments past their due date with an outstanding balance.",
                "buttons": [
                    {"label": "View Dues", "variant": "primary", "toast": "Opening dues & reminders…", "href": "/fees/dues-reminders"},
                ],
            })

        pending_count = Payment.objects.filter(
            assignment__academic_year__school=school, status__in=PENDING_PAYMENT_STATUSES
        ).count()
        if pending_count:
            tasks.append({
                "id": "pending-payments",
                "color": "amber",
                "title": f"{pending_count} payment{'s' if pending_count != 1 else ''} awaiting verification",
                "desc": "Online, bank, and cheque payments not yet confirmed as posted.",
                "buttons": [
                    {"label": "Review Payments", "variant": "outline", "toast": "Opening recent payments…", "href": "/fees/collection"},
                ],
            })

        return tasks

    def _build_audit_trail(self, school):
        events = (
            AuditEvent.objects.filter(user__school=school)
            .select_related("user")
            .order_by("-timestamp")[:20]
        )
        event_colors = {"fee": "purple", "payment": "green"}
        trail = []
        for event in events:
            first = (event.user.first_name or "").strip()
            last = (event.user.last_name or "").strip()
            initials = (first[:1] + last[:1]) or (event.user.username or "??")[:2]
            prefix = event.event_type.split(".", 1)[0]
            label = event.event_type.replace(".", " ").replace("_", " ").title()
            content_object = event.content_object
            desc = event.reason or (str(content_object) if content_object else "")
            trail.append({
                "id": str(event.id),
                "initials": initials.upper(),
                "event": label,
                "desc": desc,
                "date": event.timestamp.astimezone(SCHOOL_TZ).strftime("%d %b %Y, %I:%M %p"),
                "bg": event_colors.get(prefix, "gray"),
            })
        return trail


class PaymentReceiptAPIView(BaseFeeAPIView):
    def get(self, request, pk):
        payment = get_object_or_404(Payment, pk=pk, assignment__academic_year__school=request.user.school)
        serializer = PaymentSerializer(payment)
        # In a real app, you'd format this into a proper receipt structure
        return Response(serializer.data)

class FeeAssignmentOverdueAPIView(BaseFeeAPIView):
    def get(self, request):
        today = school_today()
        nothing = Value(Decimal("0.00"), output_field=DecimalField(max_digits=12, decimal_places=2))
        overdue = (
            FeeAssignment.objects.filter(academic_year__school=request.user.school, due_date__lt=today)
            .annotate(paid_so_far=Coalesce(Sum("payments__amount_paid", filter=Q(payments__status="posted")), nothing))
            .filter(paid_so_far__lt=F("amount") - F("discount_amount") - F("concession_amount"))
            .select_related("fees_type").prefetch_related("payments").order_by("due_date", "id")
        )
        return self.get_paginated_response(overdue, FeeAssignmentSerializer, request)

def _user_display_name(user):
    """Best-effort human label for a User instance used in interaction logs."""
    if not user:
        return "System"
    full = ""
    getter = getattr(user, "get_full_name", None)
    if callable(getter):
        try:
            full = (getter() or "").strip()
        except Exception:
            full = ""
    return full or getattr(user, "username", None) or getattr(user, "email", None) or "Staff"


def _fmt_date(value):
    if not value:
        return "—"
    try:
        return timezone.localtime(value).strftime("%d %b %Y") if hasattr(value, "hour") else value.strftime("%d %b %Y")
    except Exception:
        return str(value)


def _parse_daily_penalty(penalty_rule):
    """Extract a per-day rupee amount from a free-text penalty rule string."""
    if not penalty_rule:
        return Decimal("0.00")
    match = re.search(r"([0-9][0-9,]*(?:\.[0-9]+)?)", penalty_rule)
    if not match:
        return Decimal("0.00")
    try:
        return Decimal(match.group(1).replace(",", ""))
    except Exception:
        return Decimal("0.00")


class FeeAssignmentDuesRemindersAPIView(BaseFeeAPIView):
    write_code = "fees.fees_due.view"

    """
    Aggregated, fully dynamic payload for the Dues & Reminders screen:
    headline stats, class-wise sections, per-student overdue rows with an
    interaction log derived from the ledger, and a late-fee calculator preview.
    """

    def get(self, request):
        school = request.user.school
        today = school_today()

        # Scope to the current academic year when one is flagged, else everything.
        current_year = (
            AcademicYear.objects.filter(school=school, is_current=True).first()
            or AcademicYear.objects.filter(school=school).first()
        )

        assignments_qs = FeeAssignment.objects.filter(academic_year__school=school)
        if current_year:
            assignments_qs = assignments_qs.filter(academic_year=current_year)
        assignments_qs = assignments_qs.select_related(
            "student", "student__current_class", "student__current_section", "fees_type"
        ).annotate(paid_so_far=Sum("payments__amount_paid", filter=Q(payments__status="posted")))

        # ── Aggregate dues per student ─────────────────────────────────────────
        per_student = {}
        total_net_all = Decimal("0.00")
        total_paid_all = Decimal("0.00")
        worst = None
        worst_due = Decimal("0.00")
        worst_days = -1

        for a in assignments_qs:
            net = (a.amount or Decimal("0.00")) - (a.discount_amount or Decimal("0.00")) - (a.concession_amount or Decimal("0.00"))
            paid = a.paid_so_far or Decimal("0.00")
            total_net_all += net
            total_paid_all += paid

            due = net - paid
            # Only overdue, still-owing charges contribute to the dues list.
            if due <= Decimal("0.00") or not a.due_date or a.due_date >= today:
                continue

            days_overdue = (today - a.due_date).days
            if days_overdue > worst_days:
                worst, worst_due, worst_days = a, due, days_overdue

            st = a.student
            entry = per_student.setdefault(st.id, {
                "student": st,
                "amount_due": Decimal("0.00"),
                "earliest_due": a.due_date,
                "has_partial": False,
                "assignments": [],
            })
            entry["amount_due"] += due
            if a.due_date < entry["earliest_due"]:
                entry["earliest_due"] = a.due_date
            if paid > Decimal("0.00"):
                entry["has_partial"] = True
            entry["assignments"].append(a)

        # The log is needed only for what is owed, not for every charge of the year.
        owed = [a for data in per_student.values() for a in data["assignments"]]
        prefetch_related_objects(owed, "ledger_entries__created_by")

        # ── Build student rows ─────────────────────────────────────────────────
        students_payload = []
        weighted_days = Decimal("0.00")
        total_overdue_amount = Decimal("0.00")

        for data in per_student.values():
            st = data["student"]
            days_overdue = (today - data["earliest_due"]).days
            amount_due = data["amount_due"]
            total_overdue_amount += amount_due
            weighted_days += Decimal(days_overdue) * amount_due

            if data["has_partial"]:
                fee_status = "Payment Watch"
            elif days_overdue > 30:
                fee_status = "Escalated"
            else:
                fee_status = "Overdue"

            if days_overdue <= 15:
                status_note = "Within early follow-up window"
            elif days_overdue <= 30:
                status_note = "Reminder stage — awaiting payment"
            else:
                status_note = "Final notice / escalation due"

            cls = st.current_class
            # Prefixed (non-numeric) ids so the frontend's id-normaliser keeps
            # them as strings; cls_id must match the classes[].id below.
            cls_id = f"cls-{cls.id}" if cls else "unassigned"
            section = st.current_section.name if st.current_section else ""
            cls_label = (f"{cls.name} {section}".strip() if cls else "Unassigned")

            # Interaction log from the real ledger trail for this student.
            log = []
            seen_entries = []
            for a in data["assignments"]:
                seen_entries.extend(a.ledger_entries.all())
            for le in sorted(seen_entries, key=lambda e: e.created_at):
                log.append({
                    "date": _fmt_date(le.created_at),
                    "by": _user_display_name(le.created_by),
                    "note": le.notes or le.get_entry_type_display(),
                })

            students_payload.append({
                "id": f"stu-{st.id}",
                "name": f"{st.first_name} {st.last_name}".strip() or st.admission_no,
                "adm_no": st.admission_no,
                "cls": cls_label,
                "cls_id": cls_id,
                "amount_due": float(amount_due),
                "days_overdue": days_overdue,
                "last_reminder": "—",
                "status": fee_status,
                "status_note": status_note,
                "log": log,
            })

        students_payload.sort(key=lambda s: s["days_overdue"], reverse=True)

        # ── Class sections (counts) ────────────────────────────────────────────
        classes_payload = []
        all_classes = Class.objects.filter(school=school).order_by("numeric_order", "name")
        class_totals = {
            row["id"]: row["total"]
            for row in (
                all_classes.values("id").annotate(
                    total=Count("students", filter=Q(students__is_deleted=False), distinct=True)
                )
            )
            if row.get("id") is not None
        }
        assignment_class_qs = FeeAssignment.objects.filter(student__current_class__school=school)
        if current_year:
            assignment_class_qs = assignment_class_qs.filter(academic_year=current_year)
        assigned_by_class = {
            row["student__current_class"]: row["assigned"]
            for row in assignment_class_qs.values("student__current_class").annotate(assigned=Count("student", distinct=True))
            if row.get("student__current_class") is not None
        }
        for cls in all_classes:
            total = class_totals.get(cls.id, 0)
            assigned = assigned_by_class.get(cls.id, 0)
            classes_payload.append({
                "id": f"cls-{cls.id}",
                "name": cls.name,
                "total": total,
                "assigned": assigned,
                "unassigned": max(total - assigned, 0),
            })
        if "unassigned" in {s["cls_id"] for s in students_payload}:
            classes_payload.append({
                "id": "unassigned", "name": "Unassigned Class",
                "total": 0, "assigned": 0, "unassigned": 0,
            })

        # ── Headline stats ─────────────────────────────────────────────────────
        students_with_dues = len(students_payload)
        avg_days = int(weighted_days / total_overdue_amount) if total_overdue_amount > 0 else 0
        percent_collected = round(float(total_paid_all / total_net_all * 100), 1) if total_net_all > 0 else 0

        stats = {
            "total_overdue_amount": float(total_overdue_amount),
            "students_with_dues": students_with_dues,
            "average_days_overdue": avg_days,
            "percent_collected": percent_collected,
        }

        # ── Late-fee calculator preview (worst overdue + active rule) ───────────
        late_fee_preview = None
        rule = LateFeeRule.objects.filter(
            academic_year__school=school, status="active", is_deleted=False
        ).order_by("name").first()

        if worst is not None:
            grace = rule.grace_period_days if rule else 0
            daily = _parse_daily_penalty(rule.penalty_rule) if rule else Decimal("0.00")
            cap = rule.cap_amount if (rule and rule.cap_amount is not None) else None
            chargeable_days = max(worst_days - grace, 0)
            raw_penalty = daily * chargeable_days
            penalty = min(raw_penalty, cap) if cap is not None else raw_penalty
            student_name = f"{worst.student.first_name} {worst.student.last_name}".strip()
            rule_text = (
                f"Due date {_fmt_date(worst.due_date)} · Rule: {rule.penalty_rule}"
                f"{f' after {grace}-day grace period' if grace else ''}"
                f"{f', capped at Rs. {cap:,.0f}' if cap is not None else ''}"
            ) if rule else f"Due date {_fmt_date(worst.due_date)} · No active late-fee rule configured"
            late_fee_preview = {
                "label": f"{student_name} · {worst.fees_type.name}",
                "due_rule": rule_text,
                "outstanding": float(worst_due),
                "days_overdue": worst_days,
                "chargeable_days": chargeable_days,
                "raw_penalty": float(raw_penalty),
                "final_due": float(worst_due + penalty),
            }

        return Response({
            "stats": stats,
            "classes": classes_payload,
            "students": students_payload,
            "late_fee_preview": late_fee_preview,
        })


class FeeAssignmentCarryForwardAPIView(BaseFeeAPIView):
    write_code = "fees.fees_carry_forward.view"

    def post(self, request):
        school = request.user.school
        to_year = get_object_or_404(AcademicYear, pk=request.data.get("to_academic_year") or 0, school=school)
        from_year = None
        if request.data.get("from_academic_year"):
            from_year = get_object_or_404(AcademicYear, pk=request.data["from_academic_year"], school=school)
            if from_year.pk == to_year.pk:
                return Response({"detail": "Choose two different academic years."}, status=status.HTTP_400_BAD_REQUEST)
        try:
            due_date = date.fromisoformat(str(request.data.get("due_date") or ""))
        except ValueError:
            return Response({"detail": "Enter the new due date as YYYY-MM-DD."}, status=status.HTTP_400_BAD_REQUEST)
        return Response(FeeService.carry_forward_dues(
            from_academic_year=from_year, to_academic_year=to_year, due_date=due_date, user=request.user,
        ))


class PaymentTransitionAPIView(BaseFeeAPIView):
    write_code = "fees.fees_collection.view"

    def post(self, request, pk):
        payment = get_object_or_404(Payment, pk=pk, assignment__academic_year__school=request.user.school)
        to_status = request.data.get('status')
        reason = request.data.get('reason', '')

        if not to_status:
            return Response({"detail": "New 'status' is required."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            updated_payment = FeeService.transition_payment(
                payment=payment,
                to_status=to_status,
                user=request.user,
                reason=reason
            )
            from apps.communication import events
            events.fee_received(updated_payment)
            return Response(PaymentSerializer(updated_payment).data)
        except FeeServiceError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)

# --- Term Settings Views ---

class TermSettingsListCreateAPIView(BaseFeeAPIView):
    def get(self, request):
        queryset = TermSettings.objects.filter(academic_year__school=request.user.school)
        search = (request.query_params.get("search") or "").strip()
        if search:
            queryset = queryset.filter(Q(term_name__icontains=search) | Q(academic_year__name__icontains=search))
        sort_by = (request.query_params.get("sort_by") or "term_number").strip().lower()
        sort_map = {"term_number": "term_number", "created_date": "created_at", "updated_date": "updated_at"}
        order_field = sort_map.get(sort_by, "term_number")
        queryset = queryset.order_by(order_field, "id")
        return self.get_paginated_response(queryset, TermSettingsSerializer, request)

    def post(self, request):
        if isinstance(request.data, list):
            if not request.data:
                return Response([], status=status.HTTP_200_OK)

            academic_year_ids = {item.get("academic_year") for item in request.data if item.get("academic_year")}
            if not academic_year_ids:
                return Response(
                    {"success": False, "message": "academic_year is required for all terms."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if len(academic_year_ids) != 1:
                return Response(
                    {"success": False, "message": "All terms in a bulk save must belong to the exact same Academic Year."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            academic_year_id = list(academic_year_ids)[0]

            from django.db import transaction
            try:
                with transaction.atomic():
                    # Get existing terms for this academic_year belonging to the user's school
                    existing_terms = TermSettings.objects.filter(
                        academic_year_id=academic_year_id,
                        academic_year__school=request.user.school
                    )
                    existing_map = {item.term_number: item for item in existing_terms}

                    incoming_term_numbers = set()
                    saved_data = []

                    create_count = 0
                    update_count = 0
                    no_change_count = 0
                    delete_count = 0

                    for term_data in request.data:
                        term_num = term_data.get("term_number")
                        if term_num is None:
                            return refuse({"success": False, "message": "term_number is required for all elements."})
                        incoming_term_numbers.add(term_num)

                        existing_obj = existing_map.get(term_num)
                        if existing_obj:
                            from datetime import datetime, date
                            def parse_date(date_val):
                                if isinstance(date_val, (date, datetime)):
                                    return date_val
                                if isinstance(date_val, str):
                                    try:
                                        return datetime.strptime(date_val.strip(), "%Y-%m-%d").date()
                                    except ValueError:
                                        pass
                                return None

                            income_start = parse_date(term_data.get("start_date"))
                            income_end = parse_date(term_data.get("end_date"))
                            income_due = parse_date(term_data.get("default_due_date"))
                            income_name = (term_data.get("term_name") or "").strip()

                            is_changed = (
                                existing_obj.term_name.strip() != income_name or
                                existing_obj.start_date != income_start or
                                existing_obj.end_date != income_end or
                                existing_obj.default_due_date != income_due
                            )

                            if is_changed:
                                serializer = TermSettingsSerializer(
                                    existing_obj,
                                    data=term_data,
                                    partial=True,
                                    context={"request": request}
                                )
                                if not serializer.is_valid():
                                    return refuse({
                                            "success": False,
                                            "message": f"Validation failed at term {term_num}.",
                                            "errors": serializer.errors,
                                        })
                                serializer.save()
                                saved_data.append(serializer.data)
                                update_count += 1
                            else:
                                serializer = TermSettingsSerializer(existing_obj)
                                saved_data.append(serializer.data)
                                no_change_count += 1
                        else:
                            serializer = TermSettingsSerializer(
                                data=term_data,
                                context={"request": request}
                            )
                            if not serializer.is_valid():
                                return refuse({
                                        "success": False,
                                        "message": f"Validation failed at term {term_num}.",
                                        "errors": serializer.errors,
                                    })
                            serializer.save(created_by=request.user)
                            saved_data.append(serializer.data)
                            create_count += 1

                    # Delete any terms that were NOT in the incoming request payload
                    to_delete = existing_terms.exclude(term_number__in=incoming_term_numbers)
                    delete_count = to_delete.count()
                    if delete_count > 0:
                        to_delete.delete()

                return Response(saved_data, status=status.HTTP_201_CREATED)
            except Exception as e:
                return Response(
                    {"success": False, "message": f"Failed bulk save: {str(e)}"},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        serializer = TermSettingsSerializer(data=request.data, context={"request": request})
        if serializer.is_valid():
            serializer.save(created_by=request.user)
            return Response(serializer.data, status=status.HTTP_201_CREATED)
        return Response(
            {"success": False, "message": "Validation failed.", "errors": serializer.errors},
            status=status.HTTP_400_BAD_REQUEST,
        )

class TermSettingsDetailAPIView(BaseFeeAPIView):
    def get_object(self, pk, user):
        return get_object_or_404(TermSettings, pk=pk, academic_year__school=user.school)

    def get(self, request, pk):
        term_setting = self.get_object(pk, request.user)
        serializer = TermSettingsSerializer(term_setting)
        return Response(serializer.data)

    def put(self, request, pk):
        term_setting = self.get_object(pk, request.user)
        serializer = TermSettingsSerializer(term_setting, data=request.data, context={"request": request})
        if serializer.is_valid():
            serializer.save()
            return Response(serializer.data)
        return Response(
            {"success": False, "message": "Validation failed.", "errors": serializer.errors},
            status=status.HTTP_400_BAD_REQUEST,
        )

    def patch(self, request, pk):
        term_setting = self.get_object(pk, request.user)
        serializer = TermSettingsSerializer(term_setting, data=request.data, partial=True, context={"request": request})
        if serializer.is_valid():
            serializer.save()
            return Response(serializer.data)
        return Response(
            {"success": False, "message": "Validation failed.", "errors": serializer.errors},
            status=status.HTTP_400_BAD_REQUEST,
        )

    def delete(self, request, pk):
        term_setting = self.get_object(pk, request.user)
        term_setting.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

# --- Fee Schedule Views ---

class FeeScheduleListCreateAPIView(BaseFeeAPIView):
    def get(self, request):
        queryset = FeeSchedule.objects.filter(academic_year__school=request.user.school, is_deleted=False)
        search = (request.query_params.get("search") or "").strip()
        if search:
            queryset = queryset.filter(
                Q(fee_group__name__icontains=search) | Q(fee_type__name__icontains=search) | Q(academic_year__name__icontains=search)
            )
        status_filter = (request.query_params.get("status") or "").strip().lower()
        if status_filter in {"active", "inactive"}:
            queryset = queryset.filter(status=status_filter)
        sort_by = (request.query_params.get("sort_by") or "created_at").strip().lower()
        sort_map = {"created_at": "created_at", "updated_at": "updated_at", "amount": "amount", "fee_group": "fee_group__name", "fee_type": "fee_type__name"}
        order_field = sort_map.get(sort_by, "created_at")
        queryset = queryset.order_by(f"-{order_field}", "id")
        return self.get_paginated_response(queryset, FeeScheduleSerializer, request)

    def post(self, request):
        serializer = FeeScheduleSerializer(data=request.data, context={"request": request})
        if serializer.is_valid():
            serializer.save(created_by=request.user)
            return Response(serializer.data, status=status.HTTP_201_CREATED)
        return Response(
            {"success": False, "message": "Validation failed.", "errors": serializer.errors},
            status=status.HTTP_400_BAD_REQUEST,
        )

class FeeScheduleDetailAPIView(BaseFeeAPIView):
    def get_object(self, pk, user):
        return get_object_or_404(FeeSchedule, pk=pk, academic_year__school=user.school, is_deleted=False)

    def get(self, request, pk):
        schedule = self.get_object(pk, request.user)
        serializer = FeeScheduleSerializer(schedule)
        return Response(serializer.data)

    def put(self, request, pk):
        schedule = self.get_object(pk, request.user)
        serializer = FeeScheduleSerializer(schedule, data=request.data, context={"request": request})
        if serializer.is_valid():
            serializer.save(updated_by=request.user)
            return Response(serializer.data)
        return Response(
            {"success": False, "message": "Validation failed.", "errors": serializer.errors},
            status=status.HTTP_400_BAD_REQUEST,
        )

    def patch(self, request, pk):
        schedule = self.get_object(pk, request.user)
        serializer = FeeScheduleSerializer(schedule, data=request.data, partial=True, context={"request": request})
        if serializer.is_valid():
            serializer.save(updated_by=request.user)
            return Response(serializer.data)
        return Response(
            {"success": False, "message": "Validation failed.", "errors": serializer.errors},
            status=status.HTTP_400_BAD_REQUEST,
        )

    def delete(self, request, pk):
        schedule = self.get_object(pk, request.user)
        has_assignments = FeeAssignment.objects.filter(fees_type=schedule.fee_type).exists()
        has_payments = Payment.objects.filter(assignment__fees_type=schedule.fee_type).exists()
        
        if has_assignments or has_payments:
            return Response(
                {"success": False, "message": "Deletion blocked.", "errors": {"detail": ["Cannot delete. This fee schedule is already in use."]}},
                status=status.HTTP_400_BAD_REQUEST,
            )

        schedule.is_deleted = True
        schedule.status = "inactive"
        schedule.deleted_by = request.user
        schedule.deleted_at = timezone.now()
        schedule.save(update_fields=["is_deleted", "status", "deleted_by", "deleted_at", "updated_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)

# --- Concession Rule Views ---

class ConcessionRuleListCreateAPIView(BaseFeeAPIView):
    def get(self, request):
        queryset = ConcessionRule.objects.filter(academic_year__school=request.user.school, is_deleted=False)
        search = (request.query_params.get("search") or "").strip()
        if search:
            queryset = queryset.filter(Q(name__icontains=search) | Q(applies_to__icontains=search))
        status_filter = (request.query_params.get("status") or "").strip().lower()
        if status_filter in {"active", "inactive"}:
            queryset = queryset.filter(status=status_filter)
        queryset = queryset.order_by("name", "id")
        return self.get_paginated_response(queryset, ConcessionRuleSerializer, request)

    def post(self, request):
        from django.db import IntegrityError
        serializer = ConcessionRuleSerializer(data=request.data, context={"request": request})
        if serializer.is_valid():
            try:
                serializer.save(created_by=request.user)
            except IntegrityError:
                return Response(
                    {"success": False, "message": "Validation failed.", "errors": {"name": ["A rule with this name already exists for the academic year."]}},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            return Response(serializer.data, status=status.HTTP_201_CREATED)
        return Response(
            {"success": False, "message": "Validation failed.", "errors": serializer.errors},
            status=status.HTTP_400_BAD_REQUEST,
        )

class ConcessionRuleDetailAPIView(BaseFeeAPIView):
    def get_object(self, pk, user):
        return get_object_or_404(ConcessionRule, pk=pk, academic_year__school=user.school, is_deleted=False)

    def get(self, request, pk):
        rule = self.get_object(pk, request.user)
        return Response(ConcessionRuleSerializer(rule).data)

    def patch(self, request, pk):
        rule = self.get_object(pk, request.user)
        serializer = ConcessionRuleSerializer(rule, data=request.data, partial=True, context={"request": request})
        if serializer.is_valid():
            serializer.save(updated_by=request.user)
            return Response(serializer.data)
        return Response(
            {"success": False, "message": "Validation failed.", "errors": serializer.errors},
            status=status.HTTP_400_BAD_REQUEST,
        )

    def delete(self, request, pk):
        rule = self.get_object(pk, request.user)
        rule.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

# --- Late Fee Rule Views ---

class LateFeeRuleListCreateAPIView(BaseFeeAPIView):
    def get(self, request):
        queryset = LateFeeRule.objects.filter(academic_year__school=request.user.school, is_deleted=False)
        search = (request.query_params.get("search") or "").strip()
        if search:
            queryset = queryset.filter(Q(name__icontains=search) | Q(penalty_rule__icontains=search))
        status_filter = (request.query_params.get("status") or "").strip().lower()
        if status_filter in {"active", "inactive"}:
            queryset = queryset.filter(status=status_filter)
        queryset = queryset.order_by("name", "id")
        return self.get_paginated_response(queryset, LateFeeRuleSerializer, request)

    def post(self, request):
        from django.db import IntegrityError
        serializer = LateFeeRuleSerializer(data=request.data, context={"request": request})
        if serializer.is_valid():
            try:
                serializer.save(created_by=request.user)
            except IntegrityError:
                return Response(
                    {"success": False, "message": "Validation failed.", "errors": {"name": ["A rule with this name already exists for the academic year."]}},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            return Response(serializer.data, status=status.HTTP_201_CREATED)
        return Response(
            {"success": False, "message": "Validation failed.", "errors": serializer.errors},
            status=status.HTTP_400_BAD_REQUEST,
        )

class LateFeeRuleDetailAPIView(BaseFeeAPIView):
    def get_object(self, pk, user):
        return get_object_or_404(LateFeeRule, pk=pk, academic_year__school=user.school, is_deleted=False)

    def get(self, request, pk):
        rule = self.get_object(pk, request.user)
        return Response(LateFeeRuleSerializer(rule).data)

    def patch(self, request, pk):
        rule = self.get_object(pk, request.user)
        serializer = LateFeeRuleSerializer(rule, data=request.data, partial=True, context={"request": request})
        if serializer.is_valid():
            serializer.save(updated_by=request.user)
            return Response(serializer.data)
        return Response(
            {"success": False, "message": "Validation failed.", "errors": serializer.errors},
            status=status.HTTP_400_BAD_REQUEST,
        )

    def delete(self, request, pk):
        rule = self.get_object(pk, request.user)
        rule.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class PaymentReconciliationListCreateAPIView(BaseFeeAPIView):
    write_code = "fees.fees_collection.view"

    def get(self, request):
        qs = PaymentReconciliation.objects.filter(school=request.user.school)
        return self.get_paginated_response(qs, PaymentReconciliationSerializer, request)

    def post(self, request):
        serializer = PaymentReconciliationSerializer(data=request.data)
        if serializer.is_valid():
            serializer.save(school=request.user.school, created_by=request.user)
            return Response(serializer.data, status=status.HTTP_201_CREATED)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


class PaymentReconciliationDetailAPIView(BaseFeeAPIView):
    write_code = "fees.fees_collection.view"

    def get_object(self, pk, user):
        return get_object_or_404(PaymentReconciliation, pk=pk, school=user.school)

    def patch(self, request, pk):
        rec = self.get_object(pk, request.user)
        serializer = PaymentReconciliationSerializer(rec, data=request.data, partial=True)
        if serializer.is_valid():
            serializer.save()
            return Response(serializer.data)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    def delete(self, request, pk):
        rec = self.get_object(pk, request.user)
        rec.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


# ─── Dues & Reminders views ───────────────────────────────────────────────────

class DuesSummaryAPIView(BaseFeeAPIView):
    def get(self, request):
        school = request.user.school
        today = school_today()
        qs = overdue_fees(school.pk)

        total_overdue = qs.aggregate(total=Sum('net_due_val'))['total'] or Decimal('0.00')
        students_with_dues = qs.values('student_id').distinct().count()

        # Average days overdue, weighted by the money owed (same rule as the reminders list)
        owed = {}
        for student_id, due_date, amount in qs.values_list('student_id', 'due_date', 'net_due_val'):
            first, total = owed.get(student_id, (due_date, Decimal('0.00')))
            owed[student_id] = (min(first, due_date), total + amount)
        weighted = sum(((today - first).days * total for first, total in owed.values()), Decimal('0.00'))
        avg_days = int(weighted / total_overdue) if total_overdue else 0

        # % collected = collected / total assigned (explicit output_field required)
        all_assignments = FeeAssignment.objects.filter(student__school=school)
        total_assigned = all_assignments.aggregate(
            s=Sum(
                ExpressionWrapper(
                    F('amount') - F('discount_amount') - F('concession_amount'),
                    output_field=DecimalField(max_digits=12, decimal_places=2),
                )
            )
        )['s'] or Decimal('0.00')
        # Fees that are not due yet are not "collected": count only money received.
        collected = Payment.objects.filter(
            assignment__student__school=school, status='posted'
        ).aggregate(s=Sum('amount_paid'))['s'] or Decimal('0.00')
        pct_collected = round(float(collected) / float(total_assigned) * 100, 1) if total_assigned > 0 else 0.0

        return Response({
            'total_overdue_amount': str(total_overdue),
            'students_with_dues': students_with_dues,
            'avg_days_overdue': avg_days,
            'pct_collected': pct_collected,
        })


def due_tier(days):
    """1: up to 15 days late, 2: up to 30, 3: more."""
    return 1 if days <= 15 else 2 if days <= 30 else 3


def late_fee_of(rule, days):
    """What the school's late-fee rule comes to after `days`. None when the rule is not a plain amount per day."""
    if rule is None:
        return None
    chargeable = max(days - rule.grace_period_days, 0)
    per_day = None if "%" in rule.penalty_rule or "day" not in rule.penalty_rule.lower() else _parse_daily_penalty(rule.penalty_rule)
    amount = None
    if per_day:
        amount = per_day * chargeable if rule.cap_amount is None else min(per_day * chargeable, rule.cap_amount)
    return {
        "rule": rule.penalty_rule, "grace_days": rule.grace_period_days, "cap": rule.cap_amount and str(rule.cap_amount),
        "chargeable_days": chargeable, "amount": None if amount is None else str(amount.quantize(Decimal("0.01"))),
    }


class DuesByClassAPIView(BaseFeeAPIView):
    """Everyone with a fee past its due date, by class. A student stands in one tier only: that of their oldest unpaid fee."""

    REMINDERS = ("reminder", "sms", "email")

    def get(self, request):
        school, today = request.user.school, school_today()
        wanted = request.query_params.get("tier")

        owing = {}
        fees = overdue_fees(school.pk, today).select_related("student__current_section", "student__guardian").order_by("due_date", "id")
        for fee in fees:
            one = owing.setdefault(fee.student_id, {"student": fee.student, "oldest": fee.due_date, "amount": Decimal("0.00"), "fees": []})
            one["amount"] += fee.net_due_val
            one["fees"].append({
                "id": fee.pk, "name": fee.fees_type.name, "due_date": fee.due_date.isoformat(), "amount": f"{fee.net_due_val:.2f}",
                "paid": f"{fee.total_posted:.2f}", "days_overdue": (today - fee.due_date).days,
            })

        reminded, contacts = {}, {}
        for note in DueInteraction.objects.filter(student_id__in=owing).order_by("created_at", "id"):  # the latest one stays
            contacts[note.student_id] = note
            if note.interaction_type in self.REMINDERS:
                reminded[note.student_id] = note

        rule = LateFeeRule.objects.filter(academic_year__school=school, status="active", is_deleted=False).order_by(
            "-academic_year__is_current", "name").first()
        day = lambda moment: moment.astimezone(SCHOOL_TZ).date().isoformat()
        groups = {}
        for student_id, one in owing.items():
            student, days = one["student"], (today - one["oldest"]).days
            tier = due_tier(days)
            if wanted in ("1", "2", "3") and tier != int(wanted):
                continue
            place, section, guardian, last = student.current_class, student.current_section, student.guardian, contacts.get(student_id)
            groups.setdefault(student.current_class_id, []).append({
                "id": str(student_id),
                "name": f"{student.first_name} {student.last_name}".strip(),
                "admNo": student.admission_no or f"STU-{student_id}",
                "cls": place.name if place else "No class",
                "section": section.name if section else "",
                "guardian": guardian.full_name if guardian else "",
                "phone": guardian.phone if guardian else "",
                "has_login": bool(guardian and guardian.user_id),
                "amount_due": f"{one['amount']:.2f}",
                "days_overdue": days,
                "tier": tier,
                "fees": one["fees"],
                "late_fee": late_fee_of(rule, days),
                "last_reminder": day(reminded[student_id].created_at) if student_id in reminded else None,
                "last_contact": day(last.created_at) if last else None,
                "last_note": last.note if last else "",
                "agreed_amount": str(last.agreed_amount) if last and last.agreed_amount is not None else None,
                "agreed_date": last.agreed_date.isoformat() if last and last.agreed_date else None,
                "is_resolved": last.is_resolved if last else False,
            })

        totals = dict(Student.objects.filter(school=school, current_class_id__in=[pk for pk in groups if pk], status="active", is_deleted=False)
                      .order_by().values_list("current_class_id").annotate(n=Count("id")))
        charged = dict(FeeAssignment.objects.filter(student__school=school, student__current_class_id__in=[pk for pk in groups if pk],
                                                    student__status="active", student__is_deleted=False, academic_year__is_current=True)
                       .order_by().values_list("student__current_class_id").annotate(n=Count("student_id", distinct=True)))
        order = {pk: n for n, pk in enumerate(Class.objects.filter(school=school).order_by("numeric_order", "name").values_list("pk", flat=True))}
        return Response([
            {
                "id": pk,
                "cls": students[0]["cls"],
                "total_students": totals.get(pk, len(students)),
                "assigned_students": charged.get(pk, len(students)),
                "amount_due": f"{sum(Decimal(row['amount_due']) for row in students):.2f}",
                "students": sorted(students, key=lambda row: (-row["days_overdue"], row["name"])),
            }
            for pk, students in sorted(groups.items(), key=lambda item: order.get(item[0], len(order)))
        ])


class DueInteractionListCreateAPIView(BaseFeeAPIView):
    write_code = "fees.fees_due.view"

    def get(self, request):
        school = request.user.school
        student_id = request.query_params.get('student')
        qs = DueInteraction.objects.filter(student__school=school).select_related("created_by")
        if student_id:
            qs = qs.filter(student_id=student_id)
        serializer = DueInteractionSerializer(qs.order_by('-created_at'), many=True)
        return Response(serializer.data)

    def post(self, request):
        serializer = DueInteractionSerializer(data=request.data, context={'request': request})
        if serializer.is_valid():
            serializer.save(created_by=request.user)
            return Response(serializer.data, status=status.HTTP_201_CREATED)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


class DuesResolveAPIView(BaseFeeAPIView):
    """Closes a student's dues. With `write_off` the money is given up on the fees themselves, which needs the right to settle dues."""
    write_code = "fees.fees_due.view"

    @transaction.atomic
    def post(self, request):
        student_id = request.data.get('student_id')
        if not str(student_id or '').isdigit():
            return Response({'error': 'student_id is required'}, status=status.HTTP_400_BAD_REQUEST)
        # Verify student belongs to school
        student = get_object_or_404(Student, id=student_id, school=request.user.school)
        note = str(request.data.get('note') or '').strip() or 'Marked as resolved'
        waived = None
        if request.data.get('write_off') is True:
            if not user_may(request, YearEndResolveAPIView.write_code):
                return Response({'detail': 'Your role cannot write off fees. Ask the school admin.'}, status=status.HTTP_403_FORBIDDEN)
            waived = FeeService.waive_dues(student=student, user=request.user, reason=note)
            if not waived:
                return Response({'detail': 'This student has no overdue fee left to write off.'}, status=status.HTTP_400_BAD_REQUEST)
        interaction = DueInteraction.objects.create(
            student=student,
            interaction_type='resolved',
            note=note,
            is_resolved=True,
            created_by=request.user,
        )
        return Response(
            {**DueInteractionSerializer(interaction).data, 'waived': None if waived is None else f'{waived:.2f}'}, status=status.HTTP_201_CREATED)


class DuesSendReminderAPIView(BaseFeeAPIView):
    """
    Tells the parents, by bell and e-mail. `sent` counts those a message went to. Parents without a login cannot get one:
    they come back in `not_reached`, so the office can call them.
    """
    write_code = "fees.fees_due.view"

    def post(self, request):
        ids = [int(one) for one in request.data.get('student_ids') or [] if str(one).isdigit()]
        message = str(request.data.get('message') or '').strip()
        if not ids:
            return Response({'error': 'student_ids is required'}, status=status.HTTP_400_BAD_REQUEST)
        from apps.communication import events
        created, not_reached = [], []
        for student in Student.objects.filter(id__in=ids, school=request.user.school).select_related('school', 'guardian__user'):
            parent = student.guardian.user if student.guardian_id else None
            if parent is None or not parent.is_active:
                not_reached.append({
                    'id': str(student.pk), 'name': f'{student.first_name} {student.last_name}'.strip(),
                    'phone': student.guardian.phone if student.guardian_id else '',
                })
                continue
            events.fee_reminder(student, message)
            created.append(DueInteraction.objects.create(
                student=student, interaction_type='reminder', note=message or 'Reminder sent', created_by=request.user,
            ).pk)
        return Response({'sent': len(created), 'interaction_ids': created, 'not_reached': not_reached})


class DuesExportCSVAPIView(BaseFeeAPIView):
    def get(self, request):
        school = request.user.school
        today = school_today()
        qs = overdue_fees(school.pk)

        response = HttpResponse(content_type='text/csv')
        response['Content-Disposition'] = 'attachment; filename="dues-report.csv"'

        writer = csv.writer(response)
        writer.writerow(['Student Name', 'Admission No', 'Class', 'Fee Type', 'Due Date', 'Days Overdue', 'Amount Due'])

        for a in qs.select_related('fees_type'):
            stu = a.student
            days_overdue = (today - a.due_date).days if a.due_date else 0
            writer.writerow([
                stu.full_name if hasattr(stu, 'full_name') else f"{stu.first_name} {stu.last_name}".strip(),
                stu.admission_no or f'STU-{stu.id}',
                stu.current_class.name if stu.current_class else '—',
                a.fees_type.name if a.fees_type else '—',
                a.due_date.isoformat() if a.due_date else '—',
                days_overdue,
                str(a.net_due_val),
            ])

        return response


class YearEndReportCSVAPIView(BaseFeeAPIView):
    """Generate CSV reports for the Year-End page."""
    def get(self, request):
        school = request.user.school
        today  = school_today()
        report_type = request.query_params.get('report_type', 'fee_collection_summary')
        filename_map = {
            'fee_collection_summary':    'fee-collection-summary',
            'class_wise_report':         'class-wise-report',
            'outstanding_dues':          'outstanding-dues',
            'concession_report':         'concession-report',
            'payment_method_breakdown':  'payment-method-breakdown',
        }
        filename = filename_map.get(report_type, report_type)
        response = HttpResponse(content_type='text/csv')
        response['Content-Disposition'] = f'attachment; filename="{filename}.csv"'
        writer = csv.writer(response)

        if report_type == 'fee_collection_summary':
            writer.writerow(['Fee Type', 'Total Assigned (₹)', 'Discount & Concession (₹)', 'Total Collected (₹)', 'Total Outstanding (₹)', 'No. of Students'])
            posted_sum = Subquery(
                Payment.objects.filter(
                    assignment=OuterRef('pk'),
                    status='posted',
                ).values('assignment').annotate(s=Sum('amount_paid')).values('s')
            )
            qs = (FeeAssignment.objects
                  .filter(academic_year__school=school)
                  .select_related('fees_type')
                  .annotate(total_posted=Coalesce(posted_sum, Decimal('0.00'))))
            fee_map: dict = {}
            for a in qs:
                ft = a.fees_type.name if a.fees_type else '—'
                paid = a.total_posted
                net  = a.amount - a.discount_amount - a.concession_amount
                due  = max(Decimal('0.00'), net - paid)
                if ft not in fee_map:
                    fee_map[ft] = {'assigned': Decimal('0'), 'off': Decimal('0'), 'paid': Decimal('0'), 'due': Decimal('0'), 'students': set()}
                fee_map[ft]['assigned'] += a.amount
                fee_map[ft]['off']      += a.amount - net
                fee_map[ft]['paid']     += paid
                fee_map[ft]['due']      += due
                fee_map[ft]['students'].add(a.student_id)
            for ft_name, d in sorted(fee_map.items()):
                writer.writerow([ft_name, str(d['assigned']), str(d['off']), str(d['paid']), str(d['due']), len(d['students'])])

        elif report_type == 'class_wise_report':
            writer.writerow(['Class', 'No. of Students', 'Total Assigned (₹)', 'Discount & Concession (₹)', 'Total Collected (₹)', 'Total Outstanding (₹)'])
            posted_sum = Subquery(
                Payment.objects.filter(
                    assignment=OuterRef('pk'),
                    status='posted',
                ).values('assignment').annotate(s=Sum('amount_paid')).values('s')
            )
            qs = (FeeAssignment.objects
                  .filter(academic_year__school=school)
                  .select_related('student__current_class')
                  .annotate(total_posted=Coalesce(posted_sum, Decimal('0.00'))))
            cls_map: dict = {}
            for a in qs:
                cls = a.student.current_class.name if a.student.current_class else '—'
                paid = a.total_posted
                net  = a.amount - a.discount_amount - a.concession_amount
                due  = max(Decimal('0.00'), net - paid)
                if cls not in cls_map:
                    cls_map[cls] = {'assigned': Decimal('0'), 'off': Decimal('0'), 'paid': Decimal('0'), 'due': Decimal('0'), 'students': set()}
                cls_map[cls]['assigned'] += a.amount
                cls_map[cls]['off']      += a.amount - net
                cls_map[cls]['paid']     += paid
                cls_map[cls]['due']      += due
                cls_map[cls]['students'].add(a.student_id)
            for cls_name, d in sorted(cls_map.items()):
                writer.writerow([cls_name, len(d['students']), str(d['assigned']), str(d['off']), str(d['paid']), str(d['due'])])

        elif report_type == 'outstanding_dues':
            writer.writerow(['Student Name', 'Admission No', 'Class', 'Fee Type', 'Due Date', 'Days Overdue', 'Amount Due (₹)'])
            qs = overdue_fees(school.pk)
            for a in qs.select_related('fees_type', 'student__current_class'):
                stu = a.student
                days_overdue = (today - a.due_date).days if a.due_date else 0
                writer.writerow([
                    stu.full_name if hasattr(stu, 'full_name') else f"{stu.first_name} {stu.last_name}".strip(),
                    stu.admission_no or f'STU-{stu.id}',
                    stu.current_class.name if stu.current_class else '—',
                    a.fees_type.name if a.fees_type else '—',
                    a.due_date.isoformat() if a.due_date else '—',
                    days_overdue,
                    str(a.net_due_val),
                ])

        elif report_type == 'concession_report':
            writer.writerow(['Student Name', 'Admission No', 'Class', 'Fee Type', 'Original Amount (₹)', 'Discount (₹)', 'Concession (₹)', 'Net Amount (₹)'])
            qs = (FeeAssignment.objects
                  .filter(academic_year__school=school)
                  .exclude(discount_amount=Decimal('0.00'), concession_amount=Decimal('0.00'))
                  .select_related('fees_type', 'student__current_class')
                  .order_by('student__first_name'))
            for a in qs:
                stu = a.student
                writer.writerow([
                    stu.full_name if hasattr(stu, 'full_name') else f"{stu.first_name} {stu.last_name}".strip(),
                    stu.admission_no or f'STU-{stu.id}',
                    stu.current_class.name if stu.current_class else '—',
                    a.fees_type.name if a.fees_type else '—',
                    str(a.amount),
                    str(a.discount_amount),
                    str(a.concession_amount),
                    str(a.amount - a.discount_amount - a.concession_amount),
                ])

        elif report_type == 'payment_method_breakdown':
            writer.writerow(['Payment Method', 'No. of Transactions', 'Total Amount (₹)'])
            qs = Payment.objects.filter(
                assignment__academic_year__school=school,
                status='posted'
            )
            method_map: dict = {}
            method_display = dict(Payment.METHOD_CHOICES)
            for p in qs:
                m = method_display.get(p.method, p.method)
                if m not in method_map:
                    method_map[m] = {'count': 0, 'total': Decimal('0')}
                method_map[m]['count'] += 1
                method_map[m]['total'] += p.amount_paid
            for method, d in sorted(method_map.items()):
                writer.writerow([method, d['count'], str(d['total'])])

        return response



class YearEndGroupAmountsAPIView(BaseFeeAPIView):
    """
    GET  ?group_id=<id>  — fee types for that group with current amounts.
    """

    def get(self, request):
        group_id = request.query_params.get('group_id')
        if not group_id:
            return Response({'error': 'group_id is required'}, status=status.HTTP_400_BAD_REQUEST)

        school = request.user.school
        group = get_object_or_404(FeesGroup, pk=group_id, academic_year__school=school)

        # ── Build name variants (handles "Day Scholar Fee" ↔ "Day Scholar" mismatch) ──
        raw = group.name.strip()
        base = raw
        for suffix in (' fees', ' fee'):
            if raw.lower().endswith(suffix):
                base = raw[: len(raw) - len(suffix)].strip()
                break

        group_name_q = Q(name__iexact=raw)
        if base != raw:
            group_name_q |= Q(name__iexact=base)
            group_name_q |= Q(name__iexact=base + ' Fee')
            group_name_q |= Q(name__iexact=base + ' Fees')

        # ── Find all relevant group IDs (same year, name variants) ──
        relevant_group_ids = list(
            FeesGroup.objects
            .filter(group_name_q, academic_year=group.academic_year)
            .values_list('id', flat=True)
        )

        # ── Get fee types exactly as Fee Configuration does: via group-specific schedules ──
        # This guarantees the modal matches Fee Configuration — only fee types that have an
        # active schedule for one of these groups are shown (universal/ungrouped schedules excluded).
        ft_ids = list(
            FeeSchedule.objects
            .filter(fee_group_id__in=relevant_group_ids, is_deleted=False)
            .values_list('fee_type_id', flat=True)
            .distinct()
        )

        fee_types = list(
            FeesType.objects
            .filter(id__in=ft_ids)
            .order_by('name')
        )

        result = []
        for ft in fee_types:
            # Prefer group-specific schedule; fall back to group-agnostic schedule
            schedules = (
                FeeSchedule.objects
                .filter(fee_type=ft, fee_group=group, is_deleted=False)
                .order_by('due_date')
            )
            if not schedules.exists():
                schedules = (
                    FeeSchedule.objects
                    .filter(fee_type=ft, fee_group__isnull=True, is_deleted=False)
                    .order_by('due_date')
                )
            if not schedules.exists():
                # last resort: any non-deleted schedule for this fee type
                schedules = (
                    FeeSchedule.objects
                    .filter(fee_type=ft, is_deleted=False)
                    .order_by('due_date')
                )

            if schedules.exists():
                if ft.default_structure == 'term_wise':
                    s = schedules.first()
                    if s.term_breakdown:
                        parts = []
                        for t in s.term_breakdown:
                            try:
                                parts.append(Decimal(str(t.get('amount', 0))))
                            except Exception:
                                pass
                        if parts:
                            total     = sum(parts)
                            breakdown = ' + '.join([f'₹{int(p):,}' for p in parts]) + ' (terms)'
                        else:
                            total     = s.amount
                            breakdown = f'₹{int(total):,} (term-wise)'
                    elif schedules.count() > 1:
                        total     = sum(sc.amount for sc in schedules)
                        breakdown = ' + '.join([f'₹{int(sc.amount):,}' for sc in schedules]) + ' (terms)'
                    else:
                        total     = s.amount
                        breakdown = f'₹{int(total):,} (term-wise)'
                    badge = 'term_wise'
                else:
                    total = sum(s.amount for s in schedules)
                    s     = schedules.first()
                    freq  = (s.collection_frequency or 'custom').replace('_', '-')
                    breakdown = f'₹{int(total):,} ({freq})'
                    badge     = s.collection_frequency or 'custom'
            else:
                # No schedule at all — use base amount stored on the fee type
                total     = ft.amount or Decimal('0')
                breakdown = f'₹{int(total):,} (custom)'
                badge     = ft.default_structure or 'custom'

            result.append({
                'id':            ft.id,
                'name':          ft.name,
                'breakdown':     breakdown,
                'current_total': str(total),
                'schedule_type': badge,
                'new_amount':    str(total),
                'is_deleted':    ft.is_deleted,
            })

        return Response({
            'group_id':   group.id,
            'group_name': group.name,
            'fee_types':  result,
        })

class YearEndResolveAPIView(BaseFeeAPIView):
    """Settles what students still owe at year end: carry it forward, waive it, or note a legal follow-up."""
    write_code = "fees.fees_carry_forward.view"

    REASONS = {'writeoff': 'Balance written off at year end.', 'scholarship': 'Scholarship / waiver given at year end.'}

    @transaction.atomic
    def post(self, request):
        school = request.user.school
        resolution = request.data.get('resolution')
        students = Student.objects.filter(school=school, pk__in=request.data.get('student_ids') or [])
        if not students:
            return Response({'detail': 'Choose at least one student.'}, status=status.HTTP_400_BAD_REQUEST)

        if resolution == 'carry':
            to_year = AcademicYear.objects.filter(school=school).order_by('-start_date', '-pk').first()
            result = FeeService.carry_forward_dues(
                to_academic_year=to_year, students=students, user=request.user,
                due_date=max(to_year.start_date, school_today()),
            )
            if not result['assignments_created']:
                return Response(
                    {'detail': f'These dues already belong to {to_year.name}. Create the next academic year first (Archive & Rollover), then carry them forward.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            return Response({'message': result['message']})

        if resolution in self.REASONS:
            waived = sum(
                (FeeService.waive_dues(student=student, user=request.user, reason=self.REASONS[resolution]) for student in students),
                Decimal('0.00'),
            )
            return Response({'message': f'Rs. {waived:,.2f} waived for {len(students)} student{"" if len(students) == 1 else "s"}.'})

        if resolution == 'legal':
            DueInteraction.objects.bulk_create([
                DueInteraction(student=student, interaction_type='note', note='Legal follow-up started at year end.', created_by=request.user)
                for student in students
            ])
            return Response({'message': f'Legal follow-up noted for {len(students)} student{"" if len(students) == 1 else "s"}.'})

        return Response({'detail': 'Choose how to settle the dues.'}, status=status.HTTP_400_BAD_REQUEST)


class YearEndRolloverAPIView(BaseFeeAPIView):
    write_code = "fees.fees_carry_forward.view"

    """Execute the year-end rollover: creates the next AcademicYear and
    copies the selected fee groups with their fee types and schedules forward.

    `amounts` ({fee type id: new yearly amount}) raises or lowers fees on the
    way; due dates and term amounts move along in the same proportion.
    """

    def post(self, request):
        school = request.user.school
        if not school:
            return Response({'error': 'No school on this account.'}, status=status.HTTP_400_BAD_REQUEST)

        next_year_name = (request.data.get('next_year_name') or '').strip()
        rollover_date_raw = (request.data.get('rollover_date') or '').strip()
        group_ids = request.data.get('group_ids') or []
        try:
            amounts = {int(key): Decimal(str(value)).quantize(Decimal('0.01')) for key, value in (request.data.get('amounts') or {}).items()}
        except (ArithmeticError, ValueError, AttributeError):
            return Response({'error': 'Enter the new amounts as numbers.'}, status=status.HTTP_400_BAD_REQUEST)
        if any(not value.is_finite() or value <= 0 for value in amounts.values()):
            return Response({'error': 'New amounts must be greater than 0.'}, status=status.HTTP_400_BAD_REQUEST)

        if not next_year_name:
            return Response({'error': 'next_year_name is required'}, status=status.HTTP_400_BAD_REQUEST)
        if not rollover_date_raw:
            return Response({'error': 'rollover_date is required'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            rollover_date = date.fromisoformat(rollover_date_raw)
        except ValueError:
            return Response({'error': 'rollover_date must be YYYY-MM-DD'}, status=status.HTTP_400_BAD_REQUEST)

        current_year = AcademicYear.objects.filter(school=school, is_current=True).order_by('-start_date').first()
        if not current_year:
            return Response({'error': 'No current academic year is set for this school.'}, status=status.HTTP_400_BAD_REQUEST)

        if AcademicYear.objects.filter(school=school, name=next_year_name).exists():
            return Response(
                {'error': f'Academic year "{next_year_name}" already exists.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        span_days = (current_year.end_date - current_year.start_date).days
        next_end_date = rollover_date + timedelta(days=span_days)

        groups_copied = 0
        types_copied = 0

        with transaction.atomic():
            new_year = AcademicYear.objects.create(
                school=school,
                name=next_year_name,
                board=current_year.board,
                number_of_terms=current_year.number_of_terms,
                start_date=rollover_date,
                end_date=next_end_date,
                is_current=True,
                is_active=True,
            )
            AcademicYear.objects.filter(pk=current_year.pk).update(is_current=False)

            old_groups = FeesGroup.objects.filter(
                id__in=group_ids, academic_year=current_year,
            ).prefetch_related('applicable_classes', 'fee_types')
            for old_group in old_groups:
                new_group = FeesGroup.objects.create(
                    academic_year=new_year,
                    name=old_group.name,
                    description=old_group.description,
                    is_active=old_group.is_active,
                    created_by=request.user,
                )
                new_group.applicable_classes.set(old_group.applicable_classes.all())
                groups_copied += 1
                for old_type in old_group.fee_types.filter(is_deleted=False).exclude(name='Previous Year Dues'):
                    self._copy_fee_type(old_type, new_group, new_year, amounts.get(old_type.pk), request.user)
                    types_copied += 1

        return Response({
            'success': True,
            'academic_year': {'id': new_year.id, 'name': new_year.name, 'start_date': str(new_year.start_date), 'end_date': str(new_year.end_date)},
            'archived_year': current_year.name,
            'groups_copied': groups_copied,
            'fee_types_copied': types_copied,
            'message': f'{next_year_name} created and set as current. {groups_copied} fee group(s) and {types_copied} fee type(s) copied over.',
        }, status=status.HTTP_201_CREATED)

    @staticmethod
    def _copy_fee_type(old_type, new_group, new_year, new_amount, user):
        schedules = list(old_type.schedules.filter(is_deleted=False))
        old_total = sum((schedule_total(s) for s in schedules), Decimal('0')) or old_type.amount
        ratio = new_amount / old_total if new_amount and old_total else Decimal('1')
        shift = new_year.start_date - old_type.academic_year.start_date
        cent = Decimal('0.01')

        def next_date(day):
            try:
                return day.replace(year=day.year + new_year.start_date.year - old_type.academic_year.start_date.year)
            except ValueError:  # 29 February
                return day + shift

        new_type = FeesType.objects.create(
            academic_year=new_year, fees_group=new_group, name=old_type.name, gl_code=old_type.gl_code,
            taxable=old_type.taxable, default_structure=old_type.default_structure, status=old_type.status,
            amount=(new_amount if new_amount and old_type.amount == old_total else (old_type.amount * ratio).quantize(cent)),
            description=old_type.description, is_active=old_type.is_active, created_by=user,
        )
        totals = split_amount((old_total * ratio).quantize(cent), [schedule_total(s) for s in schedules])
        for old, amount in zip(schedules, totals):
            terms = [dict(term) for term in old.term_breakdown or []]
            try:
                for term, part in zip(terms, split_amount(amount, [Decimal(str(t.get('amount') or 0)) for t in terms])):
                    term['amount'] = str(part)
                    if term.get('due_date'):
                        term['due_date'] = next_date(date.fromisoformat(str(term['due_date'])[:10])).isoformat()
            except (ArithmeticError, ValueError):
                terms = []
            FeeSchedule.objects.create(
                academic_year=new_year, fee_group=new_group if old.fee_group_id else None, fee_type=new_type, amount=amount,
                collection_frequency=old.collection_frequency, due_date=next_date(old.due_date),
                late_fee_applicable=old.late_fee_applicable, grace_period=old.grace_period, late_fee_rule=old.late_fee_rule,
                term_breakdown=terms, status=old.status, description=old.description, created_by=user,
            )


class TodayFeesSummaryAPIView(BaseFeeAPIView):
    """School-scoped 'Today's Fees' pulse widget — real collections, not mock
    data. The server may run anywhere, but this app
    only serves Indian schools, so "today" and the weekday comparison must
    be computed in India's actual local time.
    """

    def get(self, request):
        school = request.user.school
        if not school:
            return Response({'error': 'No school on this account.'}, status=status.HTTP_400_BAD_REQUEST)

        today = school_today()
        lookback_start = today - timedelta(days=56)  # ~8 weeks of same-weekday history

        rows = Payment.objects.filter(
            paid_between(lookback_start, today), student__school=school, status='posted',
        ).values_list('paid_at', 'amount_paid')

        daily_totals: dict = {}
        daily_counts: dict = {}
        for paid_at, amount in rows:
            d = paid_at.astimezone(SCHOOL_TZ).date()
            daily_totals[d] = daily_totals.get(d, Decimal('0')) + amount
            daily_counts[d] = daily_counts.get(d, 0) + 1

        today_total = daily_totals.get(today, Decimal('0'))
        today_count = daily_counts.get(today, 0)

        same_weekday_totals = [
            float(total) for d, total in daily_totals.items()
            if d != today and d.weekday() == today.weekday()
        ]
        avg = sum(same_weekday_totals) / len(same_weekday_totals) if same_weekday_totals else 0
        vs_avg_percent = round(((float(today_total) - avg) / avg) * 100) if avg > 0 else 0

        sparkline7d = [
            float(daily_totals.get(today - timedelta(days=i), Decimal('0')))
            for i in range(6, -1, -1)
        ]

        return Response({
            'collectedAmount': float(today_total),
            'transactionCount': today_count,
            'vsAvgPercent': vs_avg_percent,
            'vsAvgDay': today.strftime('%a'),
            'sparkline7d': sparkline7d,
        })
