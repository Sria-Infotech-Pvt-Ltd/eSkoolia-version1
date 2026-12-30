"""The kinds of request: who may raise each, who decides it, and what the school's records get when it is approved."""
import re
from dataclasses import dataclass
from datetime import timedelta

from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.files import File
from django.core.validators import validate_email
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.access_control.private_details import STAFF_PRIVATE, STUDENT_PRIVATE
from apps.core.field_rules import MOBILE_ERROR, is_mobile, normalize_mobile
from apps.students.models import StudentDocument

DAYS_BACK = 60
STUDENT_MARKS = {"P": "Present", "A": "Absent", "L": "Late", "F": "Half day"}
STAFF_MARKS = {"P": "Present", "F": "Half day"}
NOT_MARKED = "Not marked"

STAFF_DETAILS = {
    "phone": "Mobile number", "emergency_mobile": "Emergency number", "email": "E-mail address", "current_address": "Current address",
    "permanent_address": "Permanent address", "qualification": "Qualification",
}
STUDENT_ADDRESS = {"address_line": "Address", "city": "City", "district": "District", "state": "State", "pincode": "PIN code"}
GUARDIAN_DETAILS = {"guardian_phone": "Parent's mobile number", "guardian_email": "Parent's e-mail address"}
CERTIFICATES = ["Bonafide certificate", "Study and conduct certificate", "Transfer certificate", "Fee certificate", "Other"]


@dataclass(frozen=True)
class Kind:
    raised_by: tuple  # "staff", "parent", "class_teacher"
    office: str  # the permission whose holders decide it in the office
    private: str = ""  # also needed, because the request shows an address, a number or a paper
    teacher_first: bool = False  # a parent's request goes to the class teacher before the office


KINDS = {
    "staff_attendance": Kind(("staff",), "human_resource.staff_attendance.edit"),
    "staff_details": Kind(("staff",), "human_resource.staff.edit", STAFF_PRIVATE),
    "staff_other": Kind(("staff",), "admin_section.complaint.edit"),
    "student_attendance": Kind(("parent", "class_teacher"), "student_info.student_attendance.edit", teacher_first=True),
    "student_details": Kind(("parent",), "student_info.add_student.edit", STUDENT_PRIVATE),
    "student_document": Kind(("parent",), "student_info.add_student.edit", STUDENT_PRIVATE),
    "certificate": Kind(("parent",), "admin_section.certificate.edit"),
    "student_other": Kind(("parent",), "admin_section.complaint.edit", teacher_first=True),
}


# ── Before it is sent ────────────────────────────────────────────────────────

def _day(value):
    today = timezone.localdate()
    if value is None:
        raise ValidationError({"for_date": "Pick the day."})
    if value > today:
        raise ValidationError({"for_date": "This day has not come yet."})
    if value < today - timedelta(days=DAYS_BACK):
        raise ValidationError({"for_date": f"Only the last {DAYS_BACK} days can be corrected here. Please speak to the office."})
    return value


def _mark(changes, allowed):
    mark = changes.get("attendance")
    if mark not in allowed:
        raise ValidationError({"attendance": "Pick what the attendance should be."})
    return mark


def _changed(sent, now, labels):
    """Only what really differs, cleaned and checked. Unknown names are refused rather than dropped in silence."""
    if unknown := set(sent) - set(labels):
        raise ValidationError({name: "This cannot be changed here." for name in unknown})
    new = {k: str(v or "").strip() for k, v in sent.items()}
    for name, value in new.items():
        if name in ("phone", "emergency_mobile", "guardian_phone") and value:
            new[name] = normalize_mobile(value)
            if not is_mobile(new[name]):
                raise ValidationError({name: MOBILE_ERROR})
        if name in ("email", "guardian_email") and value:
            try:
                validate_email(value)
            except DjangoValidationError:
                raise ValidationError({name: "Enter a valid e-mail address."}) from None
        if name == "pincode" and value and not re.fullmatch(r"[1-9]\d{5}", value):
            raise ValidationError({name: "A PIN code has 6 digits."})
        if len(value) > (500 if name.endswith("address") else 255 if name in ("address_line", "qualification") else 100):
            raise ValidationError({name: "This is too long."})
    new = {k: v for k, v in new.items() if v != now[k]}
    if not new:
        raise ValidationError({"changes": "Nothing is different from what the school has."})
    if "guardian_phone" in new and not new["guardian_phone"]:
        raise ValidationError({"guardian_phone": "The school needs a number to reach you."})
    return new


