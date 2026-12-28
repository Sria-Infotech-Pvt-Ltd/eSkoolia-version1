"""Regression tests: admit card generation must stay inside the user's school.

POST /api/v1/exams/exam-plan/admit-card/generate/ must reject exam types and
students from another school (or that do not exist) without creating any
admit card, keep valid generation working, and leave the fee gate unchanged.
Uses the shared fixtures in backend/conftest.py plus isolated data built here.
"""
from decimal import Decimal

import pytest
from rest_framework.test import APIClient

from apps.core.models import AcademicYear
from apps.exams.models import AdmitCard, ExamAdmitCardFeeOverride, ExamFeeGate, ExamType
from apps.fees.models import LedgerEntry
from apps.students.models import Student
from apps.tenancy.models import School
from apps.users.models import User

URL = "/api/v1/exams/exam-plan/admit-card/generate/"


def make_student(school, year, admission_no, first_name="Aarav"):
    return Student.objects.create(
        school=school, academic_year=year, admission_no=admission_no,
        first_name=first_name, last_name="Test", gender="male",
    )


def payload(exam_type_id, *student_ids):
    return {"exam_type_id": exam_type_id, "data": {str(i): {"student_record_id": i} for i in student_ids}}


@pytest.fixture
def other_school(db):
    school = School.objects.create(name="Other Test School", code="OTEST", is_active=True)
    year = AcademicYear.objects.create(
        school=school, name="2025-2026", start_date="2025-06-01", end_date="2026-03-31", is_current=True,
    )
    return school, year


@pytest.fixture
def setup(school, academic_year, other_school):
    other, other_year = other_school
    return {
        "exam_type": ExamType.objects.create(school=school, academic_year=academic_year, title="Term 1"),
        "s1": make_student(school, academic_year, "ADM-OWN-1", "Aarav"),
        "s2": make_student(school, academic_year, "ADM-OWN-2", "Diya"),
        "other_exam_type": ExamType.objects.create(school=other, academic_year=other_year, title="Other Term"),
        "other_student": make_student(other, other_year, "ADM-OTHER-1", "Kabir"),
    }


def test_valid_generation_for_own_school_still_works(admin_client, school, setup):
    r = admin_client.post(URL, payload(setup["exam_type"].id, setup["s1"].id, setup["s2"].id), format="json")
    assert r.status_code == 200, r.data
    assert r.data["created_count"] == 2
    cards = AdmitCard.objects.filter(exam_term=setup["exam_type"])
    assert cards.count() == 2 and set(cards.values_list("school_id", flat=True)) == {school.id}

    # Re-generating is idempotent (no duplicate cards).
    r = admin_client.post(URL, payload(setup["exam_type"].id, setup["s1"].id, setup["s2"].id), format="json")
    assert r.status_code == 200 and r.data["created_count"] == 0
    assert AdmitCard.objects.filter(exam_term=setup["exam_type"]).count() == 2


def test_other_school_exam_type_is_rejected(admin_client, setup):
    r = admin_client.post(URL, payload(setup["other_exam_type"].id, setup["s1"].id), format="json")
    assert r.status_code == 404, r.data
    assert not AdmitCard.objects.exists()


def test_nonexistent_exam_type_is_rejected(admin_client, setup):
    r = admin_client.post(URL, payload(999999, setup["s1"].id), format="json")
    assert r.status_code == 404, r.data
    assert not AdmitCard.objects.exists()


def test_other_school_student_is_rejected_and_nothing_is_created(admin_client, setup):
    r = admin_client.post(URL, payload(setup["exam_type"].id, setup["s1"].id, setup["other_student"].id), format="json")
    assert r.status_code == 400, r.data
    assert r.data["invalid_students"] == [setup["other_student"].id]
    # All-or-nothing: the valid student in the same request gets no card either.
    assert not AdmitCard.objects.exists()


def test_nonexistent_student_is_rejected(admin_client, setup):
    r = admin_client.post(URL, payload(setup["exam_type"].id, 999999), format="json")
    assert r.status_code == 400, r.data
    assert r.data["invalid_students"] == [999999]
    assert not AdmitCard.objects.exists()


def test_other_school_admin_cannot_generate_for_this_school(setup, other_school):
    other, _ = other_school
    other_admin = User.objects.create_user(
        username="admin_other", password="TestPass@123", school=other, is_school_admin=True, is_staff=True,
    )
    client = APIClient()
    client.force_authenticate(user=other_admin)
    r = client.post(URL, payload(setup["exam_type"].id, setup["s1"].id), format="json")
    assert r.status_code == 404, r.data
    assert not AdmitCard.objects.exists()


def test_user_without_permission_is_forbidden(school, setup):
    user = User.objects.create_user(username="no_perm", password="TestPass@123", school=school)
    client = APIClient()
    client.force_authenticate(user=user)
    r = client.post(URL, payload(setup["exam_type"].id, setup["s1"].id), format="json")
    assert r.status_code == 403
    assert not AdmitCard.objects.exists()


def test_fee_gate_behaviour_is_unchanged(admin_client, admin_user, school, setup):
    ExamFeeGate.objects.create(school=school, is_enabled=True)
    LedgerEntry.objects.create(student=setup["s1"], entry_type="charge", amount=Decimal("500"), created_by=admin_user)
    LedgerEntry.objects.create(student=setup["s1"], entry_type="payment", amount=Decimal("-200"), created_by=admin_user)

    # Student with dues is blocked by the gate.
    r = admin_client.post(URL, payload(setup["exam_type"].id, setup["s1"].id, setup["s2"].id), format="json")
    assert r.status_code == 403, r.data
    assert r.data["blocked_students"] == [setup["s1"].id]
    assert not AdmitCard.objects.exists()

    # A principal override lets generation through.
    ExamAdmitCardFeeOverride.objects.create(
        school=school, exam_term=setup["exam_type"], student=setup["s1"], overridden_by=admin_user,
        reason="Approved", outstanding_balance=Decimal("300"),
    )
    r = admin_client.post(URL, payload(setup["exam_type"].id, setup["s1"].id, setup["s2"].id), format="json")
    assert r.status_code == 200, r.data
    assert r.data["created_count"] == 2


def test_ownership_check_runs_before_fee_gate(admin_client, admin_user, school, setup):
    # A foreign student with dues must be reported as invalid, not evaluated by the gate.
    ExamFeeGate.objects.create(school=school, is_enabled=True)
    LedgerEntry.objects.create(student=setup["other_student"], entry_type="charge", amount=Decimal("900"), created_by=admin_user)
    r = admin_client.post(URL, payload(setup["exam_type"].id, setup["other_student"].id), format="json")
    assert r.status_code == 400 and r.data["invalid_students"] == [setup["other_student"].id]
    assert not AdmitCard.objects.exists()
