from decimal import Decimal

from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models


PREDEFINED_DEPARTMENT_TYPES = ["Academic", "Administrative", "Support", "Transport", "Finance"]


class DepartmentType(models.Model):
    """School-scoped custom department types (predefined types are returned from constants, not stored here)."""

    school = models.ForeignKey("tenancy.School", on_delete=models.CASCADE, related_name="department_types")
    name = models.CharField(max_length=50)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "hr_department_types"
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["school", "name"], name="uq_hr_dept_type_school_name"),
        ]

    def __str__(self):
        return self.name


class Department(models.Model):
    PREDEFINED_TYPES = PREDEFINED_DEPARTMENT_TYPES

    STATUS_ACTIVE = "active"
    STATUS_INACTIVE = "inactive"
    STATUS_ARCHIVED = "archived"
    STATUS_CHOICES = [
        (STATUS_ACTIVE, "Active"),
        (STATUS_INACTIVE, "Inactive"),
        (STATUS_ARCHIVED, "Archived"),
    ]

    WORKING_DAYS_CHOICES = [
        ("Monday - Friday", "Monday - Friday"),
        ("Monday - Saturday", "Monday - Saturday"),
        ("All 7 days", "All 7 days"),
    ]

    school = models.ForeignKey("tenancy.School", on_delete=models.CASCADE, related_name="departments")
    name = models.CharField(max_length=120)
    short_code = models.CharField(max_length=10, blank=True, default="")
    dept_type = models.CharField(max_length=50, blank=True, default="")
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default=STATUS_ACTIVE)
    working_days = models.CharField(max_length=30, choices=WORKING_DAYS_CHOICES, default="Monday - Friday", blank=True)
    head = models.ForeignKey(
        "Staff", null=True, blank=True, on_delete=models.SET_NULL, related_name="headed_departments"
    )
    deputy_head = models.ForeignKey(
        "Staff", null=True, blank=True, on_delete=models.SET_NULL, related_name="deputy_headed_departments"
    )
    description = models.TextField(blank=True)
    email = models.EmailField(max_length=255, blank=True, default="")
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "hr_departments"
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["school", "name"], name="uq_hr_dept_school_name"),
        ]

    def __str__(self):
        return self.name


class Designation(models.Model):
    school = models.ForeignKey("tenancy.School", on_delete=models.CASCADE, related_name="designations")
    department = models.ForeignKey(Department, on_delete=models.CASCADE, related_name="designations")
    name = models.CharField(max_length=120)
    short_code = models.CharField(max_length=10, blank=True, default="")
    role_template = models.CharField(max_length=50, blank=True, default="Teacher")
    employment_type = models.CharField(max_length=30, blank=True, default="Full-time")
    reports_to = models.CharField(max_length=50, blank=True, default="None")
    grade_level = models.CharField(max_length=50, blank=True, default="")
    sort_order = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "hr_designations"
        ordering = ["department_id", "sort_order", "name"]
        constraints = [
            models.UniqueConstraint(fields=["school", "department", "name"], name="uq_hr_desig_scope_name"),
        ]

    def __str__(self):
        return self.name