def student_details(student):
    parent = student.guardian
    return {
        **{name: getattr(student, name) or "" for name in STUDENT_ADDRESS},
        "guardian_phone": parent.phone if parent else "", "guardian_email": parent.email if parent else "",
    }


def staff_details(staff):
    return {name: getattr(staff, name) or "" for name in STAFF_DETAILS}


def _phone_is_free(student, phone):
    from apps.students.families import with_phone

    if any(g.pk != student.guardian_id for g in with_phone(student.school_id, phone)):
        raise ValidationError({"guardian_phone": "Another parent of this school has this number. Please speak to the office."})


def prepare(kind, *, student, staff, for_date, changes, subject, reason, file):
    """Check one request and return the values to keep. Raises ValidationError in words the person can act on."""
    kept = {"subject": subject.strip()[:120], "for_date": None, "changes": {}, "before": {}}
    if kind == "staff_attendance":
        from apps.hr.models import StaffAttendance

        kept["for_date"], mark = _day(for_date), _mark(changes, STAFF_MARKS)
        now = StaffAttendance.objects.filter(staff=staff, attendance_date=for_date).first()
        if now and now.attendance_type == mark:
            raise ValidationError({"attendance": f"You are already marked {STAFF_MARKS[mark].lower()} on this day."})
        if now and now.attendance_type in ("L", "H"):
            raise ValidationError({"for_date": f"This day is marked as {now.get_attendance_type_display().lower()}. Please speak to HR about it."})
        kept["changes"], kept["before"] = {"attendance": mark}, {"attendance": now.attendance_type if now else ""}
    elif kind == "student_attendance":
        from apps.attendance.absence import school_day
        from apps.attendance.models import StudentAttendance

        kept["for_date"], mark = _day(for_date), _mark(changes, STUDENT_MARKS)
        if not school_day(student.school_id, for_date, student.current_class):
            raise ValidationError({"for_date": "School was closed on this day."})
        now = StudentAttendance.objects.filter(student=student, attendance_date=for_date).first()
        if now and now.attendance_type == mark:
            raise ValidationError({"attendance": f"{student.first_name} is already marked {STUDENT_MARKS[mark].lower()} on this day."})
        kept["changes"], kept["before"] = {"attendance": mark}, {"attendance": now.attendance_type if now else ""}
    elif kind == "staff_details":
        now = staff_details(staff)
        kept["changes"] = _changed(changes, now, STAFF_DETAILS)
        kept["before"] = {name: now[name] for name in kept["changes"]}
    elif kind == "student_details":
        now = student_details(student)
        kept["changes"] = _changed(changes, now, {**STUDENT_ADDRESS, **GUARDIAN_DETAILS})
        kept["before"] = {name: now[name] for name in kept["changes"]}
        if "guardian_phone" in kept["changes"]:
            _phone_is_free(student, kept["changes"]["guardian_phone"])
    elif kind == "student_document":
        paper = changes.get("document_type")
        if paper not in dict(StudentDocument.DOCUMENT_TYPES):
            raise ValidationError({"document_type": "Pick which document it is."})
        if not file:
            raise ValidationError({"file": "Please choose the file."})
        if paper == "other" and not kept["subject"]:
            raise ValidationError({"subject": "Please name the document."})
        kept["changes"] = {"document_type": paper}
        kept["subject"] = kept["subject"] or dict(StudentDocument.DOCUMENT_TYPES)[paper]
    elif not kept["subject"]:
        raise ValidationError({"subject": "Pick the certificate." if kind == "certificate" else "Please write what it is about."})
    if not reason and kind != "student_document":
        raise ValidationError({"reason": "Please write the reason."})
    return kept


# ── What a yes changes ───────────────────────────────────────────────────────

def apply(row, by):
    """Write an approved request into the school's records. Runs in the caller's transaction."""
    work = _WORK.get(row.kind)
    if work:
        work(row, by)


def _note(old, row):
    return " | ".join(filter(None, [old, f"Corrected on request: {row.reason}"]))[:1000]


