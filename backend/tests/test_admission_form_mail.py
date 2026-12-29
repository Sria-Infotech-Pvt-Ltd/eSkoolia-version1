"""The blank admission form goes out from the school's mailbox, only for staff who may enrol students."""
from unittest import mock

import pytest
from django.contrib.auth import get_user_model
from django.core import mail
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from apps.communication.models import EmailMessageLog
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
URL = "/api/v1/students/admission-form/email/"


@pytest.fixture
def school():
    return School.objects.create(name="Hill View", code="HV", subdomain="hv")


def send(school, to="parent@example.com", content=b"%PDF-1.4 form", boss=True):
    user = get_user_model().objects.create_user(f"u{get_user_model().objects.count()}", password="x12345678", school=school, is_school_admin=boss)
    api = APIClient()
    api.force_authenticate(user)
    return api.post(URL, {"to_email": to, "file": SimpleUploadedFile("form.pdf", content, "application/pdf")}, format="multipart")


def test_the_form_is_attached_and_logged(school):
    assert send(school).status_code == 200
    sent, = mail.outbox
    assert sent.to == ["parent@example.com"] and "Hill View" in sent.subject
    (name, content, kind), = sent.attachments
    assert name.endswith(".pdf") and bytes(content).startswith(b"%PDF-") and kind == "application/pdf"
    log = EmailMessageLog.objects.get()
    assert (log.school, log.status) == (school, "sent")


@pytest.mark.parametrize("bad", [{"to": "nobody"}, {"content": b"<html>"}, {"content": b"%PDF-" + b"x" * (3 * 1024 * 1024)}])
def test_only_a_pdf_to_a_real_address(school, bad):
    assert send(school, **bad).status_code == 400
    assert not mail.outbox


def test_staff_without_the_right_cannot_send(school):
    assert send(school, boss=False).status_code == 403
    assert not mail.outbox


def test_a_mailbox_problem_is_told_and_logged(school):
    with mock.patch("apps.communication.school_mail.EmailMessage.send", side_effect=OSError("refused")):
        answer = send(school)
    assert answer.status_code == 400 and "could not be sent" in str(answer.data)
    assert EmailMessageLog.objects.get().status == "failed"