class Staff(models.Model):
    STATUS_ACTIVE = "active"
    STATUS_INACTIVE = "inactive"
    STATUS_TERMINATED = "terminated"
    STATUS_CHOICES = [
        (STATUS_ACTIVE, "Active"),
        (STATUS_INACTIVE, "Inactive"),
        (STATUS_TERMINATED, "Terminated"),
    ]
    GENDER_MALE = "male"
    GENDER_FEMALE = "female"
    GENDER_OTHER = "other"
    GENDER_PREFER_NOT_TO_SAY = "prefer not to say"
    GENDER_CHOICES = [
        (GENDER_MALE, "Male"),
        (GENDER_FEMALE, "Female"),
        (GENDER_OTHER, "Other"),
        (GENDER_PREFER_NOT_TO_SAY, "Prefer not to say"),
    ]
    MARITAL_SINGLE = "single"
    MARITAL_MARRIED = "married"
    MARITAL_DIVORCED = "divorced"
    MARITAL_WIDOWED = "widowed"
    MARITAL_CHOICES = [
        (MARITAL_SINGLE, "Single"),
        (MARITAL_MARRIED, "Married"),
        (MARITAL_DIVORCED, "Divorced"),
        (MARITAL_WIDOWED, "Widowed"),
    ]
    CONTRACT_PERMANENT = "permanent"
    CONTRACT_CONTRACT = "contract"
    CONTRACT_CHOICES = [
        (CONTRACT_PERMANENT, "Permanent"),
        (CONTRACT_CONTRACT, "Contract"),
    ]

    school = models.ForeignKey("tenancy.School", on_delete=models.CASCADE, related_name="staff_members")
    user = models.OneToOneField(
        "users.User",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="staff_profile",
    )
    role = models.ForeignKey("access_control.Role", on_delete=models.SET_NULL, null=True, blank=True, related_name="staff_members")
    staff_no = models.CharField(max_length=40)
    first_name = models.CharField(max_length=50)
    last_name = models.CharField(max_length=50, blank=True)
    fathers_name = models.CharField(max_length=120, blank=True)
    mothers_name = models.CharField(max_length=120, blank=True)
    date_of_birth = models.DateField(null=True, blank=True)
    email = models.EmailField(blank=True)
    phone = models.CharField(max_length=32, blank=True)
    emergency_mobile = models.CharField(max_length=32, blank=True)
    gender = models.CharField(max_length=20, choices=GENDER_CHOICES, blank=True)
    marital_status = models.CharField(max_length=12, choices=MARITAL_CHOICES, blank=True)
    driving_license = models.CharField(max_length=80, blank=True)
    staff_photo = models.ImageField(upload_to="staff/photos/", blank=True)
    current_address = models.TextField(blank=True)
    permanent_address = models.TextField(blank=True)
    qualification = models.CharField(max_length=255, blank=True)
    experience = models.CharField(max_length=255, blank=True)
    epf_no = models.CharField(max_length=80, blank=True)
    bank_account_name = models.CharField(max_length=50, blank=True)
    bank_account_no = models.CharField(max_length=120, blank=True)
    bank_name = models.CharField(max_length=120, blank=True)
    bank_branch = models.CharField(max_length=120, blank=True)
    bank_mobile_no = models.CharField(max_length=32, blank=True)
    facebook_url = models.URLField(max_length=400, blank=True)
    twitter_url = models.URLField(max_length=400, blank=True)
    linkedin_url = models.URLField(max_length=400, blank=True)
    instagram_url = models.URLField(max_length=400, blank=True)
    casual_leave = models.PositiveSmallIntegerField(default=0)
    medical_leave = models.PositiveSmallIntegerField(default=0)
    maternity_leave = models.PositiveSmallIntegerField(default=0)
    show_public = models.BooleanField(default=False)
    # Personal details
    blood_group = models.CharField(max_length=5, blank=True, null=True)
    nationality = models.CharField(max_length=100, blank=True, null=True)
    mother_tongue = models.CharField(max_length=100, blank=True, null=True)
    religion = models.CharField(max_length=100, blank=True, null=True)
    preferred_communication = models.CharField(
        max_length=20, 
        blank=True, 
        null=True,
        choices=[
            ("mobile", "Mobile"),
            ("whatsapp", "WhatsApp"),
            ("personal_email", "Personal Email"),
            ("official_email", "Official Email"),
        ]
    )
    num_children = models.PositiveSmallIntegerField(default=0, blank=True, null=True)
    custom_field = models.JSONField(
        default=dict,
        blank=True,
        help_text=(
            "JSON field for extensible data. Current supported fields: "
            "{'ifsc_code': 'string', 'bank_city': 'string', 'bank_state': 'string', "
            "'allowance': 'decimal', 'deduction': 'decimal', "
            "'hra': 'decimal', 'da': 'decimal', 'travel_allowance': 'decimal', "
            "'medical_allowance': 'decimal', 'special_allowance': 'decimal', "
            "'custom_earnings': [{'label': 'string', 'amount': 'decimal'}], "
            "'custom_deductions': [{'label': 'string', 'amount': 'decimal'}]}"
        )
    )
    department = models.ForeignKey(Department, on_delete=models.SET_NULL, null=True, blank=True, related_name="staff_members")
    designation = models.ForeignKey(Designation, on_delete=models.SET_NULL, null=True, blank=True, related_name="staff_members")
    reporting_manager = models.ForeignKey(
        "self", on_delete=models.SET_NULL, null=True, blank=True, related_name="direct_reports",
        help_text="Who this staff member reports to. Used as the leave-approval L1 (and their manager as L2) "
                   "in preference to the designation/role-based Approval Chain policy.",
    )
    contract_type = models.CharField(max_length=20, choices=CONTRACT_CHOICES, blank=True)
    location = models.CharField(max_length=255, blank=True)
    resume = models.CharField(max_length=300, blank=True)
    joining_letter = models.CharField(max_length=300, blank=True)
    tenth_certificate = models.CharField(max_length=300, blank=True)
    eleventh_certificate = models.CharField(max_length=300, blank=True)
    aadhar_card = models.CharField(max_length=300, blank=True)
    driving_license_doc = models.CharField(max_length=300, blank=True)
    other_document = models.JSONField(default=list, blank=True)
    join_date = models.DateField()
    basic_salary = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default=STATUS_ACTIVE)
    # Added from a spreadsheet, so the photo and signature still have to be uploaded.
    imported_at = models.DateTimeField(null=True, blank=True, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "hr_staff"
        ordering = ["first_name", "last_name"]
        constraints = [
            models.UniqueConstraint(fields=["school", "staff_no"], name="uq_hr_staff_school_staff_no"),
        ]

    def __str__(self):
        return f"{self.first_name} {self.last_name}".strip()


class StaffDocument(models.Model):
    DOCUMENT_RESUME = "resume"
    DOCUMENT_JOINING_LETTER = "joining_letter"
    DOCUMENT_TENTH_CERTIFICATE = "tenth_certificate"
    DOCUMENT_ELEVENTH_CERTIFICATE = "eleventh_certificate"
    DOCUMENT_AADHAR_CARD = "aadhar_card"
    DOCUMENT_DRIVING_LICENSE = "driving_license"
    DOCUMENT_OTHER = "other"
    # Added to cover every document type collected by the staff onboarding
    # wizard (StaffOnboardDocument.doc_key) so its uploads can be copied here
    # verbatim when onboarding completes — see StaffOnboardDocument docstring.
    DOCUMENT_SIGNATURE = "signature"
    DOCUMENT_PAN = "pan"
    DOCUMENT_PASSPORT_PHOTO = "passport_photo"
    DOCUMENT_BANK_PROOF = "bank_proof"
    DOCUMENT_ADDRESS_PROOF = "address_proof"
    DOCUMENT_DEGREE = "degree"
    DOCUMENT_BED = "bed"
    DOCUMENT_EXPERIENCE = "experience"
    DOCUMENT_NOC = "noc"
    DOCUMENT_MEDICAL_CERT = "medical_cert"
    DOCUMENT_POLICE_VERIFICATION = "police_verification"
    DOCUMENT_SIGNED_ONBOARDING_FORM = "signed_onboarding_form"
    DOCUMENT_CERTIFICATION = "certification"
    DOCUMENT_TYPE_CHOICES = [
        (DOCUMENT_RESUME, "Resume"),
        (DOCUMENT_JOINING_LETTER, "Joining Letter"),
        (DOCUMENT_TENTH_CERTIFICATE, "Tenth Certificate"),
        (DOCUMENT_ELEVENTH_CERTIFICATE, "Eleventh Certificate"),
        (DOCUMENT_AADHAR_CARD, "Aadhar Card"),
        (DOCUMENT_DRIVING_LICENSE, "Driving License"),
        (DOCUMENT_SIGNATURE, "Signature (scanned image)"),
        (DOCUMENT_PAN, "PAN Card"),
        (DOCUMENT_PASSPORT_PHOTO, "Passport-size photograph"),
        (DOCUMENT_BANK_PROOF, "Bank cancelled cheque or passbook copy"),
        (DOCUMENT_ADDRESS_PROOF, "Address proof"),
        (DOCUMENT_DEGREE, "Degree / graduation certificate"),
        (DOCUMENT_BED, "B.Ed / D.El.Ed certificate"),
        (DOCUMENT_EXPERIENCE, "Experience letter (previous employer)"),
        (DOCUMENT_NOC, "No-objection certificate (previous employer)"),
        (DOCUMENT_MEDICAL_CERT, "Medical fitness certificate"),
        (DOCUMENT_POLICE_VERIFICATION, "Police verification certificate"),
        (DOCUMENT_SIGNED_ONBOARDING_FORM, "Signed Onboarding Acknowledgment"),
        (DOCUMENT_CERTIFICATION, "Certification"),
        (DOCUMENT_OTHER, "Other"),
    ]

    school = models.ForeignKey("tenancy.School", on_delete=models.CASCADE, related_name="staff_documents")
    staff = models.ForeignKey(Staff, on_delete=models.CASCADE, related_name="documents")
    document_type = models.CharField(max_length=32, choices=DOCUMENT_TYPE_CHOICES)
    file_path = models.CharField(max_length=500)
    file_name = models.CharField(max_length=255)
    file_size = models.PositiveBigIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "hr_staff_documents"
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["school", "staff", "document_type", "file_name"],
                name="uq_hr_staff_document_scope",
            ),
        ]

    def __str__(self):
        return f"{self.staff_id} - {self.get_document_type_display()}"


