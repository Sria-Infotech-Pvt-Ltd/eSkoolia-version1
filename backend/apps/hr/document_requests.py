"""Papers a staff member hands in after joining: a better copy of one on file, or a new certificate. HR checks each before it is filed."""
import os

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import permissions, serializers, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.access_control.permission_classes import user_may
from apps.core.uploads import upload_problem

from .models import Staff, StaffDocument, StaffDocumentRequest

STAFF = "human_resource.staff.view"  # a decision, being a POST, needs its ".edit"


class DocumentRequestSerializer(serializers.ModelSerializer):
    staff_name = serializers.SerializerMethodField()
    document_label = serializers.SerializerMethodField()
    file_url = serializers.SerializerMethodField()
    decided_by_name = serializers.SerializerMethodField()

    class Meta:
        model = StaffDocumentRequest
        fields = ["id", "staff", "staff_name", "replaces", "document_label", "title", "file", "file_name", "file_url", "reason",
                  "status", "decision_note", "decided_by_name", "created_at"]
        read_only_fields = ["id", "staff", "file_name", "status", "decision_note", "created_at"]
        extra_kwargs = {"file": {"write_only": True}}

    def get_staff_name(self, obj):
        return f"{obj.staff.first_name} {obj.staff.last_name}".strip()

    def get_document_label(self, obj):
        return obj.title or obj.get_document_type_display()

    def get_file_url(self, obj):
        return obj.file.url if obj.file else ""

    def get_decided_by_name(self, obj):
        return (obj.decided_by.get_full_name() or obj.decided_by.username) if obj.decided_by else ""

    def validate_file(self, file):
        if problem := upload_problem(file):
            raise ValidationError(problem)
        return file

    def validate(self, attrs):
        staff, old = self.context["staff"], attrs.get("replaces")
        attrs["title"] = (attrs.get("title") or "").strip()
        if old is not None:
            if old.staff_id != staff.pk:
                raise ValidationError({"replaces": "This document is not yours."})
            if not (attrs.get("reason") or "").strip():
                raise ValidationError({"reason": "Please write why it needs replacing."})
            if StaffDocumentRequest.objects.filter(replaces=old, status="pending").exists():
                raise ValidationError({"replaces": "A new copy of this document is already waiting for HR."})
            attrs["document_type"], attrs["title"] = old.document_type, ""
        elif not attrs["title"]:
            raise ValidationError({"title": "Please name the certificate."})
        else:
            attrs["document_type"] = StaffDocument.DOCUMENT_CERTIFICATION
        return attrs


def rows(queryset):
    return DocumentRequestSerializer(queryset.select_related("staff", "decided_by"), many=True).data


def _file_it(request_row):
    """Put an approved paper on the staff file."""
    name = f"{request_row.title}{os.path.splitext(request_row.file_name)[1]}" if request_row.title else request_row.file_name
    old = request_row.replaces
    taken = StaffDocument.objects.filter(staff_id=request_row.staff_id, document_type=request_row.document_type)
    if old:
        taken = taken.exclude(pk=old.pk)
    stem, ending = os.path.splitext(name)
    number = 2
    while taken.filter(file_name=name).exists():
        name, number = f"{stem} ({number}){ending}", number + 1
    values = {"file_path": request_row.file.name, "file_name": name, "file_size": request_row.file.size}
    if old:
        StaffDocument.objects.filter(pk=old.pk).update(**values, updated_at=timezone.now())
    else:
        StaffDocument.objects.create(
            school_id=request_row.school_id, staff_id=request_row.staff_id, document_type=request_row.document_type, **values)


class DocumentRequestListView(APIView):
    """
    GET  /api/v1/hr/document-requests/            waiting ones of the whole school (HR)
    POST /api/v1/hr/document-requests/            a staff member's own: file, and either replaces + reason, or title
    """

    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get(self, request):
        if not user_may(request, STAFF):
            raise PermissionDenied()
        return Response({"results": rows(StaffDocumentRequest.objects.filter(school_id=request.user.school_id, status="pending"))})

    def post(self, request):
        from apps.communication import events

        staff = Staff.objects.filter(user=request.user, school_id=request.user.school_id).first()
        if staff is None:
            raise PermissionDenied("Your login is not linked to a staff record.")
        serializer = DocumentRequestSerializer(data=request.data, context={"staff": staff})
        serializer.is_valid(raise_exception=True)
        file = serializer.validated_data["file"]
        row = serializer.save(school=staff.school, staff=staff, file_name=file.name[:255], document_type=serializer.validated_data["document_type"])
        events.document_handed_in(row)
        return Response(DocumentRequestSerializer(row).data, status=status.HTTP_201_CREATED)


class DocumentRequestView(APIView):
    """DELETE takes back one's own while it waits; POST {action: approve|reject, note} is HR's decision."""

    permission_classes = [permissions.IsAuthenticated]

    def delete(self, request, pk):
        row = get_object_or_404(StaffDocumentRequest, pk=pk, school_id=request.user.school_id, staff__user=request.user, status="pending")
        row.file.delete(save=False)
        row.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    def post(self, request, pk):
        from apps.communication import events

        if not user_may(request, STAFF):
            raise PermissionDenied()
        action, note = request.data.get("action"), str(request.data.get("note") or "").strip()[:300]
        if action not in ("approve", "reject"):
            raise ValidationError({"action": "Choose approve or reject."})
        if action == "reject" and not note:
            raise ValidationError({"note": "Please write why, so they know what to fix."})
        with transaction.atomic():
            row = get_object_or_404(
                StaffDocumentRequest.objects.select_for_update(of=("self",)).select_related("staff__user", "school"), pk=pk, school_id=request.user.school_id)
            if row.status != "pending":
                raise ValidationError({"detail": "This has been decided already."})
            if row.staff.user_id == request.user.pk and not request.user.is_school_admin:
                raise PermissionDenied("Somebody else has to check your own document.")
            if action == "approve":
                _file_it(row)
            row.status, row.decision_note, row.decided_by = "approved" if action == "approve" else "rejected", note, request.user
            row.save(update_fields=["status", "decision_note", "decided_by", "updated_at"])
        events.document_decided(row)
        return Response(DocumentRequestSerializer(row).data)
