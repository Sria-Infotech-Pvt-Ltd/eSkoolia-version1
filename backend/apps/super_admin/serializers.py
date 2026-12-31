"""Serializers for the Super Admin Console APIs.

These serializers mirror the Sprint 0 TypeScript contracts used by the
frontend super-admin screens.
"""

from __future__ import annotations

import re
from collections import OrderedDict

from rest_framework import serializers

from django.utils.text import slugify

from apps.tenancy import billing
from apps.tenancy.models import (
    PlatformBilling,
    SchoolTenant,
    SubscriptionPlan,
    SuperAdminInvoice,
    SuperAdminPolicy,
    TenantAuditLog,
)
from apps.tenancy.states import STATES, state_code

SCHOOL_TYPES = ["K-12 · Day school", "K-12 · Residential", "Pre-primary only", "Secondary only", "Higher Secondary / Jr. College"]
MEDIUMS = ["English", "English & Hindi", "English & Telugu", "Telugu", "Hindi", "Urdu", "Kannada", "Tamil", "Marathi"]
BRAND_COLOR = re.compile(r"#[0-9A-Fa-f]{6}")


def check_gstin(value):
    value = (value or "").strip().upper()
    if value and (not re.fullmatch(r"[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]", value) or value[:2] not in STATES):
        raise serializers.ValidationError("Invalid GSTIN. It has 15 characters and starts with the state code, for example 27AABCU9603R1ZX.")
    return value


def check_pan(value):
    value = (value or "").strip().upper()
    if value and not re.fullmatch(r"[A-Z]{5}[0-9]{4}[A-Z]", value):
        raise serializers.ValidationError("Invalid PAN format. Must be 10 characters, e.g. AABCU9603R")
    return value


POLICY_GROUP_METADATA = OrderedDict(
    [
        ("security", {"label": "Security", "description": "Security and authentication policies."}),
        ("data_isolation", {"label": "Data Isolation", "description": "Cross-tenant isolation and audit rules."}),
        ("billing", {"label": "Billing", "description": "Tax, invoicing, and collections policies."}),
        ("system", {"label": "System", "description": "Operational and platform settings."}),
    ]
)


class MrrDataSerializer(serializers.Serializer):
    current = serializers.FloatField()
    previous = serializers.FloatField()
    trend = serializers.FloatField()


class BoardBreakdownSerializer(serializers.Serializer):
    board = serializers.CharField()
    count = serializers.IntegerField()
    percent = serializers.FloatField()


class TrendDataSerializer(serializers.Serializer):
    students = serializers.FloatField()
    mrr = serializers.FloatField()


class RecentActivityEventSerializer(serializers.Serializer):
    id = serializers.CharField()
    timestamp = serializers.DateTimeField()
    actor = serializers.CharField()
    action = serializers.CharField()
    detail = serializers.CharField()
    severity = serializers.ChoiceField(choices=["info", "warning", "error"])
    tenantId = serializers.CharField(required=False, allow_null=True)
    schoolName = serializers.CharField(required=False, allow_null=True)


class DashboardDataSerializer(serializers.Serializer):
    totalSchools = serializers.IntegerField()
    activeSchools = serializers.IntegerField()
    totalStudents = serializers.IntegerField()
    activeStudents = serializers.IntegerField(default=0)
    inactiveStudents = serializers.IntegerField(default=0)
    totalStaff = serializers.IntegerField()
    mrr = MrrDataSerializer()
    alertCount = serializers.IntegerField()
    overdueCount = serializers.IntegerField(default=0)
    blockedCount = serializers.IntegerField(default=0)
    gstCollected = serializers.FloatField(default=0)
    boardBreakdown = BoardBreakdownSerializer(many=True)
    trends = TrendDataSerializer()
    recentEvents = RecentActivityEventSerializer(many=True, required=False)
    stateBreakdown = serializers.ListField(child=serializers.DictField(), required=False, default=list)
    planBreakdown = serializers.ListField(child=serializers.DictField(), required=False, default=list)