class StaffDocumentRequest(models.Model):
    """A paper a staff member hands in: a new copy of one on file (`replaces`), or a new certificate (`title`)."""

    STATUS_CHOICES = [("pending", "Waiting for HR"), ("approved", "Approved"), ("rejected", "Rejected")]

    school = models.ForeignKey("tenancy.School", on_delete=models.CASCADE, related_name="staff_document_requests")
    staff = models.ForeignKey(Staff, on_delete=models.CASCADE, related_name="document_requests")
    replaces = models.ForeignKey(StaffDocument, on_delete=models.SET_NULL, null=True, blank=True, related_name="replacement_requests")
    document_type = models.CharField(max_length=32, choices=StaffDocument.DOCUMENT_TYPE_CHOICES)
    title = models.CharField(max_length=120, blank=True)
    file = models.FileField(upload_to="staff_doc_requests/%Y/%m/")
    file_name = models.CharField(max_length=255)
    reason = models.CharField(max_length=300, blank=True)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default="pending")
    decided_by = models.ForeignKey("users.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    decision_note = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "hr_staff_document_requests"
        ordering = ["-created_at", "-id"]


class LeaveType(models.Model):
    CARRY_FORWARD_LIMITED = "limited"
    CARRY_FORWARD_UNLIMITED = "unlimited"
    CARRY_FORWARD_TYPE_CHOICES = [
        (CARRY_FORWARD_LIMITED, "Limited"),
        (CARRY_FORWARD_UNLIMITED, "Unlimited"),
    ]

    CARRY_FORWARD_AUTOMATIC = "automatic"
    CARRY_FORWARD_MANUAL = "manual"
    CARRY_FORWARD_MODE_CHOICES = [
        (CARRY_FORWARD_AUTOMATIC, "Automatic"),
        (CARRY_FORWARD_MANUAL, "Manual"),
    ]

    GENDER_ALL = "all"
    GENDER_MALE = "male"
    GENDER_FEMALE = "female"
    APPLICABLE_GENDER_CHOICES = [
        (GENDER_ALL, "All"),
        (GENDER_MALE, "Male"),
        (GENDER_FEMALE, "Female"),
    ]

    school = models.ForeignKey("tenancy.School", on_delete=models.CASCADE, related_name="leave_types")
    name = models.CharField(max_length=80)
    max_days_per_year = models.PositiveSmallIntegerField(default=0)
    is_paid = models.BooleanField(default=True)
    # Auto-seeded per school (see apps.settings.leave_seed) — cannot be
    # deleted, only its policy fields edited, matching Royal HRMS's
    # "built-in leave types cannot be deleted" rule.
    is_builtin = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    # Flags a statutory leave type (e.g. Maternity Benefit Act) so the UI can
    # show a "Govt" badge and the Configure Policy > Leave Types reference
    # panel can warn against dropping below the mandated minimum.
    is_govt_mandated = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    # --- Settings > Leave Policy fields (school-wide policy on top of the
    # allocation above; edited only via apps.settings, not the HR leave-type
    # CRUD screen, which still owns name/max_days_per_year/is_paid/is_active) ---
    can_carry_forward = models.BooleanField(default=False)
    max_carry_forward_days = models.PositiveSmallIntegerField(default=0)
    carry_forward_type = models.CharField(
        max_length=16, choices=CARRY_FORWARD_TYPE_CHOICES, default=CARRY_FORWARD_LIMITED
    )
    carry_forward_expiry_days = models.PositiveSmallIntegerField(
        default=0, help_text="0 = carried-forward days never expire"
    )
    carry_forward_mode = models.CharField(
        max_length=16, choices=CARRY_FORWARD_MODE_CHOICES, default=CARRY_FORWARD_AUTOMATIC
    )
    policy_note = models.TextField(blank=True, help_text="Free-text note shown to staff alongside this policy")
    applicable_departments = models.JSONField(
        default=list, blank=True, help_text="Department names/IDs this leave type applies to; empty = all"
    )
    applicable_designations = models.JSONField(
        default=list, blank=True, help_text="Designation names/IDs this leave type applies to; empty = all"
    )
    applicable_employment_types = models.JSONField(
        default=list, blank=True,
        help_text="Staff.contract_type values this leave type applies to (e.g. permanent, contract); empty = all",
    )
    applicable_gender = models.CharField(max_length=16, choices=APPLICABLE_GENDER_CHOICES, default=GENDER_ALL)
    minimum_service_period = models.PositiveSmallIntegerField(
        default=0, help_text="Minimum months of service required before staff can use this leave type"
    )
    attachment_required = models.BooleanField(default=False)
    medical_certificate_required = models.BooleanField(default=False)
    medical_certificate_after_days = models.PositiveSmallIntegerField(
        default=0, help_text="Medical certificate required if leave exceeds this many consecutive days; 0 = always required when medical_certificate_required is set"
    )
    minimum_notice_period = models.PositiveSmallIntegerField(
        default=0, help_text="Minimum days' notice required before this leave can be applied for"
    )
    max_encashment_days = models.PositiveSmallIntegerField(
        default=0, help_text="Max unused days that can be encashed (paid out) per year; 0 = not encashable"
    )
    minimum_leave_duration = models.PositiveSmallIntegerField(default=0, help_text="Minimum days per request; 0 = no minimum")
    maximum_leave_duration = models.PositiveSmallIntegerField(default=0, help_text="Maximum days per request; 0 = no maximum")
    maximum_consecutive_days = models.PositiveSmallIntegerField(default=0, help_text="Maximum consecutive days allowed; 0 = no limit")
    allow_half_day = models.BooleanField(default=True)
    allow_backdated_leave = models.BooleanField(default=False)
    maximum_backdated_days = models.PositiveSmallIntegerField(default=0)
    allow_future_leave = models.BooleanField(default=True)
    maximum_future_days = models.PositiveSmallIntegerField(default=0, help_text="0 = no limit on how far in advance leave can be applied")
    sandwich_leave_enabled = models.BooleanField(
        default=False, help_text="Count intervening holidays/week-offs as leave when leave is taken on both sides of them"
    )
    count_holidays_as_leave = models.BooleanField(default=False)
    count_weekoffs_as_leave = models.BooleanField(default=False)
    allow_negative_balance = models.BooleanField(default=False)
    convert_to_lop = models.BooleanField(
        default=True, help_text="Convert to Loss of Pay when balance is exhausted (if allow_negative_balance is off)"
    )
    allow_leave_cancellation = models.BooleanField(default=True)
    cancellation_allowed_until = models.PositiveSmallIntegerField(
        default=0, help_text="Days after leave start within which cancellation is allowed; 0 = anytime"
    )
    allow_probation_leave = models.BooleanField(default=False, help_text="Allow staff on probation to use this leave type")
    allow_notice_period_leave = models.BooleanField(default=True, help_text="Allow staff serving notice period to use this leave type")
    allow_leave_extension = models.BooleanField(default=True)
    allow_leave_combination = models.BooleanField(
        default=True, help_text="Allow combining with other leave types in one continuous stretch"
    )

    # Single source of truth for which fields are "Settings > Leave Policy"
    # fields, referenced by both LeaveTypeSerializer (apps.hr, read-only) and
    # LeavePolicySerializer (apps.settings, writable) so the two never drift
    # out of sync as fields are added.
    POLICY_FIELDS = [
        "can_carry_forward", "max_carry_forward_days", "carry_forward_type", "carry_forward_expiry_days",
        "carry_forward_mode", "policy_note",
        "applicable_departments", "applicable_designations", "applicable_employment_types", "applicable_gender",
        "minimum_service_period", "attachment_required", "medical_certificate_required",
        "medical_certificate_after_days", "minimum_notice_period", "max_encashment_days",
        "minimum_leave_duration", "maximum_leave_duration", "maximum_consecutive_days",
        "allow_half_day", "allow_backdated_leave", "maximum_backdated_days",
        "allow_future_leave", "maximum_future_days",
        "sandwich_leave_enabled", "count_holidays_as_leave", "count_weekoffs_as_leave",
        "allow_negative_balance", "convert_to_lop",
        "allow_leave_cancellation", "cancellation_allowed_until",
        "allow_probation_leave", "allow_notice_period_leave", "allow_leave_extension", "allow_leave_combination",
    ]

    class Meta:
        db_table = "hr_leave_types"
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["school", "name"], name="uq_hr_leave_type_school_name"),
        ]

    def __str__(self):
        return self.name


