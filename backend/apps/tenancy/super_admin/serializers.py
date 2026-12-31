from __future__ import annotations

from rest_framework import serializers

from apps.tenancy.models import (
    SchoolTenant,
    SuperAdminFeatureToggle,
    SuperAdminInvoice,
    SuperAdminPolicy,
    TenantAuditLog,
)


# Allowed values for tenant-level billing cadence. Kept in sync with
# BillingPlansView.ALLOWED_BILLING_CYCLES on the view side.
TENANT_BILLING_CYCLES = ("annual", "half_yearly", "quarterly", "monthly")
TRIAL_DAY_CHOICES = (0, 7, 14, 30, 60, 90)


class SchoolTenantSerializer(serializers.ModelSerializer):
    students = serializers.IntegerField(source="student_count", read_only=True)
    staff = serializers.IntegerField(source="staff_count", read_only=True)
    lastActivity = serializers.DateTimeField(source="last_activity_at", read_only=True)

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
            "udise_code",
            "pan",
            "students",
            "staff",
            "seats",
            "lastActivity",
            "brand_color",
            "logo_url",
            # School identity metadata
            "school_type",
            "medium_of_instruction",
            "year_established",
            "motto",
            # Contact & address
            "principal_name",
            "principal_email",
            "principal_phone",
            "school_phone",
            "school_email",
            "website",
            "campus_address",
            "city",
            "pin_code",
            "country",
            # Board affiliation
            "affiliation_number",
            # Plan & capacity overrides
            "student_seat_limit",
            "staff_seat_limit",
            "storage_cap_gb",
            "trial_days",
            "go_live_date",
            "trial_ends_at",
            "billing_cycle",
        ]


class ProvisionSchoolSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=255)
    subdomain_url = serializers.CharField(max_length=128)
    state = serializers.CharField(max_length=64)
    board = serializers.CharField(max_length=32)
    plan = serializers.CharField(max_length=32)

    def validate_plan(self, value):
        from apps.tenancy.models import SubscriptionPlan
        valid_codes = set(SubscriptionPlan.objects.values_list('code', flat=True))
        # Always allow built-in fallback values even if no catalog plans exist
        valid_codes.update(['trial', 'custom'])
        if value and value not in valid_codes:
            raise serializers.ValidationError(
                f'"{value}" is not a valid plan. Valid options: {", ".join(sorted(valid_codes))}'
            )
        return value
    shard_region = serializers.CharField(max_length=64, required=False, allow_blank=True)
    storage_region = serializers.CharField(max_length=64, required=False, allow_blank=True)
    backup_retention = serializers.IntegerField(required=False, min_value=1)
    sso_method = serializers.CharField(max_length=64, required=False, allow_blank=True)
    short_code = serializers.CharField(max_length=16, required=False, allow_blank=True)
    gstin = serializers.CharField(max_length=32, required=False, allow_blank=True)
    pan = serializers.CharField(max_length=32, required=False, allow_blank=True)
    udise_code = serializers.CharField(max_length=32, required=False, allow_blank=True)
    seats = serializers.IntegerField(required=False, min_value=0)
    brand_color = serializers.CharField(max_length=32, required=False, allow_blank=True)
    logo_url = serializers.CharField(max_length=512, required=False, allow_blank=True)
    # Plan & capacity overrides (null/omitted = inherit plan defaults)
    student_seat_limit = serializers.IntegerField(required=False, min_value=0, allow_null=True)
    staff_seat_limit = serializers.IntegerField(required=False, min_value=0, allow_null=True)
    storage_cap_gb = serializers.IntegerField(required=False, min_value=0, allow_null=True)
    trial_days = serializers.IntegerField(required=False, min_value=0, max_value=365, allow_null=True)
    go_live_date = serializers.DateField(required=False, allow_null=True)
    billing_cycle = serializers.ChoiceField(
        choices=TENANT_BILLING_CYCLES, required=False, allow_blank=True, allow_null=True
    )

    def validate_trial_days(self, value):
        if value is None:
            return value
        if value not in TRIAL_DAY_CHOICES:
            raise serializers.ValidationError(
                f"Trial period must be one of {sorted(TRIAL_DAY_CHOICES)} days."
            )
        return value