class SchoolTenantBaseSerializer(serializers.ModelSerializer):
    students = serializers.SerializerMethodField()
    activeStudents = serializers.SerializerMethodField()
    staff = serializers.SerializerMethodField()
    lastActivity = serializers.DateTimeField(source="last_activity_at", read_only=True, allow_null=True)
    udiseCode = serializers.CharField(source="udise_code", required=False, allow_blank=True, allow_null=True)
    due_amount = serializers.FloatField(read_only=True, default=0)
    overdue_amount = serializers.FloatField(read_only=True, default=0)

    def get_students(self, obj):
        v = getattr(obj, "live_student_count", None)
        return v if v is not None else (obj.student_count or 0)

    def get_activeStudents(self, obj):
        v = getattr(obj, "live_active_student_count", None)
        return v if v is not None else 0

    def get_staff(self, obj):
        v = getattr(obj, "live_staff_count", None)
        return v if v is not None else (obj.staff_count or 0)

    class Meta:
        model = SchoolTenant
        fields = [
            "tenant_id",
            "name",
            "short_code",
            "subdomain_url",
            "shard_region",
            "storage_region",
            "backup_retention",
            "sso_method",
            "api_access",
            "plan",
            "status",
            "provisioned_at",
            "board",
            "state",
            "region",
            "gstin",
            "udiseCode",
            "pan",
            "students",
            "activeStudents",
            "seats",
            "staff",
            "lastActivity",
            "principal_name",
            "principal_email",
            "principal_phone",
            "principal_designation",
            "alternate_contact",
            "owner_role",
            "campus_address",
            "city",
            "pin_code",
            "affiliation_number",
            "affiliation_valid_till",
            "logo_url",
            "brand_color",
            "school_type",
            "school_phone",
            "school_email",
            "website",
            "country",
            "medium_of_instruction",
            "year_established",
            "motto",
            "student_seat_limit",
            "staff_seat_limit",
            "storage_cap_gb",
            "trial_days",
            "go_live_date",
            "trial_ends_at",
            "billing_cycle",
            "due_amount",
            "overdue_amount",
        ]
        read_only_fields = ["tenant_id"]


class SchoolTenantListSerializer(SchoolTenantBaseSerializer):
    pass


class SchoolTenantDetailSerializer(SchoolTenantBaseSerializer):
    schema_name = serializers.CharField(read_only=True)

    class Meta(SchoolTenantBaseSerializer.Meta):
        fields = SchoolTenantBaseSerializer.Meta.fields + ["schema_name"]
        read_only_fields = SchoolTenantBaseSerializer.Meta.read_only_fields + ["schema_name"]


class _SchoolRules:
    """The same checks when a school is added and when it is changed."""

    def validate_school_type(self, value):
        if value and value not in SCHOOL_TYPES and value != getattr(self.instance, "school_type", None):  # a school may have written its own
            raise serializers.ValidationError(f"Choose one of: {', '.join(SCHOOL_TYPES)}")
        return value

    def validate_gstin(self, value):
        return check_gstin(value)

    def validate_pan(self, value):
        return check_pan(value)

    def validate_brand_color(self, value):
        if value and not BRAND_COLOR.fullmatch(value):
            raise serializers.ValidationError("Choose a colour like #5836E0.")
        return value

    def validate_billing_cycle(self, value):
        if value and value not in billing.CYCLES:
            raise serializers.ValidationError("Choose how often this school pays.")
        return value or None

    def validate_year_established(self, value):
        from django.utils import timezone

        if value and not 1800 <= value <= timezone.localdate().year:
            raise serializers.ValidationError("Enter the year the school was founded.")
        return value


class SchoolTenantUpdateSerializer(_SchoolRules, serializers.ModelSerializer):
    class Meta:
        model = SchoolTenant
        fields = [
            "name", "short_code", "subdomain_url", "shard_region", "storage_region", "backup_retention", "sso_method", "api_access", "plan", "status",
            "board", "state", "region", "gstin", "udise_code", "pan", "seats", "student_count", "staff_count", "last_activity_at",
            "principal_name", "principal_email", "principal_phone", "principal_designation", "alternate_contact", "owner_role", "school_phone", "school_email", "website", "campus_address", "city", "pin_code", "country",
            "affiliation_number", "affiliation_valid_till", "school_type", "medium_of_instruction", "year_established", "motto", "logo_url", "brand_color",
            "student_seat_limit", "staff_seat_limit", "storage_cap_gb", "trial_days", "go_live_date", "trial_ends_at", "billing_cycle",
        ]

    _VALID_STATUSES = {"trial", "active", "suspended", "archived", "pending", "onboarding", "provisioning"}

    def validate_status(self, value):
        if value and value not in self._VALID_STATUSES:
            raise serializers.ValidationError(
                f"Invalid status '{value}'. Must be one of: "
                + ", ".join(sorted(self._VALID_STATUSES))
            )
        return value