class LeaveDefine(models.Model):
    school = models.ForeignKey("tenancy.School", on_delete=models.CASCADE, related_name="leave_defines")
    role = models.ForeignKey(
        "access_control.Role",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="leave_defines",
    )
    staff = models.ForeignKey(Staff, on_delete=models.SET_NULL, null=True, blank=True, related_name="leave_defines")
    student = models.ForeignKey(
        "students.Student",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="leave_defines",
    )
    school_class = models.ForeignKey(
        "core.Class",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="leave_defines",
    )
    section = models.ForeignKey(
        "core.Section",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="leave_defines",
    )
    leave_type = models.ForeignKey(LeaveType, on_delete=models.CASCADE, related_name="leave_defines")
    # Scopes a role's entitlement to one academic year, matching the
    # school-wide AcademicYear model (apps.core) — the Configure Policy >
    # Entitlements matrix reads/writes rows for whichever year is selected.
    # Null = legacy row predating this field, treated as "All Staff" applies
    # to the current year via fallback in the entitlement-matrix endpoint.
    academic_year = models.ForeignKey(
        "core.AcademicYear", on_delete=models.CASCADE, null=True, blank=True, related_name="leave_defines",
    )
    days = models.PositiveSmallIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "hr_leave_defines"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["school", "role"], name="idx_hr_ld_sch_role"),
            models.Index(fields=["school", "staff"], name="idx_hr_ld_sch_staff"),
            models.Index(fields=["school", "student"], name="idx_hr_ld_sch_student"),
            models.Index(fields=["school", "school_class"], name="idx_hr_ld_sch_class"),
            models.Index(fields=["school", "section"], name="idx_hr_ld_sch_section"),
            models.Index(fields=["school", "academic_year", "leave_type"], name="idx_hr_ld_sch_ay_lt"),
        ]
        constraints = [
            # Postgres unique indexes never collapse NULLs, so the "All
            # Staff" row (role IS NULL) needs its own partial constraint
            # alongside the per-role one below.
            models.UniqueConstraint(
                fields=["school", "academic_year", "leave_type", "role"],
                condition=models.Q(
                    student__isnull=True, staff__isnull=True, school_class__isnull=True, section__isnull=True,
                    role__isnull=False,
                ),
                name="uq_hr_ld_role_entitlement_scope",
            ),
            models.UniqueConstraint(
                fields=["school", "academic_year", "leave_type"],
                condition=models.Q(
                    student__isnull=True, staff__isnull=True, school_class__isnull=True, section__isnull=True,
                    role__isnull=True,
                ),
                name="uq_hr_ld_all_staff_entitlement_scope",
            ),
        ]


