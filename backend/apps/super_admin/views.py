"""Super Admin Console API views.

All endpoints are public-schema only and protected by IsSuperAdmin.
Tenant users must receive 403 responses.
"""

from __future__ import annotations

import csv
import io
import json
import secrets
import string
from datetime import date, timedelta
from uuid import uuid4

import yaml
from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import DatabaseError, transaction
from django.db.models import Count, Q, Sum
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import parsers, status
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.client_ip import client_ip
from apps.core.uploads import save_picture
from apps.access_control.permission_classes import IsSuperAdmin
from apps.hr.models import Staff
from apps.reports.export_utils import _cell
from apps.students.models import Student
from apps.tenancy.audit import log_audit
from apps.users.handoff import SECONDS, make_code
from apps.tenancy.models import (
    Domain,
    School,
    SchoolTenant,
    SuperAdminInvoice,
    SuperAdminPolicy,
    TenantAuditLog,
)
from apps.tenancy import billing
from apps.tenancy.notices import has_records, in_school
from apps.tenancy.states import STATES, region_of, state_code, state_name
from apps.tenancy.super_admin.utils import current_month_range, previous_month_range

from .serializers import (
    AuditEventSerializer,
    MEDIUMS,
    SCHOOL_TYPES,
    DashboardDataSerializer,
    POLICY_GROUP_METADATA,
    PolicyGroupSerializer,
    PolicySettingsSerializer,
    ProvisionSchoolRequestSerializer,
    ProvisionSchoolResponseSerializer,
    SchoolTenantDetailSerializer,
    SchoolTenantListSerializer,
    SchoolTenantUpdateSerializer,
)


DEFAULT_POLICY_ROWS = [
    {
        "key": "password.min_length",
        "category": "security",
        "description": "Minimum password length for super-admin and platform accounts.",
        "value": 10,
        "value_type": "number",
        "is_toggle": False,
        "is_overridable": False,
        "default_value": 10,
        "updated_by": "system",
    },
    {
        "key": "session.timeout_minutes",
        "category": "security",
        "description": "Session timeout before re-authentication is required.",
        "value": 30,
        "value_type": "number",
        "is_toggle": False,
        "is_overridable": False,
        "default_value": 30,
        "updated_by": "system",
    },
    {
        "key": "mfa.required",
        "category": "security",
        "description": "Require MFA for super-admin accounts.",
        "value": True,
        "value_type": "boolean",
        "is_toggle": True,
        "is_overridable": False,
        "default_value": True,
        "updated_by": "system",
    },
    {
        "key": "tenant.public_schema_only",
        "category": "data_isolation",
        "description": "Super-admin APIs are restricted to the public schema.",
        "value": True,
        "value_type": "boolean",
        "is_toggle": True,
        "is_overridable": False,
        "default_value": True,
        "updated_by": "system",
    },
    {
        "key": "audit.retention_days",
        "category": "data_isolation",
        "description": "Audit log retention window in days.",
        "value": 365,
        "value_type": "number",
        "is_toggle": False,
        "is_overridable": False,
        "default_value": 365,
        "updated_by": "system",
    },
    {
        "key": "gst.rate_percent",
        "category": "billing",
        "description": "Default GST rate used for billing calculations.",
        "value": 18,
        "value_type": "number",
        "is_toggle": False,
        "is_overridable": True,
        "default_value": 18,
        "updated_by": "system",
    },
    {
        "key": "invoice.payment_terms_days",
        "category": "billing",
        "description": "Payment due window for issued invoices.",
        "value": 15,
        "value_type": "number",
        "is_toggle": False,
        "is_overridable": True,
        "default_value": 15,
        "updated_by": "system",
    },
    {
        "key": "backup.retention_days",
        "category": "system",
        "description": "Daily backup retention window.",
        "value": 30,
        "value_type": "number",
        "is_toggle": False,
        "is_overridable": True,
        "default_value": 30,
        "updated_by": "system",
    },
    {
        "key": "multi_tenancy.enabled",
        "category": "system",
        "description": "Controls whether schema-based multi-tenancy is enabled.",
        "value": False,
        "value_type": "boolean",
        "is_toggle": True,
        "is_overridable": False,
        "default_value": False,
        "updated_by": "system",
    },
]


class SuperAdminPagination(PageNumberPagination):
    page_size = 25
    page_size_query_param = "page_size"
    max_page_size = 200


class SuperAdminBaseAPIView(APIView):
    permission_classes = [IsAuthenticated, IsSuperAdmin]

    def _public_queryset(self, model):
        return model.objects.using("default").all()

    def _client_ip(self, request):
        return client_ip(request)

    def _paginate(self, request, queryset, serializer_class):
        paginator = SuperAdminPagination()
        page = paginator.paginate_queryset(queryset, request, view=self)
        serializer = serializer_class(page, many=True)
        return paginator.get_paginated_response(serializer.data)

    def _attach_live_counts(self, tenants):
        """Today's students, staff and money due of these schools. Students and staff live in each school's own schema, so every school is asked."""
        tenants = list(tenants)
        due = {row["tenant_id"]: row for row in billing.owed(SuperAdminInvoice.objects.filter(tenant__in=tenants)).order_by().values("tenant_id").annotate(
            due=Sum("due_amount"), late=Sum("due_amount", filter=Q(due_date__lt=timezone.localdate())))}
        for tenant in tenants:
            tenant.due_amount, tenant.overdue_amount = (due.get(tenant.pk, {}).get(key) or 0 for key in ("due", "late"))
            tenant.live_student_count, tenant.live_active_student_count, tenant.live_staff_count = tenant.student_count or 0, 0, tenant.staff_count or 0
            if not has_records(tenant):
                continue
            try:
                with in_school(tenant):
                    students = Student.objects.filter(school_id=tenant.school_id)
                    tenant.live_student_count, tenant.live_active_student_count = students.count(), students.filter(status="active").count()
                    tenant.live_staff_count = Staff.objects.filter(school_id=tenant.school_id).count()
            except DatabaseError:  # a school whose schema is not ready must not empty the whole list
                continue
        return tenants

    def _normalize_school_payload(self, payload):
        if not isinstance(payload, dict):
            return payload

        normalized = dict(payload)
        aliases = {
            "udiseCode": "udise_code",
            "shortCode": "short_code",
            "subdomainUrl": "subdomain_url",
            "shardRegion": "shard_region",
            "storageRegion": "storage_region",
            "backupRetention": "backup_retention",
            "ssoMethod": "sso_method",
        }
        for alias, canonical in aliases.items():
            if alias in normalized and canonical not in normalized:
                normalized[canonical] = normalized[alias]
        return normalized


