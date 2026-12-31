"""Uploaded files (/media/*), given only to someone allowed to open them.

Every file belongs to one school. A file is sent when the signed-in person is of that school and may
open it: families see their own child's, chat files go to the people in the chat, papers with
addresses and identity numbers to the roles that may see private details. A place this module does
not know is refused, so a new kind of upload has to say here who may open it.
"""
import mimetypes
import posixpath

from django.conf import settings
from django.db.models import Q
from django.http import Http404, HttpResponseForbidden, HttpResponseNotFound
from django.views.static import serve as _django_serve
from rest_framework.exceptions import APIException
from apps.access_control.private_details import STAFF_PRIVATE, STUDENT_PRIVATE
from apps.users.authentication import SchoolJWTAuthentication as JWTAuthentication


def _authenticate(request):
    """Authenticate via JWT bearer token, falling back to an existing session."""
    user = getattr(request, "user", None)
    if user is not None and user.is_authenticated:
        return user
    try:
        result = JWTAuthentication().authenticate(request)
    except APIException:  # signed out, blocked, or the first password is not changed yet
        return None
    if result is None:
        return None
    user, _token = result
    return user


def _school_owns_path(user, rel_path: str) -> bool:
    """Return True if `user` may access `rel_path` (relative to MEDIA_ROOT).

    Every user, including superusers, must belong to the school that owns the file.
    """
    if user.is_superuser and rel_path.startswith(("school_logos/", "logos/", "platform/")):
        return True  # every school's logo in the list of schools, and the logo on eSkoolia's own invoices

    school_id = getattr(user, "school_id", None)
    if not school_id:
        return False

    if rel_path.startswith("staff_onboard_docs/"):
        from apps.hr.models import StaffDocument, StaffOnboardDocument
        return (StaffOnboardDocument.objects.filter(file=rel_path, school_id=school_id).exists()
                # the onboarding row is removed when the person joins; the staff file keeps the same path
                or StaffDocument.objects.filter(file_path=rel_path, staff__school_id=school_id).exists()
                and not StaffDocument.objects.filter(file_path=rel_path).exclude(staff__school_id=school_id).exists()
                and not StaffOnboardDocument.objects.filter(file=rel_path).exists())

    if rel_path.startswith("staff_doc_requests/"):
        from apps.hr.models import StaffDocumentRequest
        return StaffDocumentRequest.objects.filter(file=rel_path, school_id=school_id).exists()

    if rel_path.startswith("requests/"):
        from apps.inbox.models import Request
        return Request.objects.filter(file=rel_path, school_id=school_id).exists()

    if rel_path.startswith("staff/photos/"):
        from apps.hr.models import Staff
        return Staff.objects.filter(staff_photo=rel_path, school_id=school_id).exists()

    if rel_path.startswith("student_documents/"):
        from apps.students.models import StudentDocument
        return StudentDocument.objects.filter(file=rel_path, school_id=school_id).exists()

    if rel_path.startswith("student_photos/"):
        from apps.students.models import Student
        owner_qs = Student.objects.filter(photo__icontains=rel_path)
        if owner_qs.exists():
            return owner_qs.filter(school_id=school_id).exists()
        # Not linked to any Student yet — the enrollment wizard uploads the photo
        # immediately on file pick, well before a student row (draft or final)
        # exists to attach it to. Requiring a Student match here made the
        # thumbnail 404 until autosave/submit later wrote this path onto a
        # student (QA: upload toast succeeds, thumbnail stays blank). Uploads
        # are saved under student_photos/<school_id>/..., so allow it pre-link
        # only when the path's school segment matches the requester's own
        # school; still enforce the strict same-school check above the moment
        # it's actually attached to a Student.
        return rel_path.startswith(f"student_photos/{school_id}/")

    if rel_path.startswith("admissions/visitor_book/"):
        from apps.admissions.models import VisitorBookEntry
        return VisitorBookEntry.objects.filter(file_url=rel_path, school_id=school_id).exists()

    if rel_path.startswith("admissions/complaints/"):
        from apps.admissions.models import ComplaintEntry
        return ComplaintEntry.objects.filter(file=rel_path, school_id=school_id).exists()

    if rel_path.startswith("admissions/postal_receive/"):
        from apps.admissions.models import PostalReceiveEntry
        return PostalReceiveEntry.objects.filter(file=rel_path, school_id=school_id).exists()

    if rel_path.startswith("admissions/postal_dispatch/"):
        from apps.admissions.models import PostalDispatchEntry
        return PostalDispatchEntry.objects.filter(file=rel_path, school_id=school_id).exists()

    if rel_path.startswith("admissions/id_cards/"):
        from apps.admissions.models import IdCardTemplate
        return IdCardTemplate.objects.filter(
            Q(background_img=rel_path) | Q(profile_image=rel_path) | Q(logo=rel_path) | Q(signature=rel_path),
            school_id=school_id,
        ).exists()

    if rel_path.startswith("admissions/certificates/backgrounds/"):
        from apps.admissions.models import CertificateTemplate
        return CertificateTemplate.objects.filter(background_image=rel_path, school_id=school_id).exists()

    if rel_path.startswith("settings/policy_docs/"):
        from apps.settings.models import SchoolPolicyDocument
        return SchoolPolicyDocument.objects.filter(file=rel_path, school_id=school_id).exists()

    if rel_path.startswith(("school_logos/", "logos/")):
        from apps.tenancy.models import SchoolTenant
        return SchoolTenant.objects.filter(logo_url__endswith=f"/{rel_path}", school_id=school_id).exists()

    if rel_path.startswith("settings/branding/"):
        from apps.settings.models import DocumentBrandingSettings
        return DocumentBrandingSettings.objects.filter(
            Q(letterhead_source_file=rel_path) | Q(letterhead_rendered_image=rel_path),
            school_id=school_id,
        ).exists()

    if rel_path.startswith("academics/homework/"):
        from apps.academics.models import Homework, HomeworkSubmission
        return (
            Homework.objects.filter(file=rel_path, school_id=school_id).exists()
            or HomeworkSubmission.objects.filter(file=rel_path, homework__school_id=school_id).exists()
        )

    if rel_path.startswith("academics/uploaded-content/"):
        from apps.academics.models import UploadedContent
        return UploadedContent.objects.filter(upload_file=rel_path, school_id=school_id).exists()

    if rel_path.startswith("chat_files/"):
        from apps.chat.models import Conversation
        return Conversation.objects.filter(file_name=rel_path, from_user__school_id=school_id).exists()

    return False


