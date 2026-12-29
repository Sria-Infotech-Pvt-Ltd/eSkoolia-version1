"""BUG-36 (visitor out time), BUG-42 (field messages), BUG-46/47/48 (teacher profile PIN, dates, photo)."""
import io

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from PIL import Image
from rest_framework.test import APIClient

from apps.access_control.models import Permission, Role, UserRole
from apps.admissions.models import VisitorBookEntry
from apps.hr.models import Staff
from apps.tenancy.models import School

VISITORS = "/api/v1/admissions/visitors/"
CALLS = "/api/v1/admissions/phone-call-logs/"


@pytest.fixture
def client(admin_client, admin_user, school):
    role = Role.objects.create(school=school, name="School Admin", portal_type="admin")
    role.permissions.add(Permission.objects.get_or_create(code="*", defaults={"name": "All", "module": "all"})[0])
    UserRole.objects.create(user=admin_user, role=role)
    return admin_client


def visitor(**extra):
    return {"purpose": "Meeting", "name": "Ravi", "no_of_person": 1, "date": str(timezone.localdate()), "in_time": "10:00", **extra}


def errors(response):
    assert response.status_code == 400, response.content
    return {k: v[0] for k, v in response.json()["field_errors"].items()}


def test_visitor_checks_in_without_out_time_and_checks_out_later(client):
    assert client.post(VISITORS, visitor(), format="json").status_code == 201
    entry = VisitorBookEntry.objects.get()
    assert entry.out_time == ""
    assert errors(client.patch(f"{VISITORS}{entry.pk}/", {"out_time": "09:00"}, format="json")) == {"out_time": "Out time must be after in time."}
    assert client.patch(f"{VISITORS}{entry.pk}/", {"out_time": "11:30"}, format="json").status_code == 200
    entry.refresh_from_db()
    assert entry.out_time == "11:30"


def test_visitor_messages_explain_the_format(client):
    bad = errors(client.post(VISITORS, visitor(name="R4vi", no_of_person=0, in_time="soon", out_time="late"), format="json"))
    assert bad["name"] == "Name can contain only letters, spaces, hyphens and apostrophes."
    assert bad["no_of_person"] == "Number of persons must be a whole number from 1 to 99."
    assert "09:30" in bad["in_time"] and "17:45" in bad["out_time"]


def test_phone_call_messages_and_mobile_rule(client):
    call = {"name": "Ravi", "phone": "+919876543210", "call_duration": "00:10:00", "call_type": "I"}
    bad = errors(client.post(CALLS, {**call, "name": "Ravi@", "call_duration": "10 min"}, format="json"))
    assert "only letters, numbers, spaces" in bad["name"] and "HH:MM:SS" in bad["call_duration"]
    assert "10-digit Indian mobile" in errors(client.post(CALLS, {**call, "phone": "12345"}, format="json"))["phone"]
    created = client.post(CALLS, call, format="json")
    assert created.status_code == 201 and created.json()["data"]["phone"] == "9876543210"


@pytest.fixture
def teacher(teacher_user, school, settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path
    image = io.BytesIO()
    Image.new("RGB", (120, 120), "green").save(image, "PNG")
    role = Role.objects.create(school=school, name="Portal Teacher", portal_type="teacher")
    UserRole.objects.create(user=teacher_user, role=role)
    Staff.objects.filter(user=teacher_user).delete()
    return Staff.objects.create(
        school=school, user=teacher_user, staff_no="T900", first_name="Test", join_date="2026-12-28",
        custom_field={"current_pin": "506343"}, staff_photo=SimpleUploadedFile("p.png", image.getvalue(), "image/png"),
    )


def as_user(user):
    from rest_framework_simplejwt.tokens import AccessToken
    api = APIClient()
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {AccessToken.for_user(user)}")
    return api


def test_teacher_profile_has_pin_and_unchanged_iso_date(teacher):
    data = as_user(teacher.user).get("/api/v1/hr/staff/me/").json()
    assert (data["current_pin"], data["permanent_pin"], data["join_date"]) == ("506343", "", "2026-12-28")


def test_teacher_photo_is_served_only_inside_the_school(teacher, django_user_model):
    api = as_user(teacher.user)
    url = api.get("/api/v1/teacher/me/").json()["photo_url"]
    path = url[url.index("/media/"):]
    assert api.get(path).status_code == 200
    assert APIClient().get(path).status_code == 403
    outsider = django_user_model.objects.create_user(
        username="outsider", email="o@example.com", password="x", school=School.objects.create(name="Other", code="OTHR"))
    assert as_user(outsider).get(path).status_code == 404