class StaffAttendance(models.Model):
    STATUS_PRESENT = "P"
    STATUS_ABSENT = "A"
    STATUS_LEAVE = "L"
    STATUS_HALF_DAY = "F"
    STATUS_HOLIDAY = "H"
    STATUS_CHOICES = [
        (STATUS_PRESENT, "Present"),
        (STATUS_ABSENT, "Absent"),
        (STATUS_LEAVE, "Leave"),
        (STATUS_HALF_DAY, "Half Day"),
        (STATUS_HOLIDAY, "Holiday"),
    ]

    school = models.ForeignKey("tenancy.School", on_delete=models.CASCADE, related_name="staff_attendance")
    staff = models.ForeignKey(Staff, on_delete=models.CASCADE, related_name="attendance_records")
    attendance_date = models.DateField()
    attendance_type = models.CharField(max_length=1, choices=STATUS_CHOICES, default=STATUS_PRESENT)
    note = models.TextField(blank=True)
    arrival_time = models.TimeField(null=True, blank=True)
    sign_in_time = models.TimeField(null=True, blank=True)
    sign_out_time = models.TimeField(null=True, blank=True)
    lunch = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "hr_staff_attendance"
        ordering = ["-attendance_date", "staff_id"]
        constraints = [
            models.UniqueConstraint(fields=["school", "staff", "attendance_date"], name="uq_hr_staff_attendance"),
        ]
        indexes = [models.Index(fields=["school", "attendance_date"], name="idx_hr_att_school_date")]


class LeaveRequest(models.Model):
    STATUS_PENDING = "pending"
    STATUS_APPROVED = "approved"
    STATUS_REJECTED = "rejected"
    STATUS_CHOICES = [
        (STATUS_PENDING, "Pending"),
        (STATUS_APPROVED, "Approved"),
        (STATUS_REJECTED, "Rejected"),
    ]

    HALF_DAY_AM = "AM"
    HALF_DAY_PM = "PM"
    HALF_DAY_CHOICES = [
        (HALF_DAY_AM, "Morning"),
        (HALF_DAY_PM, "Afternoon"),
    ]

    ABSENCE_EMERGENCY = "emergency"
    ABSENCE_UNPLANNED = "unplanned"
    ABSENCE_RETROACTIVE = "retroactive"
    ABSENCE_TYPE_CHOICES = [
        (ABSENCE_EMERGENCY, "Emergency"),
        (ABSENCE_UNPLANNED, "Unplanned"),
        (ABSENCE_RETROACTIVE, "Retroactive"),
    ]

    school = models.ForeignKey("tenancy.School", on_delete=models.CASCADE, related_name="leave_requests")
    staff = models.ForeignKey(Staff, on_delete=models.CASCADE, related_name="leave_requests")
    leave_type = models.ForeignKey(LeaveType, on_delete=models.CASCADE, related_name="leave_requests")
    from_date = models.DateField()
    to_date = models.DateField()
    half_day_type = models.CharField(max_length=2, choices=HALF_DAY_CHOICES, blank=True)
    # Only meaningful for is_on_behalf requests — why HR is filing this
    # rather than the staff member themselves.
    absence_type = models.CharField(max_length=12, choices=ABSENCE_TYPE_CHOICES, blank=True)
    reason = models.TextField(blank=True)
    attachment = models.CharField(max_length=300, blank=True)
    approval_note = models.TextField(blank=True)
    # Free-text name of the arranged substitute/covering staff member — not
    # a Staff FK since a substitute is often an external/temporary arrangement
    # noted for coordination, not a formal system assignment.
    substitute_staff_name = models.CharField(max_length=150, blank=True)
    # Set when the substitute is a colleague picked from the list, so they can
    # be told once the leave is approved. The name above is kept in step.
    substitute_staff = models.ForeignKey(
        Staff, on_delete=models.SET_NULL, null=True, blank=True, related_name="substitute_leave_requests",
    )
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=STATUS_PENDING)
    approved_by = models.ForeignKey(
        "users.User",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="approved_leave_requests",
    )
    approved_at = models.DateTimeField(null=True, blank=True)
    # True when this request was finalized via "Admin Approved" (a full
    # bypass of the L1/L2 chain) rather than by the last real approval step
    # completing normally — see LeaveRequestViewSet.admin_approve().
    approved_via_admin_override = models.BooleanField(default=False)
    # Set when HR/admin files this request for another staff member, rather
    # than the staff member submitting it themselves — surfaced as a "By
    # Admin" flag; the request still goes through the normal approval flow.
    is_on_behalf = models.BooleanField(default=False)
    applied_by = models.ForeignKey(
        "users.User",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="leave_requests_applied_on_behalf",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "hr_leave_requests"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["school", "status"], name="idx_hr_leave_sch_st"),
        ]