def _schema_name_for(subdomain_url: str) -> str:
    cleaned = "".join(character.lower() if character.isalnum() else "_" for character in subdomain_url)
    cleaned = cleaned.strip("_") or "school"
    return f"school_{cleaned}"[:63]


def _gen_admin_password(length: int = 14) -> str:
    """Generate a cryptographically secure password meeting basic complexity."""
    alphabet = string.ascii_letters + string.digits + "!@#$%"
    while True:
        pwd = "".join(secrets.choice(alphabet) for _ in range(length))
        if (any(c.islower() for c in pwd)
                and any(c.isupper() for c in pwd)
                and any(c.isdigit() for c in pwd)
                and any(c in "!@#$%" for c in pwd)):
            return pwd


def _safe_school_code(subdomain: str, length: int = 32) -> str:
    """Derive a unique-safe school code from the subdomain."""
    code = subdomain.upper().replace("-", "_").replace(".", "_")
    # Keep only alphanumeric + underscore
    code = "".join(c if c.isalnum() or c == "_" else "_" for c in code)
    return code[:length]


def _ensure_default_policies():
    """Adds what is missing. A value the super user saved is never put back to the default."""
    for row in DEFAULT_POLICY_ROWS:
        SuperAdminPolicy.objects.using("default").get_or_create(key=row["key"], defaults=row)


def _policy_groups():
    _ensure_default_policies()
    policies = list(SuperAdminPolicy.objects.using("default").all().order_by("category", "key"))
    grouped = []
    for category, metadata in POLICY_GROUP_METADATA.items():
        grouped.append(
            {
                "category": category,
                "label": metadata["label"],
                "description": metadata["description"],
                "policies": [policy for policy in policies if policy.category == category],
            }
        )
    return grouped


def normalize_board(value: str) -> str:
    """Fix #12 – normalize board values: uppercase + replace spaces with underscores.

    Collapses variants like "SSC AP" and "SSC_AP" to a single consistent key.
    """
    if not value:
        return "OTHER"
    return value.strip().upper().replace(" ", "_")


class DashboardKPIView(SuperAdminBaseAPIView):
    def get(self, request):
        tenants = self._public_queryset(SchoolTenant)
        total_schools = tenants.count()
        active_schools = tenants.exclude(status__in=["suspended", "archived", "pending"]).count()

        current_start, current_end = current_month_range()
        previous_start, previous_end = previous_month_range()

        # Student/Staff live inside each tenant's own Postgres schema when
        # multi-tenancy is enabled (both are TENANT_APPS models) - there's
        # no single shared table a SQL query could aggregate across every
        # school at once, and the old OuterRef("pk")-against-Student.school_id
        # subquery below was comparing the wrong id anyway (school_id points
        # at tenancy.School, reached via tenant.school_id, not at this
        # SchoolTenant row's own pk). Visits each tenant's schema directly
        # and aggregates in Python instead - fine at current tenant counts;
        # revisit with cached SchoolTenant.student_count/staff_count if this
        # ever needs to scale to hundreds of tenants.
        # When MULTI_TENANCY_ENABLED is off (monolithic mode), every school's
        # rows already live together in the one shared schema, so switching
        # schemas would be both pointless and impossible (schema_context()
        # needs the django-tenants DB backend, which isn't installed in
        # monolithic mode) - skip it via nullcontext() instead.
        active_students = 0
        inactive_students = 0
        total_staff = 0
        current_month_students = 0
        previous_month_students = 0
        _state_groups: dict = {}
        _plan_groups: dict = {}

        for tenant in tenants.only("id", "school_id", "schema_name", "state", "plan"):
            t_active = t_inactive = t_staff = t_current_new = t_previous_new = 0
            if has_records(tenant):
                try:
                    with in_school(tenant):
                        t_active = Student.objects.filter(school_id=tenant.school_id, status="active").count()
                        t_inactive = Student.objects.filter(school_id=tenant.school_id, status="inactive").count()
                        t_staff = Staff.objects.filter(school_id=tenant.school_id).count()
                        t_current_new = Student.objects.filter(
                            school_id=tenant.school_id, created_at__gte=current_start, created_at__lt=current_end
                        ).count()
                        t_previous_new = Student.objects.filter(
                            school_id=tenant.school_id, created_at__gte=previous_start, created_at__lt=previous_end
                        ).count()
                except Exception:
                    t_active = t_inactive = t_staff = t_current_new = t_previous_new = 0

            active_students += t_active
            inactive_students += t_inactive
            total_staff += t_staff
            current_month_students += t_current_new
            previous_month_students += t_previous_new

            t_students = t_active + t_inactive
            state_key = (tenant.state or "").strip()
            g = _state_groups.setdefault(state_key, {"count": 0, "students": 0})
            g["count"] += 1
            g["students"] += t_students

            plan_key = (tenant.plan or "trial").lower()
            g2 = _plan_groups.setdefault(plan_key, {"count": 0, "students": 0})
            g2["count"] += 1
            g2["students"] += t_students

        total_students = active_students + inactive_students

        if previous_month_students:
            students_trend = round(
                ((current_month_students - previous_month_students) / previous_month_students) * 100, 1
            )
        else:
            students_trend = 0.0

        figures = billing.figures()

        # Fix #12 – normalise board names and merge variants (e.g. "SSC AP" / "SSC_AP")
        _raw_board_rows = list(tenants.values("board").annotate(count=Count("id")))
        _board_counts: dict = {}
        for row in _raw_board_rows:
            key = normalize_board(row.get("board") or "")
            _board_counts[key] = _board_counts.get(key, 0) + (row.get("count") or 0)
        board_breakdown = []
        for board_key, board_count in sorted(_board_counts.items()):
            board_breakdown.append(
                {
                    "board": board_key,
                    "count": board_count,
                    "percent": round((board_count / total_schools) * 100, 2) if total_schools else 0,
                }
            )

        overdue_invoices = figures["overdue_count"]
        blocked_tenants = tenants.filter(status__in=["suspended", "archived"]).count()

        # Fix #5 – prefetch all school names in a single query to eliminate N+1
        audit_logs = list(self._public_queryset(TenantAuditLog).order_by("-created_at")[:10])
        _tenant_ids = [log.tenant_id for log in audit_logs if log.tenant_id]
        _school_name_map = dict(
            self._public_queryset(SchoolTenant)
            .filter(tenant_id__in=_tenant_ids)
            .values_list("tenant_id", "name")
        )
        recent_events = []
        for log in audit_logs:
            details = log.details if isinstance(log.details, dict) else {}
            recent_events.append(
                {
                    "id": str(log.id),
                    "timestamp": log.created_at,
                    "actor": log.actor_username or "System",
                    "action": log.action,
                    "detail": details.get("message") or log.action,
                    "severity": "error" if log.status == "failed" else ("warning" if log.status == "partial" else "info"),
                    "tenantId": log.tenant_id,
                    "schoolName": details.get("school_name") or _school_name_map.get(log.tenant_id),
                }
            )

        # current_month_students/previous_month_students/students_trend and the
        # per-state/per-plan student breakdowns were already computed in the
        # per-tenant-schema loop above (_state_groups/_plan_groups) - see the
        # comment there for why this can no longer be one SQL query/subquery.

        income_by_plan = billing.recurring_by_plan()

        state_breakdown = []
        for code, agg in sorted(_state_groups.items(), key=lambda kv: -kv[1]["count"]):
            state_breakdown.append({
                "state": state_name(code) or "Unknown",
                "code": code,
                "count": agg["count"],
                "students": agg["students"],
            })

        plan_breakdown = []
        for plan_key, agg in sorted(_plan_groups.items(), key=lambda kv: -kv[1]["count"]):
            plan_count = agg["count"]
            plan_breakdown.append({
                "plan": plan_key.capitalize(),
                "count": plan_count,
                "mrr": billing.money(income_by_plan.get(plan_key)),
                "students": agg["students"],
            })

        payload = {
            "totalSchools": total_schools,
            "activeSchools": active_schools,
            "totalStudents": total_students,
            "activeStudents": active_students,
            "inactiveStudents": inactive_students,
            "totalStaff": total_staff,
            "mrr": {
                "current": figures["current_mrr"],
                "previous": figures["previous_mrr"],
                "trend": figures["trend_percent"],
            },
            "alertCount": overdue_invoices + blocked_tenants,
            "overdueCount": overdue_invoices,
            "blockedCount": blocked_tenants,
            "gstCollected": figures["gst_collected"],
            "boardBreakdown": board_breakdown,
            "trends": {
                "students": students_trend,  # Fix #7 – real MoM enrollment change
                "mrr": figures["trend_percent"],
            },
            "recentEvents": recent_events,
            "stateBreakdown": state_breakdown,
            "planBreakdown": plan_breakdown,
        }
        return Response(DashboardDataSerializer(payload).data)

    def _school_name_for_tenant(self, tenant_id):
        if not tenant_id:
            return None
        tenant = self._public_queryset(SchoolTenant).filter(tenant_id=tenant_id).only("name").first()
        return tenant.name if tenant else None