# Whoever may open the register may open its attachments.
REGISTER_CODES = {
    "admissions/visitor_book/": "admin_section.visitor_book.view",
    "admissions/complaints/": "admin_section.complaint.view",
    "admissions/postal_receive/": "admin_section.postal_receive.view",
    "admissions/postal_dispatch/": "admin_section.postal_dispatch.view",
}


def _may_open(user, rel_path: str) -> bool:
    """Inside the school: who of its people may open this file."""
    if rel_path.startswith("chat_files/"):  # between the people in the chat, whatever their role
        from apps.chat.models import Conversation, GroupMessageRecipient
        return (
            Conversation.objects.filter(Q(from_user=user) | Q(to_user=user), file_name=rel_path).exists()
            or GroupMessageRecipient.objects.filter(user=user, conversation__file_name=rel_path).exists()
        )

    if user.is_superuser or getattr(user, "is_school_admin", False):
        return True

    if rel_path.startswith("staff_onboard_docs/"):
        from apps.hr.models import StaffDocument, StaffOnboardDocument
        return (
            user.has_permission_code(STAFF_PRIVATE)
            or StaffDocument.objects.filter(file_path=rel_path, staff__user=user).exists()
            or StaffOnboardDocument.objects.filter(file=rel_path, uploaded_by=user).exists()
        )

    if rel_path.startswith("staff_doc_requests/"):
        from apps.hr.models import StaffDocumentRequest
        return user.has_permission_code(STAFF_PRIVATE) or StaffDocumentRequest.objects.filter(
            file=rel_path, staff__user=user
        ).exists()

    if rel_path.startswith("requests/"):  # whoever sent it, and whoever decides or decided it
        from apps.inbox.models import Request
        from apps.inbox.people import handles
        row = Request.objects.filter(file=rel_path).select_related("student").first()
        return bool(row) and (user.pk in (row.raised_by_id, row.decided_by_id) or handles(user, row))

    if rel_path.startswith("admissions/complaints/"):  # the person a concern was given to may hold no office permission
        from apps.admissions.models import ComplaintEntry
        if ComplaintEntry.objects.filter(Q(assigned_to=user) | Q(created_by=user), file=rel_path).exists():
            return True

    for place, code in REGISTER_CODES.items():
        if rel_path.startswith(place):
            return user.has_permission_code(code)

    if user.resolve_portal_type() in ("parent", "student"):
        return _family_may_open(user, rel_path)

    if rel_path.startswith("student_documents/"):
        from apps.students.models import StudentDocument
        return user.has_permission_code(STUDENT_PRIVATE) or StudentDocument.objects.filter(file=rel_path, uploaded_by=user).exists()

    return True