class ApprovalChainPolicy(models.Model):
    """Who approves leave for a (designation, department) combination — see
    approval_chain.get_policy_for_staff() for the 4-tier match precedence,
    down to the (null, null) "All Staff" default. L1 always applies; L2 only
    kicks in once the requested leave's duration reaches l2_trigger_days.

    This is only the *fallback* chain: approval_chain.resolve_l1_approver()/
    resolve_l2_approver() prefer the applicant's Staff.reporting_manager (an
    actual org-chart link) when one is set, and only fall back to this
    policy's l1_approver_role/l2_approver_role — resolved to a person via
    approval_chain.resolve_role_to_user(), which matches the role's name
    against a staff Designation (department-scoped first, then school-wide),
    with a couple of legacy shortcuts (a role literally named "HOD" uses
    Department.head; "HR Admin"/"School Admin" falls back to the
    school-admin account) — when no Reporting Manager is configured."""

    school = models.ForeignKey("tenancy.School", on_delete=models.CASCADE, related_name="approval_chain_policies")
    designation = models.ForeignKey(
        Designation, on_delete=models.CASCADE, null=True, blank=True,
        related_name="approval_chain_policies",
        help_text="Null = applies regardless of designation.",
    )
    department = models.ForeignKey(
        Department, on_delete=models.CASCADE, null=True, blank=True,
        related_name="approval_chain_policies",
        help_text="Null = applies regardless of department. A (designation, department) match beats "
                   "(designation, any department), which beats (any designation, department), which "
                   "beats the (null, null) 'All Staff' default.",
    )
    for_teachers = models.BooleanField(
        default=False,
        help_text="The school's one rule for all teaching staff (Settings > Leave Policy). A rule for the person's "
                   "own designation still beats it. Its chosen roles come before the Reporting Manager.",
    )
    l1_approver_role = models.ForeignKey(
        "access_control.Role", on_delete=models.SET_NULL, null=True, blank=True, related_name="+",
        help_text="Role whose holder (matched by Designation name) approves at L1. Only used when the "
                   "applicant has no Reporting Manager set — see Staff.reporting_manager.",
    )
    l2_approver_role = models.ForeignKey(
        "access_control.Role", on_delete=models.SET_NULL, null=True, blank=True, related_name="+",
        help_text="Role whose holder approves at L2, once l2_trigger_days is met. Blank = no L2 step.",
    )
    l2_trigger_days = models.PositiveSmallIntegerField(
        default=0, help_text="Leave duration (days) at/above which L2 approval is also required. 0 = never.",
    )
    response_window_days = models.PositiveSmallIntegerField(
        default=2, help_text="Days an approver has to act before the request is flagged 'stuck in chain'.",
    )
    is_active = models.BooleanField(default=True, help_text="Inactive rules are skipped during matching.")
    # One person's own approvers, picked on their profile by name instead of by role. Beats every rule
    # while valid_until has not passed, for example when the usual approver is away.
    staff = models.OneToOneField(Staff, on_delete=models.CASCADE, null=True, blank=True, related_name="own_approvers")
    l1_approver = models.ForeignKey("users.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    l2_approver = models.ForeignKey("users.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    valid_until = models.DateField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "hr_approval_chain_policies"
        ordering = ["designation_id"]
        constraints = [
            models.UniqueConstraint(fields=["school", "designation", "department"], name="uq_hr_chain_policy_scope"),
            models.UniqueConstraint(
                fields=["school"], condition=models.Q(for_teachers=True), name="uq_hr_chain_policy_teachers",
            ),
        ]


class LeaveApprovalStep(models.Model):
    STATUS_PENDING = "pending"
    STATUS_APPROVED = "approved"
    STATUS_REJECTED = "rejected"
    STATUS_BYPASSED = "bypassed"
    STATUS_CHOICES = [
        (STATUS_PENDING, "Pending"),
        (STATUS_APPROVED, "Approved"),
        (STATUS_REJECTED, "Rejected"),
        (STATUS_BYPASSED, "Bypassed by Admin"),
    ]

    leave_request = models.ForeignKey(LeaveRequest, on_delete=models.CASCADE, related_name="approval_steps")
    sequence = models.PositiveSmallIntegerField()
    # Snapshot of the approver Role's name at the moment this step was
    # created — kept even if the policy or the Role itself changes later,
    # so history stays accurate. Sized to match access_control.Role.name.
    role_label = models.CharField(max_length=30, blank=True)
    # Who this step was originally resolved to when created — NEVER
    # rewritten afterward, even when an admin acts on the step instead (see
    # `acted_by`). This is the "Originally Assigned Approver" for audit.
    approver = models.ForeignKey(
        "users.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="leave_approval_steps",
    )
    # Who actually performed the approve/reject/bypass action — the "Actual
    # Admin Who Performed Override" when different from `approver` (or just
    # the approver themself acting normally). Set on every action so the
    # audit trail never has to guess who did what.
    acted_by = models.ForeignKey(
        "users.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="leave_approval_actions",
    )
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=STATUS_PENDING)
    response_window_days = models.PositiveSmallIntegerField(default=2)
    became_active_at = models.DateTimeField()
    acted_at = models.DateTimeField(null=True, blank=True)
    note = models.TextField(blank=True)

    class Meta:
        db_table = "hr_leave_approval_steps"
        ordering = ["leave_request_id", "sequence"]
        constraints = [
            models.UniqueConstraint(fields=["leave_request", "sequence"], name="uq_hr_leave_step_seq"),
        ]