class SchoolTenantListView(SuperAdminBaseAPIView):
    ORDERING_ALIASES = {
        "created_at": "provisioned_at",
        "updated_at": "last_activity_at",
    }

    def get_queryset(self):
        # NOTE: live_student_count/live_active_student_count/live_staff_count
        # used to be computed here via a Subquery(OuterRef("pk")) against
        # Student/Staff - both broken, for two separate reasons: (1) Student
        # and Staff are TENANT_APPS models living inside each school's own
        # Postgres schema, so there's no single cross-schema table for a SQL
        # subquery to join against, and (2) OuterRef("pk") compared against
        # Student.school_id was comparing the wrong id anyway - school_id is a
        # FK to tenancy.School, not to this SchoolTenant row. See
        # _attach_live_counts(), called from get() after pagination, which
        # queries each tenant's own schema directly using tenant.school_id.
        queryset = (
            self._public_queryset(SchoolTenant)
            .order_by("-provisioned_at", "name")
        )

        search = self.request.query_params.get("search", "").strip()
        if search:
            # Always filter by school name.
            # Only extend to internal identifiers (tenant_id, subdomain,
            # gstin) when the query is long enough to be intentional
            # (>=5 chars), avoiding false matches on short queries like
            # "ab" hitting random hex characters inside tenant IDs.
            name_q = Q(name__icontains=search)
            if len(search) >= 5:
                queryset = queryset.filter(
                    name_q
                    | Q(tenant_id__icontains=search)
                    | Q(subdomain_url__icontains=search)
                    | Q(gstin__icontains=search)
                )
            else:
                queryset = queryset.filter(name_q)

        _VALID_STATUS_PARAMS = {"active", "trial", "suspended", "archived"}
        status_value = self.request.query_params.get("status")
        if status_value and status_value in _VALID_STATUS_PARAMS:
            if status_value == "active":
                # "active" = schools with status explicitly set to "active".
                queryset = queryset.filter(status="active")
            elif status_value == "trial":
                # "trial" maps to plan field — schools on the trial plan that
                # are not yet suspended or archived.
                queryset = queryset.filter(plan="trial").exclude(status__in=["archived", "suspended"])
            elif status_value == "suspended":
                queryset = queryset.filter(status="suspended")
            elif status_value == "archived":
                queryset = queryset.filter(status="archived")

        for field in ["plan", "board", "region"]:
            value = self.request.query_params.get(field)
            if value:
                queryset = queryset.filter(**{field: value})
        if state := self.request.query_params.get("state"):  # saved as a code or as a name
            queryset = queryset.filter(Q(state__iexact=state) | Q(state__iexact=state_name(state)) | Q(state=state_code(state) or state))

        ordering = self.request.query_params.get("ordering")
        if ordering:
            is_desc = ordering.startswith("-")
            key = ordering.lstrip("-")
            normalized = self.ORDERING_ALIASES.get(key, key)
            allowed = {"name", "status", "plan", "provisioned_at", "student_count", "staff_count", "last_activity_at"}
            if normalized in allowed:
                queryset = queryset.order_by(f"-{normalized}" if is_desc else normalized)

        # ── Health-flag filter ────────────────────────────────────────────────
        health_flag = self.request.query_params.get("health_flag")
        if health_flag:
            if health_flag == "billing_overdue":
                queryset = queryset.filter(pk__in=billing.overdue().values("tenant_id"))
            elif health_flag == "trial_ending":
                queryset = queryset.filter(self._trial_ending())
            elif health_flag == "gstin_missing":
                queryset = queryset.filter(Q(gstin="") | Q(gstin__isnull=True))
            elif health_flag == "storage_80":
                # No per-tenant storage tracking yet — return empty
                queryset = queryset.none()

        return queryset

    @staticmethod
    def _trial_ending():
        """The trial ends within two weeks. Schools added before the end date was kept are taken as on a 30-day trial."""
        today = timezone.localdate()
        return Q(trial_ends_at__range=(today, today + timedelta(days=14))) | Q(
            trial_ends_at__isnull=True, plan="trial", provisioned_at__date__gte=today - timedelta(days=30), provisioned_at__date__lte=today - timedelta(days=16))

    def _health_flags_counts(self):
        """Return health-flag counts over ALL non-archived tenants."""
        base = self._public_queryset(SchoolTenant).exclude(status="archived")
        overdue = Q(pk__in=billing.overdue().values("tenant_id"))
        billing_overdue = base.filter(overdue).count()
        trial_ending = base.filter(self._trial_ending()).count()

        gstin_missing = base.filter(Q(gstin="") | Q(gstin__isnull=True)).count()

        return {
            "billing_overdue": billing_overdue,
            "storage_80": 0,          # placeholder — no storage field yet
            "trial_ending": trial_ending,
            "gstin_missing": gstin_missing,
            "attention": base.filter(overdue | Q(status="suspended")).count(),  # a school with both counts once
        }

    def _status_counts(self):
        """Return per-tab counts computed from the DB (no pagination), so tab
        badges always reflect the real totals regardless of current page."""
        base = self._public_queryset(SchoolTenant)
        return {
            "all":       base.count(),
            "active":    base.filter(status="active").count(),
            "trial":     base.filter(plan="trial").exclude(status__in=["archived", "suspended"]).count(),
            "suspended": base.filter(status="suspended").count(),
            "archived":  base.filter(status="archived").count(),
        }

    def get(self, request):
        paginator = SuperAdminPagination()
        page = paginator.paginate_queryset(self.get_queryset(), request, view=self)
        if request.query_params.get("brief") != "1":  # a list to choose a school from needs no counts
            self._attach_live_counts(page)
        serializer = SchoolTenantListSerializer(page, many=True)
        resp = paginator.get_paginated_response(serializer.data)
        resp.data["health_flags_counts"] = self._health_flags_counts()
        resp.data["status_counts"] = self._status_counts()
        return resp