class ProvisionSchoolRequestSerializer(_SchoolRules, serializers.Serializer):
    name = serializers.CharField(max_length=255)
    subdomain_url = serializers.CharField(max_length=128)
    state = serializers.CharField(max_length=64)
    board = serializers.ChoiceField(choices=["CBSE", "SSC_AP", "ICSE", "SSC_TG", "OTHER"])
    plan = serializers.CharField(max_length=32)

    def validate_plan(self, value):
        from apps.tenancy.models import SubscriptionPlan
        valid_codes = set(SubscriptionPlan.objects.values_list('code', flat=True))
        valid_codes.update(['trial', 'custom'])
        if value and value not in valid_codes:
            raise serializers.ValidationError(
                f'"{value}" is not a valid plan. Valid options: {", ".join(sorted(valid_codes))}'
            )
        return value
    shard_region = serializers.CharField(max_length=64, required=False, allow_blank=True)
    storage_region = serializers.CharField(max_length=64, required=False, allow_blank=True)
    backup_retention = serializers.IntegerField(required=False, default=30, min_value=1)
    sso_method = serializers.CharField(max_length=64, required=False, default="native")
    short_code = serializers.CharField(max_length=64, required=False, allow_blank=True, default="")
    gstin = serializers.CharField(max_length=32, required=False, allow_blank=True, default="")
    pan = serializers.CharField(max_length=10, required=False, allow_blank=True, default="")
    udise_code = serializers.CharField(max_length=32, required=False, allow_blank=True, default="")
    seats = serializers.IntegerField(required=False, allow_null=True, default=0)
    brand_color = serializers.CharField(max_length=32, required=False, allow_blank=True, default="")
    logo_url = serializers.CharField(max_length=512, required=False, allow_blank=True, default="")
    # Contact & address
    principal_name = serializers.CharField(max_length=128, required=False, allow_blank=True, default="")
    principal_email = serializers.EmailField(max_length=128, required=False, allow_blank=True, default="")
    principal_phone = serializers.CharField(max_length=20, required=False, allow_blank=True, default="")
    campus_address = serializers.CharField(required=False, allow_blank=True, default="")
    city = serializers.CharField(max_length=64, required=False, allow_blank=True, default="")
    pin_code = serializers.CharField(max_length=6, required=False, allow_blank=True, default="")
    # Board affiliation
    affiliation_number = serializers.CharField(max_length=64, required=False, allow_blank=True, default="")
    affiliation_valid_till = serializers.DateField(required=False, allow_null=True, default=None)
    principal_designation = serializers.CharField(max_length=50, required=False, allow_blank=True, default="")
    alternate_contact = serializers.CharField(max_length=20, required=False, allow_blank=True, default="")
    owner_role = serializers.CharField(max_length=50, required=False, allow_blank=True, default="")
    # The school's first academic year. Empty = April to March
    academic_year_start = serializers.DateField(required=False, allow_null=True, default=None)
    academic_year_end = serializers.DateField(required=False, allow_null=True, default=None)

    def validate(self, attrs):
        start, end = attrs["academic_year_start"], attrs["academic_year_end"]
        if bool(start) != bool(end) or (start and end <= start):
            raise serializers.ValidationError({"academic_year_end": "The academic year must end after it starts."})
        return super().validate(attrs)

    # The rest of what Settings > School Info shows, so the school does not have to type it again
    school_type = serializers.CharField(max_length=64, required=False, allow_blank=True, default="")
    medium_of_instruction = serializers.CharField(max_length=64, required=False, allow_blank=True, default="")
    year_established = serializers.IntegerField(required=False, allow_null=True, default=None)
    motto = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")
    school_phone = serializers.CharField(max_length=20, required=False, allow_blank=True, default="")
    school_email = serializers.EmailField(max_length=128, required=False, allow_blank=True, default="")
    website = serializers.URLField(max_length=255, required=False, allow_blank=True, default="")
    # Plan and limits. Empty = as the plan says
    student_seat_limit = serializers.IntegerField(required=False, allow_null=True, min_value=0, default=None)
    staff_seat_limit = serializers.IntegerField(required=False, allow_null=True, min_value=0, default=None)
    storage_cap_gb = serializers.IntegerField(required=False, allow_null=True, min_value=0, default=None)
    trial_days = serializers.IntegerField(required=False, allow_null=True, min_value=0, max_value=365, default=None)
    go_live_date = serializers.DateField(required=False, allow_null=True, default=None)
    billing_cycle = serializers.CharField(max_length=16, required=False, allow_blank=True, allow_null=True, default=None)
    # Optional admin credentials — auto-generated if omitted
    admin_username = serializers.CharField(max_length=150, required=False, allow_blank=True, default="")
    admin_password = serializers.CharField(max_length=128, required=False, allow_blank=True, default="")
    # Optional SMTP configuration — schools often don't know how to set this up
    # later, so super-admin can seed it directly at provisioning time. Entirely
    # optional; a school can still configure/change this later in Settings.
    smtp_host = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")
    smtp_port = serializers.IntegerField(required=False, default=587, min_value=1)
    smtp_username = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")
    smtp_password = serializers.CharField(max_length=512, required=False, allow_blank=True, default="")
    smtp_from_email = serializers.EmailField(max_length=254, required=False, allow_blank=True, default="")
    smtp_use_tls = serializers.BooleanField(required=False, default=True)
    smtp_sender_name = serializers.CharField(max_length=120, required=False, allow_blank=True, default="")