class PayrollRecord(models.Model):
    STATUS_DRAFT = "draft"
    STATUS_PROCESSED = "processed"
    STATUS_PAID = "paid"
    STATUS_CHOICES = [
        (STATUS_DRAFT, "Draft"),
        (STATUS_PROCESSED, "Processed"),
        (STATUS_PAID, "Paid"),
    ]

    school = models.ForeignKey("tenancy.School", on_delete=models.CASCADE, related_name="payroll_records")
    staff = models.ForeignKey(Staff, on_delete=models.CASCADE, related_name="payroll_records")
    payroll_month = models.PositiveSmallIntegerField(validators=[MinValueValidator(1), MaxValueValidator(12)])
    payroll_year = models.PositiveSmallIntegerField(validators=[MinValueValidator(2000), MaxValueValidator(2100)])
    basic_salary = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    allowance = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    allowance_items = models.JSONField(default=list, blank=True)
    deduction = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    deduction_items = models.JSONField(default=list, blank=True)
    net_salary = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default=STATUS_DRAFT)
    paid_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(
        "users.User",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="payroll_records_created",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "hr_payroll_records"
        ordering = ["-payroll_year", "-payroll_month", "staff_id"]
        constraints = [
            models.UniqueConstraint(
                fields=["school", "staff", "payroll_month", "payroll_year"],
                name="uq_hr_payroll_scope",
            ),
        ]

    def save(self, *args, **kwargs):
        self.net_salary = (self.basic_salary + self.allowance) - self.deduction
        super().save(*args, **kwargs)


class StaffOnboardDraft(models.Model):
    """Partial staff onboarding form data saved as a draft.

    Scoped to the HR officer who created it.  Each user may hold up to
    MAX_DRAFTS_PER_USER drafts at a time.  Draft names are auto-derived from
    the partial first/last name in form_data.
    """

    MAX_DRAFTS_PER_USER = 10

    created_by = models.ForeignKey(
        "users.User",
        on_delete=models.CASCADE,
        related_name="onboard_drafts",
    )
    school = models.ForeignKey(
        "tenancy.School",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="onboard_drafts",
    )
    draft_name = models.CharField(max_length=120, default="Unnamed draft")
    form_data = models.JSONField(default=dict)
    current_step = models.PositiveSmallIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "hr_staff_onboard_drafts"
        ordering = ["-updated_at"]

    def __str__(self):
        return f"{self.draft_name} (step {self.current_step})"


class StaffOnboardDocument(models.Model):
    """Temporary documents uploaded during the staff onboarding wizard.

    Each record is scoped to the uploading user + doc_key + `related_staff` so
    there is at most one file per document type per (HR officer, staff being
    onboarded/edited). `related_staff` is null while onboarding a brand-new
    hire (the Staff row doesn't exist yet at upload time) and set to the
    target Staff id while editing an existing one. Without this, uploads were
    scoped only to the uploading user — starting a second onboarding/edit
    before finishing the first could silently overwrite or misattach a
    document (e.g. a signature meant for staff A ending up on staff B's
    record). When the wizard completes the matching documents are copied to
    StaffDocument and these rows are deleted.
    """

    MANDATORY_KEYS = frozenset(["aadhaar"])

    # doc_key -> StaffDocument.document_type, for the few keys that predate this
    # model and already had a differently-named legacy choice. Any doc_key not
    # listed here is used as-is (it's now a matching StaffDocument choice).
    TO_STAFF_DOCUMENT_TYPE = {
        "aadhaar": "aadhar_card",
        "marksheet_10": "tenth_certificate",
        "marksheet_12": "eleventh_certificate",
    }

    uploaded_by = models.ForeignKey(
        "users.User",
        on_delete=models.CASCADE,
        related_name="onboard_documents",
    )
    related_staff = models.ForeignKey(
        "Staff",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="onboard_documents_pending",
        help_text="Set while editing an existing staff member; null while onboarding a brand-new hire.",
    )
    school = models.ForeignKey(
        "tenancy.School",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="onboard_documents",
    )
    doc_key = models.CharField(max_length=64)
    doc_label = models.CharField(max_length=255)
    file = models.FileField(upload_to="staff_onboard_docs/%Y/%m/")
    file_name = models.CharField(max_length=255)
    file_size = models.PositiveBigIntegerField(default=0)
    content_type = models.CharField(max_length=100, default="application/octet-stream")
    status = models.CharField(
        max_length=20,
        default="uploaded",
        choices=[("uploaded", "Uploaded"), ("verified", "Verified"), ("rejected", "Rejected")],
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "hr_staff_onboard_documents"
        ordering = ["-created_at"]
        # Enforce one file per (user, doc_key, related_staff) – re-upload replaces
        # the old record. Note: Postgres treats NULLs as distinct in a unique
        # index, so this doesn't stop the same user from having two NULL-scoped
        # (brand-new-hire) rows for the same doc_key if they start onboarding two
        # new hires without finishing either — the application-layer delete-then-
        # create in the upload view is what actually enforces "one at a time" for
        # that case; this constraint is the backstop for the common case.
        constraints = [
            models.UniqueConstraint(
                fields=["uploaded_by", "doc_key", "related_staff"],
                name="uq_hr_onboard_doc_user_key_staff",
            )
        ]

    def __str__(self):
        return f"{self.uploaded_by_id} – {self.doc_key}"


class PayrollSettings(models.Model):
    school = models.OneToOneField("tenancy.School", on_delete=models.CASCADE, related_name="payroll_settings")
    school_name = models.CharField(max_length=200, blank=True)
    school_url = models.URLField(max_length=400, blank=True)
    logo_url = models.URLField(max_length=400, blank=True)
    signature_url = models.URLField(max_length=400, blank=True)
    default_allowance_items = models.JSONField(default=list, blank=True)
    default_deduction_items = models.JSONField(default=list, blank=True)
    default_allowance = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    default_deduction = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "hr_payroll_settings"

    def __str__(self):
        return f"Payroll settings ({self.school_id})"


class Offboarding(models.Model):
    EXIT_TYPE_CHOICES = [
        ("Resignation", "Resignation"),
        ("Termination", "Termination"),
        ("Retirement", "Retirement"),
        ("End of Contract", "End of Contract"),
        ("Transfer", "Transfer"),
        ("Voluntary Exit", "Voluntary Exit"),
    ]
    STATUS_INITIATED   = "initiated"
    STATUS_IN_PROGRESS = "in_progress"
    STATUS_COMPLETED   = "completed"
    STATUS_CHOICES = [
        (STATUS_INITIATED,   "Initiated"),
        (STATUS_IN_PROGRESS, "In Progress"),
        (STATUS_COMPLETED,   "Completed"),
    ]
    INTERVIEW_STATUS_CHOICES = [
        ("Pending",   "Pending"),
        ("Scheduled", "Scheduled"),
        ("Conducted", "Conducted"),
        ("Waived",    "Waived"),
    ]
    APPROVAL_STATUS_CHOICES = [
        ("Pending",  "Pending"),
        ("Approved", "Approved"),
        ("Rejected", "Rejected"),
    ]
    FF_STATUS_CHOICES = [
        ("Pending",    "Pending"),
        ("Processing", "Processing"),
        ("Cleared",    "Cleared"),
    ]
    NOTICE_PERIOD_STATUS_CHOICES = [
        ("Served",    "Served"),
        ("Bought Out", "Bought Out"),
        ("Waived",    "Waived"),
        ("Partial",   "Partial"),
    ]

    school              = models.ForeignKey("tenancy.School", on_delete=models.CASCADE, related_name="offboarding_records")
    staff               = models.ForeignKey("hr.Staff", on_delete=models.CASCADE, related_name="offboarding_records")
    exit_type           = models.CharField(max_length=30, choices=EXIT_TYPE_CHOICES)
    exit_reason         = models.TextField(blank=True)
    last_working_day    = models.DateField()
    notice_period_status = models.CharField(max_length=20, choices=NOTICE_PERIOD_STATUS_CHOICES, blank=True)
    notice_period_days  = models.PositiveIntegerField(null=True, blank=True)
    exit_interview_conducted = models.CharField(max_length=20, choices=INTERVIEW_STATUS_CHOICES, default="Pending")
    exit_interview_notes = models.TextField(blank=True)
    interview_date      = models.DateField(null=True, blank=True)
    primary_reason      = models.TextField(blank=True)
    handover_checklist  = models.JSONField(default=list, blank=True)
    financial_clearance = models.JSONField(default=dict, blank=True)
    ff_status           = models.CharField(max_length=20, choices=FF_STATUS_CHOICES, default="Pending")
    salary_dues_cleared = models.BooleanField(default=False)
    advance_loan        = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    gratuity_applicable = models.BooleanField(default=False)
    pf_esi_settlement   = models.CharField(max_length=20, choices=APPROVAL_STATUS_CHOICES, default="Pending")
    docs_to_issue       = models.JSONField(default=list, blank=True)
    hod_approval        = models.CharField(max_length=20, choices=APPROVAL_STATUS_CHOICES, default="Pending")
    principal_approval  = models.CharField(max_length=20, choices=APPROVAL_STATUS_CHOICES, default="Pending")
    hr_signoff          = models.CharField(max_length=20, choices=APPROVAL_STATUS_CHOICES, default="Pending")
    finance_clearance   = models.CharField(max_length=20, choices=APPROVAL_STATUS_CHOICES, default="Pending")
    hr_notes            = models.TextField(blank=True)
    status              = models.CharField(max_length=15, choices=STATUS_CHOICES, default=STATUS_INITIATED)
    completed_at        = models.DateTimeField(null=True, blank=True)
    created_at          = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "hr_offboarding"
        ordering = ["-created_at"]

    def __str__(self):
        return f"Offboarding {self.staff_id} ({self.status})"
