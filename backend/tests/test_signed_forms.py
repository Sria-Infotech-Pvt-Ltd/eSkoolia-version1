"""Signed paper forms: once uploaded they are found again and can be opened."""
import pytest
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.http import Http404
from django.test import RequestFactory
from rest_framework_simplejwt.tokens import AccessToken

from apps.core.media_views import serve_media
from apps.hr.models import Department, Designation, Staff, StaffDocument, StaffOnboardDocument
from apps.students.models import Student

pytestmark = pytest.mark.django_db


def open_file(school, url, admin=True):
    """Status of opening the file when signed in the way the website does."""
    name = "office" if admin else "colleague"
    user = get_user_model().objects.create_user(
        username=name, email=f"{name}@example.com", password="TestPass@123", school=school, is_school_admin=admin,
    )
    path = url.split("/media/")[1]
    request = RequestFactory().get(url, HTTP_AUTHORIZATION=f"Bearer {AccessToken.for_user(user)}")
    try:
        return serve_media(request, path).status_code
    except Http404:
        return 404


def scan(name):
    return SimpleUploadedFile(name, b"%PDF-1.4 signed", "application/pdf")


@pytest.fixture(autouse=True)
def media(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path


def test_signed_admission_form_is_found_again_newest_first(admin_client, school):
    student = Student.objects.create(school=school, first_name="Asha", last_name="Rao", admission_no="S-1", gender="female", date_of_birth="2015-01-01")
    other = Student.objects.create(school=school, first_name="Ravi", last_name="Rao", admission_no="S-2", gender="male", date_of_birth="2015-01-01")
    for who, name in ((student, "first.pdf"), (student, "second.pdf"), (other, "other.pdf")):
        response = admin_client.post("/api/v1/students/documents/upload_document/", {"student_id": who.id, "document_type": "consent_form", "file": scan(name)}, format="multipart")
        assert response.status_code == 201
    found = admin_client.get(f"/api/v1/students/documents/?student={student.id}&document_type=consent_form").data["results"]
    assert [d["original_name"] for d in found] == ["second.pdf", "first.pdf"]
    assert open_file(school, found[0]["file_url"]) == 200


def upload(client, key, staff=None):
    data = {"doc_key": key, "file": scan(f"{key}.pdf")}
    if staff:
        data["staff_id"] = staff.id
    response = client.post("/api/v1/hr/onboard/documents/upload/", data, format="multipart")
    assert response.status_code == 201


def test_signed_joining_form_is_filed_at_once_for_existing_staff(admin_client, school):
    department = Department.objects.create(school=school, name="Teaching")
    designation = Designation.objects.create(school=school, department=department, name="Teacher")
    staff = Staff.objects.create(school=school, staff_no="T-1", first_name="Meena", last_name="Rao", department=department, designation=designation, join_date="2025-06-01", role=None)
    upload(admin_client, "pan", staff)
    upload(admin_client, "signed_onboarding_form", staff)
    upload(admin_client, "signed_onboarding_form", staff)  # a better scan with the same name replaces it
    # other papers still wait for the form to be saved
    assert StaffOnboardDocument.objects.get().doc_key == "pan"
    assert StaffDocument.objects.get().document_type == "signed_onboarding_form"
    row = admin_client.get(f"/api/v1/hr/staff-documents/?staff={staff.id}").data["results"][0]
    assert (row["doc_type"], row["name"], row["status"]) == ("signed_onboarding_form", "signed_onboarding_form.pdf", "uploaded")
    assert open_file(school, row["file_url"]) == 200
    assert open_file(school, row["file_url"], admin=False) == 404  # staff papers are for HR