class ProvisionSchoolResponseSerializer(serializers.Serializer):
    tenant_id = serializers.CharField()
    status = serializers.CharField()
    message = serializers.CharField(required=False)
    # ERP school + admin credentials returned after provisioning
    school_id = serializers.IntegerField(required=False, allow_null=True)
    admin_username = serializers.CharField(required=False, allow_null=True)
    admin_password = serializers.CharField(required=False, allow_null=True)


class InvoiceSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)
    tenant_id = serializers.SerializerMethodField()
    line_items = serializers.JSONField()
    tax_breakdown = serializers.JSONField()
    paid_amount = serializers.FloatField(read_only=True)
    due_amount = serializers.FloatField(read_only=True)
    last_payment_on = serializers.DateField(read_only=True)
    payments = serializers.SerializerMethodField()
    status = serializers.SerializerMethodField()
    days_overdue = serializers.SerializerMethodField()
    grand_total = serializers.FloatField(read_only=True)

    class Meta:
        model = SuperAdminInvoice
        fields = [
            "id",
            "invoice_number",
            "school_name",
            "tenant_id",
            "invoice_date",
            "due_date",
            "status",
            "seller_name",
            "seller_gstin",
            "seller_state",
            "buyer_name",
            "buyer_gstin",
            "buyer_state",
            "line_items",
            "tax_breakdown",
            "notes",
            "terms_conditions",
            "reverse_charge",
            "seller_address",
            "buyer_address",
            "buyer_email",
            "plan_code",
            "period_start",
            "period_end",
            "cancel_reason",
            "days_overdue",
            "grand_total",
            "paid_amount",
            "due_amount",
            "last_payment_on",
            "payments",
            "created_at",
            "updated_at",
        ]

    def get_tenant_id(self, obj):
        return obj.tenant.tenant_id if obj.tenant_id and obj.tenant else ""

    def get_status(self, obj):
        return billing.shown_status(obj)

    def get_days_overdue(self, obj):
        return billing.days_overdue(obj)

    def get_payments(self, obj):
        return InvoicePaymentSerializer(obj.payments.all(), many=True).data


class InvoicePaymentSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)
    amount = serializers.FloatField()
    received_by_username = serializers.SerializerMethodField()
    reversed_by_username = serializers.SerializerMethodField()

    class Meta:
        from apps.tenancy.models import SuperAdminInvoicePayment
        model = SuperAdminInvoicePayment
        fields = [
            "id",
            "amount",
            "paid_on",
            "method",
            "reference_no",
            "notes",
            "received_by_username",
            "created_at",
            "receipt_number",
            "reversed_at",
            "reversed_by_username",
            "reversal_reason",
        ]

    def get_received_by_username(self, obj):
        return obj.received_by.username if obj.received_by_id else ""

    def get_reversed_by_username(self, obj):
        return obj.reversed_by.username if obj.reversed_by_id else ""


class InvoicePaymentCreateSerializer(serializers.Serializer):
    amount = serializers.DecimalField(max_digits=12, decimal_places=2, allow_null=True)
    paid_on = serializers.DateField(required=False)
    method = serializers.ChoiceField(
        choices=[
            "bank_transfer", "upi", "cheque", "cash",
            "razorpay", "stripe", "adjustment", "other",
        ],
        required=False,
        default="bank_transfer",
    )
    reference_no = serializers.CharField(max_length=128, required=False, allow_blank=True)
    notes = serializers.CharField(required=False, allow_blank=True)


class InvoiceLineSerializer(serializers.Serializer):
    description = serializers.CharField(max_length=255)
    sac_code = serializers.RegexField(r"^\d{4,8}$", required=False, default="998313", error_messages={"invalid": "The SAC code has 4 to 8 digits."})
    quantity = serializers.DecimalField(max_digits=8, decimal_places=2, min_value=0)
    unit_price = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=0)


class InvoiceCreateSerializer(serializers.Serializer):
    """What to invoice, for whom and until when. Names, addresses, tax and totals are filled in on the server."""

    tenant_id = serializers.CharField()
    invoice_date = serializers.DateField()
    due_date = serializers.DateField()
    status = serializers.ChoiceField(choices=["draft", "sent"], required=False, default="draft")
    line_items = InvoiceLineSerializer(many=True, allow_empty=False)
    plan_code = serializers.CharField(max_length=64, required=False, allow_blank=True, default="")
    period_start = serializers.DateField(required=False, allow_null=True, default=None)
    period_end = serializers.DateField(required=False, allow_null=True, default=None)
    notes = serializers.CharField(required=False, allow_blank=True, default="")
    terms_conditions = serializers.CharField(required=False, allow_blank=True, allow_null=True, default=None)  # left out: the usual terms
    reverse_charge = serializers.BooleanField(required=False, default=False)
    force = serializers.BooleanField(required=False, default=False)

    def validate(self, data):
        if data["due_date"] < data["invoice_date"]:
            raise serializers.ValidationError({"due_date": "Due date cannot be before the invoice date."})
        self.check_period(data["period_start"], data["period_end"])
        return data

    @staticmethod
    def check_period(start, end):
        if bool(start) != bool(end) or (start and end < start):
            raise serializers.ValidationError({"period_end": "Enter the first and the last day this invoice pays for."})


class InvoiceUpdateSerializer(serializers.Serializer):
    """What may still change on an invoice. Its lines and tax only while it is a draft; after that, cancel it and make a new one.

    Paid, partly paid and overdue are not choices. They follow from the payments and the date.
    """

    status = serializers.ChoiceField(choices=["draft", "sent", "cancelled"], required=False, error_messages={
        "invalid_choice": "Record a payment to mark an invoice as paid. Overdue follows from the due date."})
    line_items = InvoiceLineSerializer(many=True, allow_empty=False, required=False)
    reverse_charge = serializers.BooleanField(required=False)
    period_start = serializers.DateField(required=False, allow_null=True)
    period_end = serializers.DateField(required=False, allow_null=True)
    due_date = serializers.DateField(required=False)
    notes = serializers.CharField(required=False, allow_blank=True)
    terms_conditions = serializers.CharField(required=False, allow_blank=True)


    DRAFT_ONLY = ("line_items", "reverse_charge", "period_start", "period_end")

    def validate(self, data):
        if "period_start" in data or "period_end" in data:
            InvoiceCreateSerializer.check_period(data.get("period_start"), data.get("period_end"))
        return data


