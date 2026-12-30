from django.conf import settings
from django.db import models


class Request(models.Model):
    """Something a parent or a staff member asks the school for, and what became of it.

    Leave, staff papers, book requests, lesson plans and grievances have records of their own; the inbox shows
    them beside these. `kinds.py` says who may raise each kind, who decides it and what a yes changes.
    """

    PENDING, APPROVED, REJECTED, WITHDRAWN = "pending", "approved", "rejected", "withdrawn"
    STATUS_CHOICES = [(PENDING, "Waiting"), (APPROVED, "Approved"), (REJECTED, "Not approved"), (WITHDRAWN, "Taken back")]
    KIND_CHOICES = [
        ("staff_attendance", "Correct my attendance"),
        ("staff_details", "Change my details"),
        ("staff_other", "Ask the office"),
        ("student_attendance", "Correct a student's attendance"),
        ("student_details", "Change a student's details"),
        ("student_document", "Send a student's document"),
        ("certificate", "Ask for a certificate"),
        ("student_other", "Ask the school"),
    ]

    school = models.ForeignKey("tenancy.School", on_delete=models.CASCADE, related_name="requests")
    kind = models.CharField(max_length=20, choices=KIND_CHOICES)
    raised_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="requests_raised")
    student = models.ForeignKey("students.Student", on_delete=models.CASCADE, null=True, blank=True, related_name="requests")
    staff = models.ForeignKey("hr.Staff", on_delete=models.CASCADE, null=True, blank=True, related_name="requests")
    subject = models.CharField(max_length=120, blank=True, help_text="Which certificate, which paper, or what it is about.")
    for_date = models.DateField(null=True, blank=True)
    # {field: value}. `before` is what the record said when the request was made, so the person deciding sees both.
    changes = models.JSONField(default=dict, blank=True)
    before = models.JSONField(default=dict, blank=True)
    reason = models.CharField(max_length=1000, blank=True)
    file = models.FileField(upload_to="requests/%Y/%m/", blank=True)
    file_name = models.CharField(max_length=255, blank=True)
    # False while the class teacher decides; True once it is the office's.
    with_office = models.BooleanField(default=True)
    passed_on_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    passed_on_note = models.CharField(max_length=500, blank=True)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=PENDING)
    decided_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    decided_at = models.DateTimeField(null=True, blank=True)
    answer = models.CharField(max_length=500, blank=True)
    answer_seen = models.BooleanField(default=True, help_text="False from the decision until the person who asked has opened it.")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "inbox_requests"
        ordering = ["-created_at", "-id"]
        indexes = [
            models.Index(fields=["school", "status"], name="idx_inbox_school_status"),
            models.Index(fields=["raised_by", "status"], name="idx_inbox_raiser_status"),
        ]

    def __str__(self):
        return f"{self.get_kind_display()} #{self.pk}"