class SchoolTenantExportXlsxView(SchoolTenantListView):
    """Export all schools matching the current filters as an Excel (.xlsx) file."""

    def get(self, request):
        import io
        from datetime import datetime

        import openpyxl
        from openpyxl.styles import Alignment, Font, PatternFill
        from django.http import HttpResponse

        qs = self.get_queryset()

        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Schools"

        headers = [
            "School Name", "Tenant ID", "State", "Board",
            "Plan", "Status", "GSTIN", "Students", "Staff", "Provisioned At",
        ]

        header_fill = PatternFill(start_color="5B4FCF", end_color="5B4FCF", fill_type="solid")
        header_font = Font(color="FFFFFF", bold=True, size=11)
        header_align = Alignment(horizontal="center", vertical="center")

        for col_idx, header in enumerate(headers, start=1):
            cell = ws.cell(row=1, column=col_idx, value=header)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = header_align

        col_widths = [32, 18, 18, 10, 10, 12, 18, 10, 8, 20]
        for col_idx, width in enumerate(col_widths, start=1):
            ws.column_dimensions[ws.cell(row=1, column=col_idx).column_letter].width = width

        row_align = Alignment(vertical="center")
        for row_idx, school in enumerate(self._attach_live_counts(qs), start=2):
            provisioned = (
                timezone.localtime(school.provisioned_at).strftime("%d/%m/%Y %H:%M")
                if school.provisioned_at else "-"
            )
            row_data = [
                school.name or "-",
                school.tenant_id or "-",
                state_name(school.state) or "-",
                school.board or "-",
                school.plan or "-",
                school.status or "-",
                school.gstin or "-",
                getattr(school, "live_student_count", school.student_count or 0),
                getattr(school, "live_staff_count", school.staff_count or 0),
                provisioned,
            ]
            for col_idx, value in enumerate(row_data, start=1):
                cell = ws.cell(row=row_idx, column=col_idx, value=_cell(value))
                cell.alignment = row_align

        ws.freeze_panes = "A2"

        output = io.BytesIO()
        wb.save(output)
        output.seek(0)

        timestamp = datetime.now().strftime("%Y%m%d%H%M%S")
        filename = f"schools-export-{timestamp}.xlsx"
        response = HttpResponse(
            output.getvalue(),
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        response["Content-Disposition"] = f'attachment; filename="{filename}"'
        return response


def _generate_unique_tenant_id(queryset, max_attempts: int = 5) -> str:
    """Generate a unique TNT_XXXXXXXX id with retry on collision."""
    for _ in range(max_attempts):
        candidate = f"TNT_{uuid4().hex[:8].upper()}"
        if not queryset.filter(tenant_id=candidate).exists():
            return candidate
    raise ValueError("Could not generate a unique tenant_id after multiple attempts.")


def _trial_end(tenant):
    """The last free day, counted from the go-live date or the day the school was added."""
    if not tenant.trial_days:
        return None
    start = tenant.go_live_date or (timezone.localdate(tenant.provisioned_at) if tenant.provisioned_at else timezone.localdate())
    return start + timedelta(days=tenant.trial_days - 1)


class SchoolTenantProvisionView(SuperAdminBaseAPIView):
    def post(self, request):
        serializer = ProvisionSchoolRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        subdomain = data["subdomain_url"].strip().lower()

        if self._public_queryset(SchoolTenant).filter(subdomain_url=subdomain).exists():
            return Response({"detail": "Subdomain already exists."}, status=status.HTTP_400_BAD_REQUEST)

        User = get_user_model()

        # Resolve admin credentials (use provided or auto-generate)
        admin_username = (data.get("admin_username") or "").strip() or f"{subdomain.replace('-', '_').replace('.', '_')}_admin"
        if User.objects.filter(username=admin_username).exists():
            admin_username = f"{admin_username[:24]}_{uuid4().hex[:4]}"
        admin_password = (data.get("admin_password") or "").strip() or _gen_admin_password()

        try:
            with transaction.atomic():
                # 1. Create SchoolTenant (provisioning record)
                tenant = self._public_queryset(SchoolTenant).create(
                    tenant_id=_generate_unique_tenant_id(self._public_queryset(SchoolTenant)),
                    name=data["name"],
                    short_code=data.get("short_code") or data["name"][:10].upper(),
                    subdomain_url=subdomain,
                    schema_name=_schema_name_for(subdomain),
                    shard_region=data.get("shard_region") or "default",
                    storage_region=data.get("storage_region") or "default",
                    backup_retention=data.get("backup_retention") or 30,
                    sso_method=data.get("sso_method") or "native",
                    api_access=False,
                    plan=data["plan"],
                    status="active",
                    provisioned_at=timezone.now(),
                    board=data["board"],
                    state=data["state"],
                    region=region_of(data["state"]) or "default",
                    seats=data.get("seats") or 0,
                    student_count=0,
                    staff_count=0,
                    gstin=data.get("gstin") or "",
                    pan=data.get("pan") or "",
                    udise_code=data.get("udise_code") or "",
                    brand_color=data.get("brand_color") or "",
                    principal_name=data.get("principal_name") or "",
                    principal_email=data.get("principal_email") or "",
                    principal_phone=data.get("principal_phone") or "",
                    campus_address=data.get("campus_address") or "",
                    city=data.get("city") or "",
                    pin_code=data.get("pin_code") or "",
                    affiliation_number=data.get("affiliation_number") or "",
                    **{field: data[field] for field in (
                        "principal_designation", "alternate_contact", "owner_role", "affiliation_valid_till", "school_type", "medium_of_instruction", "year_established", "motto", "school_phone", "school_email", "website",
                        "student_seat_limit", "staff_seat_limit", "storage_cap_gb", "trial_days", "go_live_date", "billing_cycle")},
                )
                if tenant.trial_days is None:
                    plan = billing.plan_of(tenant)
                    tenant.trial_days = plan.default_trial_days if plan else None
                tenant.trial_ends_at = _trial_end(tenant)
                tenant.save(update_fields=["trial_days", "trial_ends_at"])

                # 2. Create ERP School record (used for login + data isolation)
                school_code = _safe_school_code(subdomain)
                if School.objects.filter(code=school_code).exists():
                    school_code = f"{school_code[:28]}_{uuid4().hex[:3].upper()}"
                erp_school = School.objects.create(
                    name=data["name"],
                    code=school_code,
                    subdomain=subdomain,
                    is_active=True,
                )
                tenant.school = erp_school
                tenant.save(update_fields=["school"])

                # 3a. Create Domain record so school_info_view can resolve this subdomain
                Domain.objects.get_or_create(
                    domain=f"{subdomain}.eskoolia.com",
                    defaults={"tenant": tenant, "is_primary": True},
                )

                # 3. Create school admin user
                admin_user = User.objects.create_user(
                    username=admin_username,
                    email=f"admin@{subdomain}.eskoolia.com",
                    password=admin_password,
                    first_name="School",
                    last_name="Admin",
                )
                admin_user.school = erp_school
                admin_user.is_school_admin = True
                admin_user.save(update_fields=["school", "is_school_admin"])

                # 4. Create a default School Admin role with wildcard permission so the
                #    school admin can access all modules immediately after provisioning.
                #    The wildcard Permission(code="*") is school-scoped to prevent any
                #    cross-school confusion, and can be replaced with specific codes later.
                from apps.access_control.models import Permission, Role, UserRole
                wildcard_perm, _ = Permission.objects.get_or_create(
                    code="*",
                    defaults={"name": "Full Access (Wildcard)", "module": "all"},
                )
                admin_role, _ = Role.objects.get_or_create(
                    school=erp_school,
                    name="School Admin",
                    defaults={
                        "is_system": True,
                        "is_active": True,
                        "portal_type": "admin",
                    },
                )
                admin_role.permissions.add(wildcard_perm)
                UserRole.objects.get_or_create(user=admin_user, role=admin_role)

                # 5. Seed system roles for the three core portals.
                #    Without these, teachers and parents can't log into their portals
                #    because portal_type defaults to 'admin' for any role created via UI.
                for role_name, portal in [("Teacher", "teacher"), ("Parent", "parent"), ("Principal", "admin")]:
                    Role.objects.get_or_create(
                        school=erp_school,
                        name=role_name,
                        defaults={"is_system": True, "is_active": True, "portal_type": portal},
                    )
                from apps.access_control.default_roles import fill_empty_roles
                fill_empty_roles(erp_school, create_missing=True)

                # AcademicYear/SMTP seeding used to happen here, but both live in
                # the tenant's own schema (apps.core / apps.settings are
                # TENANT_APPS), which doesn't exist yet at this point - moved
                # below, after the schema is created and migrated.

        except Exception as exc:
            return Response(
                {"detail": f"Provisioning failed: {exc}"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        # Default Transport department + Driver / Bus Attendant designations (best-effort).
        from apps.hr.default_masters import seed_new_school

        # Schema-per-tenant setup is only needed when MULTI_TENANCY_ENABLED=True.
        # In single-schema mode all school data lives in public, isolated by ForeignKey(School).
        # Must happen before any tenant-scoped seeding below (AcademicYear, SMTP
        # settings) - those models live inside the tenant's own schema, which
        # doesn't exist until this step creates and migrates it.
        if getattr(settings, "MULTI_TENANCY_ENABLED", False):
            try:
                from apps.tenancy.provisioning import create_postgres_schema, run_tenant_migrations
                create_postgres_schema(tenant.schema_name)
                run_tenant_migrations(tenant.schema_name)
            except Exception as exc:
                import logging
                logging.getLogger(__name__).error(
                    f"Schema provisioning failed for {tenant.tenant_id} ({tenant.schema_name}): {exc}"
                )
                # Roll back everything created above - a tenant with no schema
                # is broken and would otherwise leak into the schools list.
                # admin_user isn't cleaned up by erp_school.delete() alone since
                # User.school is SET_NULL, not CASCADE.
                for obj in (admin_user, erp_school, tenant):
                    try:
                        obj.delete()
                    except Exception:
                        logging.getLogger(__name__).error(
                            f"Failed to roll back {obj!r} after schema setup failure for {tenant.tenant_id}"
                        )
                return Response(
                    {"detail": f"Schema setup failed, provisioning rolled back: {exc}"},
                    status=status.HTTP_500_INTERNAL_SERVER_ERROR,
                )

        # 6. Seed the academic year chosen in the form (else Apr–Mar). Without this, every
        #    academic-year-scoped feature (attendance, fees, homework, timetable,
        #    lesson planning, etc.) has nothing to attach to until a school admin
        #    manually creates one in Settings — which is easy to miss right after
        #    signup. 7. Optional SMTP configuration, same idea - a school works
        #    fine without it. Both run inside the tenant's own schema now that it
        #    exists, and both are best-effort: a failure here is logged, not
        #    fatal, since the school itself was already provisioned successfully.
        import logging

        with in_school(tenant):
            seed_new_school(erp_school)

            try:
                from apps.core.models import AcademicYear
                today = timezone.localdate()
                year_start = today.year if today.month >= 4 else today.year - 1
                first, last = data["academic_year_start"] or date(year_start, 4, 1), data["academic_year_end"] or date(year_start + 1, 3, 31)
                AcademicYear.objects.get_or_create(
                    school=erp_school,
                    name=f"{first.year}-{last.year}" if last.year > first.year else str(first.year),
                    defaults={
                        "board": data["board"] if data.get("board") in dict(AcademicYear.BOARD_CHOICES) else None,
                        "start_date": first,
                        "end_date": last,
                        "is_current": True,
                        "is_active": True,
                    },
                )
            except Exception as exc:
                logging.getLogger(__name__).warning(
                    f"Failed to seed academic year for {tenant.tenant_id}: {exc}"
                )

            smtp_host = (data.get("smtp_host") or "").strip()
            smtp_from_email = (data.get("smtp_from_email") or "").strip()
            if smtp_host and smtp_from_email:
                try:
                    from apps.settings.models import SchoolSMTPSettings
                    smtp_settings = SchoolSMTPSettings.objects.create(
                        school=erp_school,
                        name="Primary",
                        host=smtp_host,
                        port=data.get("smtp_port") or 587,
                        username=data.get("smtp_username") or "",
                        password=data.get("smtp_password") or "",
                        use_tls=data.get("smtp_use_tls", True),
                        from_email=smtp_from_email,
                        sender_name=data.get("smtp_sender_name") or "",
                    )
                    smtp_settings.activate()
                except Exception as exc:
                    logging.getLogger(__name__).warning(
                        f"Failed to seed SMTP settings for {tenant.tenant_id}: {exc}"
                    )
        log_audit(
            action="school.provision",
            tenant_id=tenant.tenant_id,
            status="success",
            actor_user=request.user,
            actor_ip=self._client_ip(request),
            details={
                "school_name": tenant.name,
                "subdomain": tenant.subdomain_url,
                "plan": tenant.plan,
                "board": tenant.board,
                "erp_school_id": erp_school.id,
                "admin_username": admin_username,
            },
        )

        response = ProvisionSchoolResponseSerializer(
            {
                "tenant_id": tenant.tenant_id,
                "status": tenant.status,
                "message": "School provisioned successfully",
                "school_id": erp_school.id,
                "admin_username": admin_username,
                "admin_password": admin_password,
            }
        )
        return Response(response.data, status=status.HTTP_201_CREATED)


class SchoolTenantDetailView(SuperAdminBaseAPIView):
    def get_object(self, tenant_id):
        try:
            return self._public_queryset(SchoolTenant).get(tenant_id=tenant_id)
        except SchoolTenant.DoesNotExist:
            from rest_framework.exceptions import NotFound
            raise NotFound(f"School '{tenant_id}' not found.")

    def get(self, request, tenant_id):
        return self.shown(self.get_object(tenant_id))

    def shown(self, tenant):
        return Response(SchoolTenantDetailSerializer(self._attach_live_counts([tenant])[0]).data)

    def patch(self, request, tenant_id):
        tenant = self.get_object(tenant_id)
        serializer = SchoolTenantUpdateSerializer(tenant, data=self._normalize_school_payload(request.data), partial=True)
        serializer.is_valid(raise_exception=True)
        changed = serializer.validated_data
        with transaction.atomic():
            updated = serializer.save()
            also = []
            if {"trial_days", "go_live_date"} & changed.keys() and "trial_ends_at" not in changed:
                updated.trial_ends_at = _trial_end(updated)
                also.append("trial_ends_at")
            if "state" in changed and "region" not in changed:
                updated.region = region_of(updated.state) or updated.region
                also.append("region")
            if also:
                updated.save(update_fields=also)
            if "name" in changed and updated.school_id:  # the name the school's own screens and papers show
                School.objects.filter(pk=updated.school_id).update(name=updated.name)

        # Keep School.is_active in sync with the tenant status.
        if "status" in serializer.validated_data and updated.school_id:
            is_active = updated.status in ("active", "trial")
            School.objects.filter(pk=updated.school_id).update(is_active=is_active)

        log_audit(
            action="school.update",
            tenant_id=updated.tenant_id,
            status="success",
            actor_user=request.user,
            actor_ip=self._client_ip(request),
            details={
                "school_name": updated.name,
                "affected_fields": list(serializer.validated_data.keys()),
            },
        )

        return self.shown(updated)

    def delete(self, request, tenant_id):
        """Archive a school. This is intentionally reversible (see `restore` via
        PATCH status=active) — schools are never hard-deleted here, since a
        school can leave and come back at any time."""
        tenant = self.get_object(tenant_id)
        if tenant.status == "archived":
            return Response({"detail": "School is already archived."}, status=status.HTTP_400_BAD_REQUEST)
        tenant.status = "archived"
        tenant.api_access = False
        tenant.save(update_fields=["status", "api_access"])
        if tenant.school_id:
            School.objects.filter(pk=tenant.school_id).update(is_active=False)

        log_audit(
            action="school.archive",
            tenant_id=tenant.tenant_id,
            status="success",
            actor_user=request.user,
            actor_ip=self._client_ip(request),
            details={"school_name": tenant.name},
        )

        return Response(status=status.HTTP_204_NO_CONTENT)


def _school_of(tenant):
    """The school behind a tenant record. The address is only asked for old records without the link."""
    if tenant.school_id:
        return tenant.school
    return School.objects.filter(subdomain__iexact=tenant.subdomain_url).first() if tenant.subdomain_url else None


class SchoolImpersonateView(SuperAdminBaseAPIView):
    """Returns the link that opens a school as its admin. See apps/users/handoff.py."""

    def post(self, request, tenant_id: str):
        try:
            tenant = self._public_queryset(SchoolTenant).get(tenant_id=tenant_id)
        except SchoolTenant.DoesNotExist:
            return Response({"detail": "Tenant not found."}, status=status.HTTP_404_NOT_FOUND)

        User = get_user_model()
        # Accounts of every school are in one table, also in schema mode, so the school is always asked for.
        accounts = User.objects.filter(is_active=True, is_superuser=False, school=_school_of(tenant), school__isnull=False)
        if username := request.data.get("username"):
            accounts = accounts.filter(username=username)
        target = accounts.order_by("-is_school_admin", "id").first()
        if target is None:
            return Response({"detail": "No active staff user found for this tenant."}, status=status.HTTP_404_NOT_FOUND)

        scheme = "https" if request.is_secure() else "http"
        raw_host = request.get_host()
        host = raw_host.split(":")[0]
        port_part = (":" + raw_host.split(":")[1]) if ":" in raw_host else ""
        target_subdomain = tenant.subdomain_url or ""
        target_host = f"{target_subdomain}.{host}{port_part}" if target_subdomain else f"{host}{port_part}"
        # After "#" the code stays in the browser: it reaches no server log.
        code = make_code(target, request.user)
        handoff_url = f"{scheme}://{target_host}/login?impersonate=1#code={code}"

        log_audit(
            action="auth.impersonate",
            tenant_id=tenant.tenant_id,
            status="success",
            actor_user=request.user,
            actor_ip=self._client_ip(request),
            details={"target_username": target.username},
        )

        return Response({
            "tenant_id": tenant.tenant_id,
            "username": target.username,
            "code": code,
            "handoff_url": handoff_url,
            "expires_in": SECONDS,
        })


class SchoolResetAdminPasswordView(SuperAdminBaseAPIView):
    """
    POST /api/super-admin/schools/{tenant_id}/reset-admin-password/

    Generates a new secure password for the school's admin account,
    applies it immediately, and returns it ONCE to the Super Admin.
    The password is never stored — only shown in this single response.
    Works for all schools, including those provisioned before credential
    vault storage was available.
    """

    def post(self, request, tenant_id: str):
        tenant = get_object_or_404(
            self._public_queryset(SchoolTenant), tenant_id=tenant_id
        )

        User = get_user_model()

        erp_school = _school_of(tenant)
        if not erp_school:
            return Response(
                {"detail": "No ERP school record found for this tenant."},
                status=status.HTTP_404_NOT_FOUND,
            )

        # Find the primary school admin user
        admin_user = (
            User.objects.filter(school=erp_school, is_school_admin=True, is_active=True)
            .order_by("id")
            .first()
        )
        if not admin_user:
            return Response(
                {"detail": "No active school admin user found for this school."},
                status=status.HTTP_404_NOT_FOUND,
            )

        new_password = _gen_admin_password()
        admin_user.set_password(new_password)
        admin_user.save(update_fields=["password"])

        log_audit(
            action="school.admin_password_reset",
            tenant_id=tenant_id,
            status="success",
            actor_user=request.user,
            actor_ip=self._client_ip(request),
            details={
                "school_name": tenant.name,
                "target_username": admin_user.username,
                "reset_by": request.user.username,
            },
        )

        return Response({
            "admin_username": admin_user.username,
            "admin_password": new_password,
            "message": (
                "Password reset successfully. "
                "Share these credentials with the school. "
                "This password will not be shown again."
            ),
        })


class SchoolLogoUploadView(SuperAdminBaseAPIView):
    """Upload or replace a school's logo image."""

    parser_classes = [parsers.MultiPartParser, parsers.FormParser]
    def post(self, request, tenant_id: str):
        school = get_object_or_404(
            self._public_queryset(SchoolTenant), tenant_id=tenant_id
        )
        try:
            logo_url = save_picture(request.FILES.get("logo"), "school_logos", tenant_id)
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        school.logo_url = logo_url
        school.save(update_fields=["logo_url"])

        log_audit(
            action="school.logo_upload",
            tenant_id=school.tenant_id,
            status="success",
            actor_user=request.user,
            actor_ip=self._client_ip(request),
            details={"logo_url": logo_url},
        )
        return Response({"logo_url": logo_url}, status=status.HTTP_200_OK)


class AuditLogListView(SuperAdminBaseAPIView):
    def get_queryset(self):
        queryset = self._public_queryset(TenantAuditLog).order_by("-created_at")

        actor = self.request.query_params.get("actor")
        if actor:
            queryset = queryset.filter(Q(actor_username__icontains=actor) | Q(actor_user_id__icontains=actor))

        action = self.request.query_params.get("action")
        if action:
            queryset = queryset.filter(action=action)

        tenant_id = self.request.query_params.get("tenant_id")
        if tenant_id:
            queryset = queryset.filter(tenant_id=tenant_id)

        severity = self.request.query_params.get("severity")
        if severity == "critical":
            queryset = queryset.filter(status="failed")
        elif severity == "warning":
            queryset = queryset.filter(status="partial")
        elif severity == "info":
            queryset = queryset.filter(status="success")

        date_from = self.request.query_params.get("date_from")
        if date_from:
            queryset = queryset.filter(created_at__date__gte=date_from)

        date_to = self.request.query_params.get("date_to")
        if date_to:
            queryset = queryset.filter(created_at__date__lte=date_to)

        search = self.request.query_params.get("search")
        if search:
            queryset = queryset.filter(
                Q(actor_username__icontains=search)
                | Q(action__icontains=search)
                | Q(tenant_id__icontains=search)
                | Q(schema_name__icontains=search)
                | Q(details__message__icontains=search)
                | Q(details__detail__icontains=search)
                | Q(details__school_name__icontains=search)
                | Q(actor_ip__icontains=search)
            )

        return queryset

    def get(self, request):
        return self._paginate(request, self.get_queryset(), AuditEventSerializer)


class AuditLogExportView(SuperAdminBaseAPIView):
    def get(self, request):
        queryset = AuditLogListView()
        queryset.request = request
        logs = queryset.get_queryset()

        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow([
            "id",
            "timestamp",
            "actor",
            "actor_ip",
            "action",
            "detail",
            "severity",
            "tenant_id",
            "school_name",
            "status",
            "error_message",
        ])

        serializer = AuditEventSerializer(logs, many=True)
        for row in serializer.data:
            writer.writerow([
                row["id"],
                row["timestamp"],
                row["actor"],
                row.get("actor_ip") or "",
                row["action"],
                row["detail"],
                row["severity"],
                row.get("tenant_id") or "",
                row.get("school_name") or "",
                row.get("status") or "",
                row.get("error_message") or "",
            ])

        response = HttpResponse(output.getvalue(), content_type="text/csv")
        response["Content-Disposition"] = 'attachment; filename="audit-log.csv"'
        return response


class PoliciesView(SuperAdminBaseAPIView):
    def get(self, request):
        return Response(PolicyGroupSerializer(_policy_groups(), many=True).data)

    def patch(self, request):
        updates = request.data
        if isinstance(updates, dict) and "updates" in updates and isinstance(updates["updates"], dict):
            updates = updates["updates"]

        if not isinstance(updates, dict) or not updates:
            return Response({"detail": "No policy updates supplied."}, status=status.HTTP_400_BAD_REQUEST)

        _ensure_default_policies()
        changed = []
        numbers = {row["key"]: row for row in DEFAULT_POLICY_ROWS if row["value_type"] == "number"}
        for key in numbers.keys() & updates.keys():
            value, most = updates[key], 40 if key == "gst.rate_percent" else 3650
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= most:
                return Response({"detail": f"{numbers[key]['description']} Enter a number from 0 to {most}."}, status=status.HTTP_400_BAD_REQUEST)

        for key, value in updates.items():
            seed = next((row for row in DEFAULT_POLICY_ROWS if row["key"] == key), None)
            category = seed["category"] if seed else "system"
            description = seed["description"] if seed else "Updated platform policy."
            value_type = seed["value_type"] if seed else ("boolean" if isinstance(value, bool) else ("number" if isinstance(value, (int, float)) else "string"))
            default_value = seed["default_value"] if seed else value
            is_toggle = seed["is_toggle"] if seed else isinstance(value, bool)
            is_overridable = seed["is_overridable"] if seed else True

            policy, _ = self._public_queryset(SuperAdminPolicy).update_or_create(
                key=key,
                defaults={
                    "category": category,
                    "description": description,
                    "value": value,
                    "value_type": value_type,
                    "is_toggle": is_toggle,
                    "is_overridable": is_overridable,
                    "default_value": default_value,
                    "updated_by": getattr(request.user, "username", "system"),
                },
            )
            changed.append(policy)

        log_audit(
            action="policy.updated",
            status="success",
            actor_user=request.user,
            actor_ip=self._client_ip(request),
            details={"updates": updates, "count": len(changed)},
        )

        return Response(PolicyGroupSerializer(_policy_groups(), many=True).data)


class PolicySettingsView(SuperAdminBaseAPIView):
    def get(self, request):
        payload = {
            "system": {
                "name": "eSkoolia Platform",
                "version": "1.0.0",
                "environment": "development" if settings.DEBUG else "production",
                "multi_tenancy_enabled": settings.MULTI_TENANCY_ENABLED,
                "timezone": getattr(settings, "TIME_ZONE", "UTC"),
            },
            "notification": {
                "email_enabled": True,
                "sms_enabled": False,
                "push_enabled": True,
                "webhook_enabled": True,
            },
            "integrations": {
                "google_sso": True,
                "microsoft_sso": True,
                "saml_enabled": False,
                "ldap_enabled": False,
            },
            "storage": {
                "provider": "s3",
                "bucket": "eskoolia-prod",
                "cdn_enabled": True,
                "max_file_size_mb": 100,
            },
            "api": {
                "rate_limiting": True,
                "api_versioning": "v1",
                "api_documentation_url": "/api/docs/",
                "swagger_ui_enabled": True,
            },
        }
        return Response(PolicySettingsSerializer(payload).data)


class PoliciesExportView(SuperAdminBaseAPIView):
    def get(self, request):
        export_format = (request.query_params.get("format") or "json").lower()
        data = PolicyGroupSerializer(_policy_groups(), many=True).data

        if export_format in {"yaml", "yml"}:
            response = HttpResponse(yaml.safe_dump(data, sort_keys=False, default_flow_style=False), content_type="application/yaml")
            response["Content-Disposition"] = 'attachment; filename="policies.yaml"'
            return response

        response = HttpResponse(json.dumps(data, indent=2, default=str), content_type="application/json")
        response["Content-Disposition"] = 'attachment; filename="policies.json"'
        return response


# ---------------------------------------------------------------------------
# LLM Access Management (Tasks 4 & 5)
# ---------------------------------------------------------------------------

class SchoolLLMListView(SuperAdminBaseAPIView):
    """GET /api/v1/super-admin/llm/schools/
    List all School records with their LLM access status.
    Supports ?llm_enabled=true|false filter.
    """

    def get(self, request):
        qs = School.objects.select_related("llm_enabled_by", "tenant_record").order_by("name")

        llm_param = request.query_params.get("llm_enabled")
        if llm_param is not None:
            qs = qs.filter(llm_enabled=(llm_param.lower() == "true"))

        data = [
            {
                "id": s.id,
                "name": s.name,
                "code": s.code,
                "tenant_id": s.tenant_record.tenant_id if hasattr(s, "tenant_record") else "",
                "llm_enabled": s.llm_enabled,
                "llm_enabled_at": s.llm_enabled_at,
                "llm_enabled_by": s.llm_enabled_by.username if s.llm_enabled_by_id else None,
                "is_active": s.is_active,
            }
            for s in qs
        ]
        return Response({"count": len(data), "results": data})


class ToggleSchoolLLMView(SuperAdminBaseAPIView):
    """POST /api/v1/super-admin/llm/schools/<school_id>/
    Enable or disable LLM access for a school.
    Body: {"enabled": true|false}
    """

    def post(self, request, school_id: int):
        enabled = bool(request.data.get("enabled"))
        school = get_object_or_404(School, pk=school_id)

        school.llm_enabled = enabled
        school.llm_enabled_at = timezone.now() if enabled else None
        school.llm_enabled_by = request.user if enabled else None
        school.save(update_fields=["llm_enabled", "llm_enabled_at", "llm_enabled_by"])

        log_audit(
            action="llm.access_enabled" if enabled else "llm.access_disabled",
            tenant_id=school.tenant_record.tenant_id if hasattr(school, "tenant_record") else school.code,
            status="success",
            actor_user=request.user,
            actor_ip=self._client_ip(request),
            details={
                "school_id": school.id,
                "school_name": school.name,
                "llm_enabled": enabled,
            },
        )

        return Response(
            {
                "school_id": school.id,
                "school_name": school.name,
                "llm_enabled": school.llm_enabled,
                "llm_enabled_at": school.llm_enabled_at,
                "llm_enabled_by": request.user.username if enabled else None,
            },
            status=status.HTTP_200_OK,
        )


class SchoolFormChoicesView(SuperAdminBaseAPIView):
    """GET /api/super-admin/schools/form-choices/
    Returns the allowed values for school form dropdowns.
    These are the canonical lists validated by the serializer.
    """

    def get(self, request):
        return Response(
            {
                "school_types": SCHOOL_TYPES,
                "mediums_of_instruction": MEDIUMS,
                "states": [{"code": code, "name": name} for code, name in sorted(STATES.items(), key=lambda s: s[1])],
            },
            status=status.HTTP_200_OK,
        )


class BotTelemetryListView(SuperAdminBaseAPIView):
    """Cross-tenant "Ask eSkoolia" query log — recognition-rate comparison
    across resolver types (manifest-fuzzy today, LLM once switched on)."""

    def get_queryset(self):
        from apps.assistant.models import BotQueryLog

        queryset = self._public_queryset(BotQueryLog).select_related("school", "user").order_by("-created_at")

        resolver_type = self.request.query_params.get("resolver_type")
        if resolver_type:
            queryset = queryset.filter(resolver_type=resolver_type)

        school_id = self.request.query_params.get("school_id")
        if school_id:
            queryset = queryset.filter(school_id=school_id)

        return queryset

    def get(self, request):
        from apps.assistant.serializers import BotQueryLogReadSerializer

        return self._paginate(request, self.get_queryset(), BotQueryLogReadSerializer)


class BotTelemetrySummaryView(SuperAdminBaseAPIView):
    """Recognition rate per resolver_type: resolved vs. 'unrecognized'."""

    def get(self, request):
        from apps.assistant.models import BotQueryLog

        rows = self._public_queryset(BotQueryLog).values("resolver_type", "resolved_intent_id")
        summary: dict[str, dict[str, int]] = {}
        for row in rows:
            bucket = summary.setdefault(row["resolver_type"], {"total": 0, "resolved": 0})
            bucket["total"] += 1
            if row["resolved_intent_id"] and row["resolved_intent_id"] != "unrecognized":
                bucket["resolved"] += 1

        result = [
            {
                "resolver_type": resolver_type,
                "total": stats["total"],
                "resolved": stats["resolved"],
                "recognition_rate": round(stats["resolved"] / stats["total"], 4) if stats["total"] else 0.0,
            }
            for resolver_type, stats in summary.items()
        ]
        return Response(result, status=status.HTTP_200_OK)
