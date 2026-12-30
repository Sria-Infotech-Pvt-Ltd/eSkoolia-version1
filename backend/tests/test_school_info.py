"""School Info works from the first day, also for a school that was added without a settings record."""
import base64

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from apps.tenancy.models import School, SchoolTenant
from apps.users.models import User

pytestmark = pytest.mark.django_db

INFO = "/api/v1/settings/school-info/"
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")


def admin_of(code):
    school = School.objects.create(name=f"School {code}", code=code)
    api = APIClient()
    api.force_authenticate(User.objects.create_superuser(code.lower(), f"{code}@example.com", "x12345678", school=school))
    return api, school


def test_a_new_school_opens_saves_and_brands_its_details(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path
    api, school = admin_of("ONE")
    assert api.get(INFO).status_code == 200
    saved = api.patch(INFO, {"city": "Nagpur"}, format="json")
    assert saved.status_code == 200, saved.data
    assert "Nagpur" in str(api.get(INFO).data)
    logo = api.post(f"{INFO}logo/", {"file": SimpleUploadedFile("logo.png", PNG, "image/png")}, format="multipart")
    assert logo.status_code in (200, 201), logo.data
    assert SchoolTenant.objects.filter(school=school).count() == 1


def test_two_schools_with_codes_that_look_alike_keep_separate_details():
    (one, _), (two, _) = admin_of("Green"), admin_of("GREEN-")
    assert one.get(INFO).status_code == two.get(INFO).status_code == 200
    one.patch(INFO, {"city": "Nagpur"}, format="json")
    assert "Nagpur" not in str(two.get(INFO).data)