class BillingFormatSerializer(serializers.ModelSerializer):
    class Meta:
        model = PlatformBilling
        exclude = ["id"]
        read_only_fields = ["logo_url", "updated_by", "updated_at"]

    def validate_state(self, value):
        if value and not state_code(value):
            raise serializers.ValidationError("Choose a state.")
        return state_code(value)

    def validate_gstin(self, value):
        return check_gstin(value)

    def validate_pan(self, value):
        return check_pan(value)

    def validate_accent_color(self, value):
        if not BRAND_COLOR.fullmatch(value):
            raise serializers.ValidationError("Choose a colour like #5836E0.")
        return value

    def _prefix(self, value):
        value = value.strip().upper()
        if not re.fullmatch(r"[A-Z0-9]{1,4}", value):
            raise serializers.ValidationError("Use 1 to 4 letters or digits.")  # with the year and the number: at most 16, as GST allows
        return value

    validate_invoice_prefix = validate_receipt_prefix = _prefix

    def validate_ifsc(self, value):
        value = value.strip().upper()
        if value and not re.fullmatch(r"[A-Z]{4}0[A-Z0-9]{6}", value):
            raise serializers.ValidationError("An IFSC has 11 characters, for example ABCD0123456.")
        return value

    def validate_account_number(self, value):
        value = value.replace(" ", "")
        if value and not re.fullmatch(r"[A-Za-z0-9]{6,34}", value):
            raise serializers.ValidationError("Check the account number.")
        return value

    def validate_upi_id(self, value):
        value = value.strip()
        if value and not re.fullmatch(r"[A-Za-z0-9._-]{2,}@[A-Za-z0-9.]{2,}", value):
            raise serializers.ValidationError("A UPI ID looks like name@bank.")
        return value

    def validate_notice_days(self, value):
        if value > 60:
            raise serializers.ValidationError("Choose 60 days or fewer.")
        return value

    def validate(self, data):
        now = lambda field: data.get(field, getattr(self.instance, field, ""))  # noqa: E731
        if now("gstin") and now("state") and now("gstin")[:2] != now("state"):
            raise serializers.ValidationError({"gstin": f"This GSTIN belongs to {STATES[now('gstin')[:2]]}. Check the number or the state."})
        if now("gstin") and now("pan") and now("gstin")[2:12] != now("pan"):
            raise serializers.ValidationError({"pan": "This PAN is not the one inside the GSTIN."})
        if now("invoice_prefix") == now("receipt_prefix"):
            raise serializers.ValidationError({"receipt_prefix": "Invoices and receipts need different letters."})
        return data


class SubscriptionPlanSerializer(serializers.ModelSerializer):
    price_inr = serializers.FloatField()

    class Meta:
        model = SubscriptionPlan
        fields = [
            "code",
            "name",
            "description",
            "price_inr",
            "billing_cycle",
            "popular",
            "features",
            "is_active",
            "sort_order",
            "sac_code",
            "default_student_seats",
            "default_staff_seats",
            "default_storage_gb",
            "default_trial_days",
        ]


class SubscriptionPlanCreateSerializer(serializers.Serializer):
    code = serializers.SlugField(max_length=64, required=False, allow_blank=True)
    name = serializers.CharField(max_length=128)
    description = serializers.CharField(required=False, allow_blank=True)
    price_inr = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=0)
    billing_cycle = serializers.ChoiceField(
        choices=[("monthly", "Monthly"), ("yearly", "Yearly")],
        default="monthly",
    )
    popular = serializers.BooleanField(required=False, default=False)
    features = serializers.ListField(
        child=serializers.CharField(allow_blank=False, max_length=255),
        required=False,
        default=list,
    )
    sort_order = serializers.IntegerField(required=False, min_value=0, default=0)
    is_active = serializers.BooleanField(required=False, default=True)
    sac_code = serializers.CharField(max_length=16, required=False, default='998313', allow_blank=True)
    default_student_seats = serializers.IntegerField(required=False, allow_null=True, min_value=0)
    default_staff_seats = serializers.IntegerField(required=False, allow_null=True, min_value=0)
    default_storage_gb = serializers.IntegerField(required=False, allow_null=True, min_value=0)
    default_trial_days = serializers.IntegerField(required=False, allow_null=True, min_value=0, max_value=365)

    def validate(self, attrs):
        code = (attrs.get("code") or "").strip()
        if not code:
            code = slugify(attrs["name"])[:64]
        if not code:
            raise serializers.ValidationError({"code": "Unable to derive plan code from name."})
        if SubscriptionPlan.objects.filter(code=code).exists():
            raise serializers.ValidationError({"code": f"Plan code '{code}' already exists."})
        attrs["code"] = code
        return attrs