def _family_may_open(user, rel_path: str) -> bool:
    from apps.students.models import Student
    own = Student.objects.filter(
        Q(user=user) | Q(guardian__user=user) | Q(guardian_links__guardian__user=user), school_id=user.school_id
    )
    if rel_path.startswith("student_photos/"):
        return own.filter(photo__icontains=rel_path).exists()
    if rel_path.startswith("student_documents/"):
        return own.filter(documents__file=rel_path).exists()
    if rel_path.startswith("academics/homework/"):
        from apps.academics.models import Homework, HomeworkSubmission
        given = Homework.objects.filter(file=rel_path).values_list("class_id_ref", "section_id_ref")
        return _in_class(own, given) or HomeworkSubmission.objects.filter(file=rel_path, student__in=own).exists()
    if rel_path.startswith("academics/uploaded-content/"):
        from apps.academics.models import UploadedContent
        content = UploadedContent.objects.filter(upload_file=rel_path)
        return content.filter(available_for_all_classes=True).exists() or _in_class(
            own, content.values_list("class_id_ref", "section_id_ref")
        )
    # Logos, letterheads, school papers, staff photos: seen by everyone at the school.
    return rel_path.startswith(("school_logos/", "logos/", "settings/", "staff/photos/", "admissions/id_cards/", "admissions/certificates/"))


def _in_class(students, places) -> bool:
    return any(
        students.filter(current_class_id=class_id, **({"current_section_id": section_id} if section_id else {})).exists()
        for class_id, section_id in places
        if class_id
    )


# Shown inside the page. Anything else (HTML, SVG, Office files) is only ever downloaded, so an uploaded
# file can never run as a page of the school's own site.
SHOWN = {"application/pdf", "image/jpeg", "image/png", "image/gif", "image/webp", "audio/mpeg", "audio/wav", "audio/x-wav", "audio/mp4"}


def serve_media(request, path):
    """Drop-in replacement for django.views.static.serve, gated by auth + school ownership."""
    user = _authenticate(request)
    if user is None:
        return HttpResponseForbidden("Authentication required.")

    rel_path = path.replace("\\", "/").lstrip("/")
    # "logos/../student_documents/x" must not be judged as a logo.
    if posixpath.normpath(rel_path) != rel_path or not _school_owns_path(user, rel_path) or not _may_open(user, rel_path):
        return HttpResponseNotFound("File not found.", content_type="text/plain")

    try:
        response = _django_serve(request, rel_path, document_root=settings.MEDIA_ROOT)
    except Http404:
        return HttpResponseNotFound("File not found.", content_type="text/plain")
    kind = mimetypes.guess_type(rel_path)[0] or ""
    if kind not in SHOWN and not rel_path.startswith(("school_logos/", "logos/")):
        response["Content-Disposition"] = f'attachment; filename="{posixpath.basename(rel_path)}"'.replace("\n", "")
    response["X-Content-Type-Options"] = "nosniff"
    response["Content-Security-Policy"] = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox"
    response["Cache-Control"] = "private, max-age=300"
    return response
