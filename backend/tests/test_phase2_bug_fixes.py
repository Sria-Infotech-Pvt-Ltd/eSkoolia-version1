"""Regression tests for Phase 2 bug fixes (BUG-18, 20, 21, 22).

Each test builds its own isolated data on the test database.
"""
from datetime import date, timedelta

import pytest


def _data(response):
    body = response.json()
    return body.get("data", body) if isinstance(body, dict) else body


# ---------------------------------------------------------------------------
# BUG-18: postal reference numbers keep slashes, consistently in both tabs
# ---------------------------------------------------------------------------
def _postal_payload(reference_no):
    return {
        "from_title": "District Office",
        "to_title": "School Office",
        "reference_no": reference_no,
        "address": "12 Main Road, Hyderabad",
        "date": date.today().isoformat(),
        "note": "",
    }


class TestPostalReferenceNumbers:
    @pytest.mark.parametrize("endpoint", ["postal-receive", "postal-dispatch"])
    def test_slashes_and_hyphens_are_preserved(self, admin_client, endpoint):
        response = admin_client.post(
            f"/api/v1/admissions/{endpoint}/", _postal_payload("TEST/PD-001"), format="multipart"
        )
        assert response.status_code == 201, response.content
        assert _data(response)["reference_no"] == "TEST/PD-001"

    @pytest.mark.parametrize("endpoint", ["postal-receive", "postal-dispatch"])
    def test_unsupported_characters_are_rejected_with_message(self, admin_client, endpoint):
        response = admin_client.post(
            f"/api/v1/admissions/{endpoint}/", _postal_payload("TEST#001"), format="multipart"
        )
        assert response.status_code == 400
        assert "slashes" in response.content.decode()

    def test_duplicate_reference_still_rejected(self, admin_client):
        url = "/api/v1/admissions/postal-receive/"
        assert admin_client.post(url, _postal_payload("PR/2026/001"), format="multipart").status_code == 201
        assert admin_client.post(url, _postal_payload("PR/2026/001"), format="multipart").status_code == 400


# ---------------------------------------------------------------------------
# BUG-20 / BUG-21: student category code check and name rule
# ---------------------------------------------------------------------------
class TestStudentCategoryChecks:
    def test_check_code_reports_duplicates_and_allows_own_code(self, admin_client, school):
        from apps.students.models import StudentCategory
        from apps.tenancy.models import School

        own = StudentCategory.objects.create(school=school, name="Test General", code="TST")
        other_school = School.objects.create(name="Other School", code="OTH2", is_active=True)
        StudentCategory.objects.create(school=other_school, name="Elsewhere", code="ELS")

        url = "/api/v1/students/categories/check-code/"
        assert admin_client.get(url, {"code": "tst"}).json()["exists"] is True
        assert admin_client.get(url, {"code": "NEW1"}).json()["exists"] is False
        assert admin_client.get(url, {"code": "TST", "exclude_id": own.pk}).json()["exists"] is False
        # Another school's code does not count as a duplicate.
        assert admin_client.get(url, {"code": "ELS"}).json()["exists"] is False

    def test_name_with_symbols_rejected_with_message(self, admin_client):
        response = admin_client.post("/api/v1/students/categories/", {"name": "Test Dup @#"}, format="json")
        assert response.status_code == 400
        assert "letters, numbers, and spaces" in response.content.decode()


# ---------------------------------------------------------------------------
# BUG-22: one student mobile rule (10 digits, starts 6-9, optional +91)
# ---------------------------------------------------------------------------
class TestStudentPhoneRule:
    def _serializer(self, phone):
        from apps.students.serializers import StudentSerializer

        return StudentSerializer().validate_phone(phone)

    def test_number_with_repeated_digits_is_accepted(self):
        assert self._serializer("9000000001") == "9000000001"

    def test_plus91_is_normalised(self):
        assert self._serializer("+91 98765 43210") == "9876543210"

    def test_must_start_with_6_to_9(self):
        from rest_framework.exceptions import ValidationError

        with pytest.raises(ValidationError) as exc:
            self._serializer("5876543210")
        assert "start with 6, 7, 8 or 9" in str(exc.value)

    def test_must_be_ten_digits(self):
        from rest_framework.exceptions import ValidationError

        with pytest.raises(ValidationError) as exc:
            self._serializer("98765")
        assert "exactly 10 digits" in str(exc.value)

    def test_empty_stays_optional(self):
        assert self._serializer("") == ""