class SubscriptionPlanUpdateSerializer(serializers.Serializer):
    """Partial update for an existing subscription plan. Code is immutable."""

    name = serializers.CharField(max_length=128, required=False)
    description = serializers.CharField(required=False, allow_blank=True)
    price_inr = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=0, required=False
    )
    billing_cycle = serializers.ChoiceField(
        choices=[("monthly", "Monthly"), ("yearly", "Yearly")], required=False
    )
    popular = serializers.BooleanField(required=False)
    features = serializers.ListField(
        child=serializers.CharField(allow_blank=False, max_length=255),
        required=False,
    )
    sort_order = serializers.IntegerField(required=False, min_value=0)
    is_active = serializers.BooleanField(required=False)
    sac_code = serializers.CharField(max_length=16, required=False, allow_blank=True)
    default_student_seats = serializers.IntegerField(required=False, allow_null=True, min_value=0)
    default_staff_seats = serializers.IntegerField(required=False, allow_null=True, min_value=0)
    default_storage_gb = serializers.IntegerField(required=False, allow_null=True, min_value=0)
    default_trial_days = serializers.IntegerField(required=False, allow_null=True, min_value=0, max_value=365)


class AuditEventSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)
    timestamp = serializers.DateTimeField(source="created_at", read_only=True)
    actor = serializers.SerializerMethodField()
    detail = serializers.SerializerMethodField()
    severity = serializers.SerializerMethodField()
    school_name = serializers.SerializerMethodField()
    affected_fields = serializers.SerializerMethodField()
    before_values = serializers.SerializerMethodField()
    after_values = serializers.SerializerMethodField()

    class Meta:
        model = TenantAuditLog
        fields = [
            "id",
            "timestamp",
            "actor",
            "actor_ip",
            "action",
            "detail",
            "severity",
            "tenant_id",
            "school_name",
            "affected_fields",
            "before_values",
            "after_values",
            "status",
            "error_message",
        ]

    def _details(self, obj):
        details = obj.details or {}
        return details if isinstance(details, dict) else {}

    def get_actor(self, obj):
        return obj.actor_username or "System"

    def get_detail(self, obj):
        details = self._details(obj)
        if details.get("message"):
            return str(details["message"])
        if details.get("detail"):
            return str(details["detail"])
        if details:
            return ", ".join(f"{key}={value}" for key, value in list(details.items())[:3])
        return obj.action

    def get_severity(self, obj):
        if obj.status == "failed":
            return "error"
        if obj.status == "partial":
            return "warning"
        return "info"

    def get_school_name(self, obj):
        details = self._details(obj)
        if details.get("school_name"):
            return details["school_name"]
        if obj.tenant_id:
            tenant = SchoolTenant.objects.using("default").filter(tenant_id=obj.tenant_id).only("name").first()
            return tenant.name if tenant else None
        return None

    def get_affected_fields(self, obj):
        details = self._details(obj)
        return details.get("affected_fields") or []

    def get_before_values(self, obj):
        details = self._details(obj)
        return details.get("before_values") or {}

    def get_after_values(self, obj):
        details = self._details(obj)
        return details.get("after_values") or {}


class PolicySerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)
    value = serializers.JSONField()
    default_value = serializers.JSONField(required=False, allow_null=True)

    class Meta:
        model = SuperAdminPolicy
        fields = [
            "id",
            "key",
            "category",
            "description",
            "value",
            "value_type",
            "is_toggle",
            "is_overridable",
            "default_value",
            "created_at",
            "updated_at",
            "updated_by",
            "version",
        ]


class PolicyGroupSerializer(serializers.Serializer):
    category = serializers.CharField()
    label = serializers.CharField()
    description = serializers.CharField()
    policies = PolicySerializer(many=True)


class PolicySettingsSerializer(serializers.Serializer):
    system = serializers.DictField()
    notification = serializers.DictField()
    integrations = serializers.DictField()
    storage = serializers.DictField()
    api = serializers.DictField()