def _staff_attendance(row, by):
    from apps.hr.models import StaffAttendance

    now = StaffAttendance.objects.select_for_update().filter(staff_id=row.staff_id, attendance_date=row.for_date).first()
    if now and now.attendance_type in ("L", "H"):
        raise ValidationError({"detail": f"This day is now marked as {now.get_attendance_type_display().lower()}. Change the leave or the holiday first."})
    StaffAttendance.objects.update_or_create(
        school_id=row.school_id, staff_id=row.staff_id, attendance_date=row.for_date,
        defaults={"attendance_type": row.changes["attendance"], "note": _note(now.note if now else "", row)})


def _student_attendance(row, by):
    from apps.attendance.models import StudentAttendance
    from apps.core.models import AcademicYear

    now = StudentAttendance.objects.select_for_update().filter(student_id=row.student_id, attendance_date=row.for_date).first()
    if now is None:
        years = AcademicYear.objects.filter(school_id=row.school_id)
        now = StudentAttendance(
            school_id=row.school_id, student_id=row.student_id, attendance_date=row.for_date, marked_by=by,
            academic_year=years.filter(start_date__lte=row.for_date, end_date__gte=row.for_date).first() or years.filter(is_current=True).first(),
            class_id=row.student.current_class_id, section_id=row.student.current_section_id)
    elif now.is_locked and not row.with_office:
        raise ValidationError({"detail": "This day is locked. Please pass the request on to the office."})
    now.attendance_type, now.notes, now.updated_by = row.changes["attendance"], _note(now.notes, row), by
    now.save()


def _staff_details(row, by):
    staff = type(row.staff).objects.select_for_update().get(pk=row.staff_id)
    for name, value in row.changes.items():
        setattr(staff, name, value)
    staff.save(update_fields=[*row.changes, "updated_at"])
    if row.changes.get("email") and staff.user_id:  # the login's own mail address follows, or messages go to the old one
        staff.user.email = row.changes["email"]
        staff.user.save(update_fields=["email"])


def _student_details(row, by):
    student = type(row.student).objects.select_for_update().get(pk=row.student_id)
    own = {k: v for k, v in row.changes.items() if k in STUDENT_ADDRESS}
    for name, value in own.items():
        setattr(student, name, value)
    if own:
        student.save(update_fields=[*own, "updated_at"])
    family = {k.removeprefix("guardian_"): v for k, v in row.changes.items() if k in GUARDIAN_DETAILS}
    if family and student.guardian_id:
        if "phone" in family:
            _phone_is_free(student, family["phone"])
        guardian = student.guardian
        for name, value in family.items():
            setattr(guardian, name, value)
        guardian.save(update_fields=list(family))
        if family.get("email") and guardian.user_id:
            guardian.user.email = family["email"]
            guardian.user.save(update_fields=["email"])


def _student_document(row, by):
    """The paper joins the student's file, checked. An older one of the same kind stays until the office removes it."""
    StudentDocument.objects.create(
        school_id=row.school_id, student_id=row.student_id, document_type=row.changes["document_type"], title=row.subject[:150],
        file=File(row.file.open("rb"), name=row.file_name), original_name=row.file_name, file_size=row.file.size, uploaded_by=row.raised_by, is_verified=True, remarks=row.reason)


_WORK = {
    "staff_attendance": _staff_attendance, "student_attendance": _student_attendance, "staff_details": _staff_details,
    "student_details": _student_details, "student_document": _student_document,
}


# ── In words ─────────────────────────────────────────────────────────────────

def changes_in_words(row):
    """[{label, before, after}] for the page."""
    labels = {**STAFF_DETAILS, **STUDENT_ADDRESS, **GUARDIAN_DETAILS, "attendance": "Attendance"}
    marks = {**STUDENT_MARKS, "": NOT_MARKED} if row.kind == "student_attendance" else {**STAFF_MARKS, "A": "Absent", "": NOT_MARKED}
    say = (lambda v: marks.get(v, v)) if "attendance" in row.changes else (lambda v: v or "—")
    return [{"label": labels[name], "before": say(row.before.get(name, "")), "after": say(value)}
            for name, value in row.changes.items() if name in labels]
