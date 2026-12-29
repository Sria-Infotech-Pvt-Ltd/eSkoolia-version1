"""The add and edit forms refuse the same wrong values (fees, students, staff, setup screens)."""
from datetime import date, time, timedelta
from decimal import Decimal

import pytest
from rest_framework.test import APIClient

from apps.core.models import AcademicYear, Class, ClassPeriod, Section
from apps.fees.models import FeeAssignment, FeesGroup, FeesType, Payment
from apps.hr.models import Staff
from apps.hr.serializers import StaffSerializer
from apps.students.models import Student
from apps.students.serializers import GuardianSerializer, StudentSerializer
from apps.tenancy.models import School
from apps.transport.models import TransportRoute
from apps.transport.serializers import TransportRouteSerializer

pytestmark = pytest.mark.django_db


@pytest.fixture
def world(django_user_model):
    school = School.objects.create(name="Rules School", code="RULES")
    start = date.today() - timedelta(days=100)
    year = AcademicYear.objects.create(school=school, name="2026-2027", start_date=start, end_date=start + timedelta(days=330))
    klass = Class.objects.create(school=school, name="LKG")
    section = Section.objects.create(school_class=klass, name="A")
    student = Student.objects.create(
        school=school, admission_no="A1", first_name="Meera", last_name="Rao", gender="female", phone="6412777001", city="Hyderabad",
        pen="12345678901", height_cm=Decimal("100"), date_of_birth=date.today() - timedelta(days=int(4.5 * 365)),
        academic_year=year, current_class=klass, current_section=section,
    )
    admin = django_user_model.objects.create_superuser(username="rules", password="x12345678", email="r@example.com", school=school)
    client = APIClient()
    client.force_authenticate(admin)
    return {"school": school, "year": year, "klass": klass, "student": student, "client": client, "admin": admin}


@pytest.fixture
def fee(world):
    group = FeesGroup.objects.create(academic_year=world["year"], name="G", created_by=world["admin"])
    kind = FeesType.objects.create(academic_year=world["year"], fees_group=group, gl_code="4001-TUITION", name="Tuition", amount=5000, created_by=world["admin"])
    return FeeAssignment.objects.create(
        academic_year=world["year"], student=world["student"], fees_type=kind, due_date=date.today(),
        amount=5000, discount_amount=1000, created_by=world["admin"],
    )


def pay(world, fee, amount, method="cash", reference=""):
    return world["client"].post(
        "/api/v1/fees/payments/", {"assignment": fee.id, "amount_paid": amount, "method": method, "transaction_reference": reference, "paid_at": "2026-12-01T10:00:00Z"}, format="json",
    )


def test_payment_cannot_be_more_than_what_is_due(world, fee):
    for amount in ("-5", "0", "4000.01"):
        response = pay(world, fee, amount)
        assert response.status_code == 400, response.data
        assert "amount_paid" in str(response.data)
    assert Payment.objects.count() == 0
    assert pay(world, fee, "1500").status_code == 201
    assert pay(world, fee, "2500").status_code == 201
    assert "already paid in full" in str(pay(world, fee, "1").data)


def test_cheque_being_cleared_counts_until_it_bounces(world, fee):
    assert pay(world, fee, "4000", "cheque", "123456").status_code == 201
    assert pay(world, fee, "4000").status_code == 400
    Payment.objects.update(status="bounced")
    assert pay(world, fee, "4000").status_code == 201


def test_fee_amounts_cannot_be_negative_or_over_discounted(world, fee):
    url = f"/api/v1/fees/assignments/{fee.id}/"
    for wrong in ({"amount": "-5"}, {"discount_amount": "-5"}, {"concession_amount": "4500"}):
        assert world["client"].patch(url, wrong, format="json").status_code == 400, wrong
    assert world["client"].patch(url, {"concession_amount": "500"}, format="json").status_code == 200


@pytest.mark.parametrize("wrong", [
    {"emergency_contact_phone": "123"}, {"digilocker_mobile": "1234567890"}, {"pen": "123"}, {"abc_id": "12"}, {"aadhaar_no": "123"},
    {"height_cm": "-5"}, {"weight_kg": "999"}, {"date_of_birth": "1990-06-01"}, {"date_of_birth": None}, {"last_name": ""},
    {"city": ""}, {"current_class": None},
])
def test_student_edit_refuses_wrong_values(world, wrong):
    assert not StudentSerializer(world["student"], data=wrong, partial=True).is_valid()


def test_student_edit_accepts_right_and_cleared_values(world):
    good = {"emergency_contact_phone": "+91 98765 43210", "pen": "", "height_cm": None, "weight_kg": "20.5", "abc_id": "ab1234567890"}
    serializer = StudentSerializer(world["student"], data=good, partial=True)
    assert serializer.is_valid(), serializer.errors
    student = serializer.save()
    assert (student.emergency_contact_phone, student.pen, student.height_cm, student.abc_id) == ("9876543210", "", None, "AB1234567890")


def test_older_wrong_value_does_not_stop_another_detail_being_saved(world):
    Student.objects.filter(pk=world["student"].pk).update(emergency_contact_phone="123", pen="9")
    student = Student.objects.get(pk=world["student"].pk)
    serializer = StudentSerializer(student, data={"emergency_contact_phone": "123", "pen": "9", "city": "Warangal"}, partial=True)
    assert serializer.is_valid(), serializer.errors


@pytest.mark.parametrize("name,ok", [("Sri K. Ramesh", True), ("D'Souza", True), ("Anne-Marie Rao", True), ("12345", False), ("<b>x</b>", False)])
def test_guardian_name(name, ok):
    assert GuardianSerializer(data={"full_name": name, "relation": "Father", "phone": "9876543210"}).is_valid() is ok


@pytest.mark.parametrize("phone", ["123", "1234567890", "98765432101"])
def test_guardian_phone(phone):
    assert not GuardianSerializer(data={"full_name": "Ravi Rao", "relation": "Father", "phone": phone}).is_valid()


@pytest.mark.parametrize("field", ["phone", "emergency_mobile", "bank_mobile_no"])
def test_staff_mobiles(world, field):
    staff = Staff(school=world["school"], staff_no="S1", first_name="Asha", phone="9876543210")
    serializer = StaffSerializer(staff, data={field: "12345"}, partial=True)
    assert not serializer.is_valid()
    assert field in serializer.errors


def test_period_must_end_after_it_starts(world):
    period = ClassPeriod.objects.create(school=world["school"], period="P1", start_time=time(9), end_time=time(10))
    url = f"/api/v1/core/class-periods/{period.id}/"
    assert world["client"].patch(url, {"end_time": "08:00"}, format="json").status_code == 400
    assert world["client"].patch(url, {"end_time": "10:30"}, format="json").status_code == 200


def test_route_fare_and_code(world):
    route = TransportRoute.objects.create(school=world["school"], academic_year=world["year"], title="R", code="R1", fare=100)
    for wrong in ({"fare": "-5"}, {"code": ""}):
        assert not TransportRouteSerializer(route, data=wrong, partial=True).is_valid()
    assert TransportRouteSerializer(route, data={"fare": "0"}, partial=True).is_valid()