class SchoolTenantUpdateSerializer(serializers.Serializer):
    plan = serializers.CharField(max_length=32, required=False, allow_blank=True)

    def validate_plan(self, value):
        if not value:
            return value
        from apps.tenancy.models import SubscriptionPlan
        valid_codes = set(SubscriptionPlan.objects.values_list('code', flat=True))
        valid_codes.update(['trial', 'custom'])
        if value not in valid_codes:
            raise serializers.ValidationError(
                f'"{value}" is not a valid plan. Valid options: {", ".join(sorted(valid_codes))}'
            )
        return value
    status = serializers.ChoiceField(choices=["onboarding", "active", "trial", "suspended", "archived"], required=False)
    api_access = serializers.BooleanField(required=False)
    board = serializers.CharField(max_length=32, required=False)
    state = serializers.CharField(max_length=64, required=False)
    region = serializers.CharField(max_length=32, required=False)
    gstin = serializers.CharField(max_length=32, required=False, allow_blank=True)
    udise_code = serializers.CharField(max_length=32, required=False, allow_blank=True)
    pan = serializers.CharField(max_length=32, required=False, allow_blank=True)
    seats = serializers.IntegerField(required=False, min_value=0)
    student_count = serializers.IntegerField(required=False, min_value=0)
    staff_count = serializers.IntegerField(required=False, min_value=0)
    brand_color = serializers.CharField(max_length=32, required=False, allow_blank=True)
    logo_url = serializers.CharField(max_length=512, required=False, allow_blank=True)
    # School identity metadata
    school_type = serializers.CharField(max_length=64, required=False, allow_blank=True)
    medium_of_instruction = serializers.CharField(max_length=64, required=False, allow_blank=True)
    year_established = serializers.IntegerField(required=False, min_value=1800, max_value=2100, allow_null=True)
    motto = serializers.CharField(max_length=255, required=False, allow_blank=True)
    # Contact & address
    principal_name = serializers.CharField(max_length=128, required=False, allow_blank=True, allow_null=True)
    principal_email = serializers.EmailField(max_length=128, required=False, allow_blank=True, allow_null=True)
    principal_phone = serializers.CharField(max_length=20, required=False, allow_blank=True, allow_null=True)
    school_phone = serializers.CharField(max_length=20, required=False, allow_blank=True)
    school_email = serializers.EmailField(max_length=128, required=False, allow_blank=True)
    website = serializers.URLField(max_length=255, required=False, allow_blank=True)
    campus_address = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    city = serializers.CharField(max_length=64, required=False, allow_blank=True, allow_null=True)
    pin_code = serializers.CharField(max_length=6, required=False, allow_blank=True, allow_null=True)
    country = serializers.CharField(max_length=64, required=False, allow_blank=True)
    # Board affiliation
    affiliation_number = serializers.CharField(max_length=64, required=False, allow_blank=True, allow_null=True)
    # Plan & capacity overrides
    student_seat_limit = serializers.IntegerField(required=False, min_value=0, allow_null=True)
    staff_seat_limit = serializers.IntegerField(required=False, min_value=0, allow_null=True)
    storage_cap_gb = serializers.IntegerField(required=False, min_value=0, allow_null=True)
    trial_days = serializers.IntegerField(required=False, min_value=0, max_value=365, allow_null=True)
    go_live_date = serializers.DateField(required=False, allow_null=True)
    billing_cycle = serializers.ChoiceField(
        choices=TENANT_BILLING_CYCLES, required=False, allow_blank=True, allow_null=True
    )

    def validate_trial_days(self, value):
        if value is None:
            return value
        if value not in TRIAL_DAY_CHOICES:
            raise serializers.ValidationError(
                f"Trial period must be one of {sorted(TRIAL_DAY_CHOICES)} days."
            )
        return value

    def validate(self, attrs):
        # Cannot shrink seat / storage limits below current usage.
        tenant: SchoolTenant | None = self.context.get("tenant") if hasattr(self, "context") else None
        errors: dict[str, str] = {}
        if tenant is not None:
            new_student_cap = attrs.get("student_seat_limit")
            if new_student_cap not in (None, 0) and new_student_cap < (tenant.student_count or 0):
                errors["student_seat_limit"] = (
                    f"Cannot reduce student seat limit below current usage ({tenant.student_count})."
                )
            new_staff_cap = attrs.get("staff_seat_limit")
            if new_staff_cap not in (None, 0) and new_staff_cap < (tenant.staff_count or 0):
                errors["staff_seat_limit"] = (
                    f"Cannot reduce staff seat limit below current usage ({tenant.staff_count})."
                )
        if errors:
            raise serializers.ValidationError(errors)
        return attrs


class InvoiceSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)
    tenant_id = serializers.CharField(source="tenant.tenant_id", allow_null=True, required=False)
    line_items = serializers.JSONField()
    tax_breakdown = serializers.JSONField()
    buyer_email = serializers.SerializerMethodField()

    def get_buyer_email(self, invoice):
        school = invoice.tenant
        return (school.school_email or school.principal_email or "") if school else ""

    class Meta:
        model = SuperAdminInvoice
        fields = [
            "id",
            "buyer_email",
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
            "created_at",
            "updated_at",
        ]


class InvoiceCreateSerializer(serializers.Serializer):
    tenant_id = serializers.CharField(required=False, allow_blank=True)
    school_name = serializers.CharField(max_length=255)
    invoice_date = serializers.DateField()
    due_date = serializers.DateField()
    status = serializers.ChoiceField(choices=["draft", "sent", "paid", "overdue", "cancelled"], required=False)
    seller_name = serializers.CharField(max_length=255)
    seller_gstin = serializers.CharField(max_length=32, required=False, allow_blank=True)
    seller_state = serializers.CharField(max_length=64)
    buyer_name = serializers.CharField(max_length=255)
    buyer_gstin = serializers.CharField(max_length=32, required=False, allow_blank=True)
    buyer_state = serializers.CharField(max_length=64)
    line_items = serializers.ListField(child=serializers.DictField(), allow_empty=False)
    notes = serializers.CharField(required=False, allow_blank=True)
    terms_conditions = serializers.CharField(required=False, allow_blank=True)
    reverse_charge = serializers.BooleanField(required=False, default=False)

    def validate(self, data):
        if data.get("due_date") and data.get("invoice_date"):
            if data["due_date"] < data["invoice_date"]:
                raise serializers.ValidationError(
                    {"due_date": "Due date cannot be before the invoice date."}
                )
        return data


class AuditEventSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)
    timestamp = serializers.DateTimeField(source="created_at", read_only=True)
    actor = serializers.SerializerMethodField()
    detail = serializers.SerializerMethodField()
    severity = serializers.SerializerMethodField()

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
            "status",
            "error_message",
        ]

    def get_actor(self, obj):
        return obj.actor_username or "system"

    def get_detail(self, obj):
        details = obj.details or {}
        if isinstance(details, dict) and details:
            if "message" in details:
                return str(details["message"])
            return ", ".join(f"{k}={v}" for k, v in list(details.items())[:3])
        return obj.action

    def get_severity(self, obj):
        if obj.status == "failed":
            return "critical"
        if obj.status == "partial":
            return "warning"
        return "info"


class PolicySerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)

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
        ]


class FeatureToggleSerializer(serializers.ModelSerializer):
    class Meta:
        model = SuperAdminFeatureToggle
        fields = ["id", "key", "enabled", "config", "updated_by", "updated_at"]
