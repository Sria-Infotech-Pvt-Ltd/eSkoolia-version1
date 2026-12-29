"""Emails the blank admission form to a parent from the school's own mailbox."""
from rest_framework import permissions, serializers
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.access_control.permission_classes import ExactCode, user_may
from apps.communication.models import EmailMessageLog
from apps.communication.school_mail import mail_file

LARGEST = 3 * 1024 * 1024  # a blank form is far smaller; mailboxes refuse big attachments
MAY_SEND = ExactCode("student_info.add_student.add")


class FormMail(serializers.Serializer):
    to_email = serializers.EmailField()
    file = serializers.FileField()

    def validate_file(self, file):
        if file.size > LARGEST:
            raise serializers.ValidationError("The form is too large to email.")
        if file.read(5) != b"%PDF-":
            raise serializers.ValidationError("The form must be a PDF.")
        file.seek(0)
        return file


class EmailAdmissionForm(APIView):
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser]

    def post(self, request):
        school = request.user.school
        if school is None or not user_may(request, MAY_SEND):
            raise PermissionDenied("You are not allowed to send admission forms.")
        form = FormMail(data=request.data)
        form.is_valid(raise_exception=True)
        body = (
            f"Dear parent,\n\nThe admission form of {school.name} is attached.\n\n"
            "1. Open the PDF, tap each box and type. If the boxes do not open on your phone, open the file in Google Drive or Adobe Acrobat Reader. "
            "You can also print it and write by hand in block letters.\n"
            "2. Save it and send it back to the school, or bring it with you. If you wrote by hand, send a clear photo of every page.\n"
            f"3. The last page lists the papers to bring.\n\n{school.name}"
        )
        name = f"Admission form {school.name}.pdf".replace("/", "-").replace("\\", "-")
        log = mail_file(school, form.validated_data["to_email"], f"Admission form of {school.name}", body,
                        (name, form.validated_data["file"].read(), "application/pdf"), event="admission_form", created_by=request.user)
        if log.status != EmailMessageLog.STATUS_SENT:
            raise ValidationError({"detail": "The email could not be sent. Check the school's mailbox in Settings, Email & SMS."})
        return Response({"sent_to": log.to_email})
