"""Dues & Reminders: one tier for each student, a write-off that really takes the money off, reminders that tell the truth."""
from datetime import timedelta
from decimal import Decimal

import pytest

from apps.fees.models import DueInteraction, FeeAssignment, FeesGroup, FeesType, LateFeeRule
from apps.fees.services import FeeService, school_today
from apps.students.models import Guardian, Student

URL = "/api/v1/fees/dues/"


@pytest.fixture
def owing(school, academic_year, school_class, admin_user):
    group = FeesGroup.objects.create(academic_year=academic_year, name="Day Scholar", created_by=admin_user)
    kinds = [
        FeesType.objects.create(academic_year=academic_year, fees_group=group, gl_code=f"400{n}-FEE", name=name, amount=1000, created_by=admin_user)
        for n, name in enumerate(("Tuition", "Transport"), start=1)
    ]
    guardian = Guardian.objects.create(school=school, full_name="Sita Rao", relation="Mother", phone="9800000001")
    student = Student.objects.create(
        school=school, admission_no="A1", first_name="Meera", last_name="Rao", date_of_birth="2018-01-01", current_class=school_class, guardian=guardian)
    for kind, days in zip(kinds, (40, 5)):
        FeeService.assign_in_instalments(
            academic_year=academic_year, student=student, fees_type=kind, due_date=school_today() - timedelta(days=days), amount=Decimal("1000"),
            discount_amount=Decimal("0"), created_by=admin_user)
    return student


def test_a_student_is_in_the_tier_of_the_oldest_fee_only(admin_client, owing):
    rows = lambda **ask: [row for group in admin_client.get(f"{URL}by-class/", ask).data for row in group["students"]]
    (row,) = rows()
    assert (row["tier"], row["days_overdue"], row["amount_due"], len(row["fees"])) == (3, 40, "2000.00", 2)
    assert rows(tier="1") == [] and len(rows(tier="3")) == 1
    assert Decimal(admin_client.get(f"{URL}summary/").data["total_overdue_amount"]) == 2000


def test_the_school_s_late_fee_rule_is_used_and_never_guessed(admin_client, admin_user, owing, academic_year):
    fee = lambda: admin_client.get(f"{URL}by-class/").data[0]["students"][0]["late_fee"]
    assert fee() is None
    rule = LateFeeRule.objects.create(
        academic_year=academic_year, name="Late", grace_period_days=10, penalty_rule="Rs. 20 per day", cap_amount=Decimal("500"), created_by=admin_user)
    assert (fee()["chargeable_days"], fee()["amount"]) == (30, "500.00")
    rule.penalty_rule = "2% per month"
    rule.save()
    assert fee()["amount"] is None


def test_a_write_off_takes_the_money_off(admin_client, owing):
    reply = admin_client.post(f"{URL}resolve/", {"student_id": owing.pk, "note": "Hardship", "write_off": True}, format="json")
    assert reply.status_code == 201 and reply.data["waived"] == "2000.00"
    assert FeeService.student_balance(student=owing) == 0
    assert admin_client.get(f"{URL}by-class/").data == []
    assert admin_client.post(f"{URL}resolve/", {"student_id": owing.pk, "write_off": True}, format="json").status_code == 400
    assert sum(fee.concession_amount for fee in FeeAssignment.objects.filter(student=owing)) == 2000


def test_a_reminder_is_counted_only_when_it_can_arrive(admin_client, owing):
    reply = admin_client.post(f"{URL}send-reminder/", {"student_ids": [str(owing.pk), "x"], "message": ""}, format="json")
    assert (reply.data["sent"], [row["name"] for row in reply.data["not_reached"]]) == (0, ["Meera Rao"])
    assert not DueInteraction.objects.exists()
    row = lambda: admin_client.get(f"{URL}by-class/").data[0]["students"][0]
    admin_client.post(f"{URL}interactions/", {"student": owing.pk, "interaction_type": "call", "note": "Pays on Friday"}, format="json")
    assert (row()["last_reminder"], row()["last_note"]) == (None, "Pays on Friday")  # a phone call is not a reminder


def test_another_school_s_student_cannot_be_reached(admin_client, owing):
    from apps.tenancy.models import School
    stranger = Student.objects.create(school=School.objects.create(name="Other", code="OTH"), admission_no="Z1", first_name="Zed", date_of_birth="2018-01-01")
    assert admin_client.post(f"{URL}resolve/", {"student_id": stranger.pk, "write_off": True}, format="json").status_code == 404
    assert admin_client.post(f"{URL}send-reminder/", {"student_ids": [stranger.pk]}, format="json").data == {"sent": 0, "interaction_ids": [], "not_reached": []}


def test_giving_up_money_needs_more_than_the_right_to_remind(school, teacher_user, teacher_client, owing):
    from apps.access_control.models import Permission, Role, UserRole
    role = Role.objects.create(school=school, name="Cashier")
    role.permissions.set([
        Permission.objects.get_or_create(code=f"fees.fees_due.{action}", defaults={"name": action, "module": "fees"})[0] for action in ("view", "add")])
    UserRole.objects.create(user=teacher_user, role=role)
    save = lambda **more: teacher_client.post(f"{URL}resolve/", {"student_id": owing.pk, "note": "x", **more}, format="json").status_code
    assert (save(), save(write_off=True)) == (201, 403)
    assert FeeService.student_balance(student=owing) == 2000


def test_the_report_of_a_tier_holds_the_same_students_as_the_page(admin_client, owing):
    report = lambda tier: admin_client.get("/api/v1/reports/accounts/fees-due/", {"tier": tier, "group": "student"}).data
    assert report("1")["count"] == 0
    old = report("3")
    assert (old["count"], old["total"]) == (1, "2000.00")  # both fees, also the one that is only 5 days late
    assert str(old["results"][0]["oldest"]) == (school_today() - timedelta(days=40)).isoformat()
    cards = {card["label"]: card for card in admin_client.get("/api/v1/reports/accounts/fees-due/").data["cards"]}
    assert cards["Over 30 days"]["value"] == "1000.00"  # the same money as the list behind this figure
    assert admin_client.get("/api/v1/reports/accounts/fees-due/", cards["Over 30 days"]["filter"]).data["total"] == "1000.00"


def test_a_parent_with_a_login_gets_the_reminder(admin_client, school, owing):
    from django.contrib.auth import get_user_model

    from apps.communication.models import CommunicationNotification
    parent = get_user_model().objects.create_user(username="sita", password="x", school=school)
    owing.guardian.user = parent
    owing.guardian.save()
    reply = admin_client.post(f"{URL}send-reminder/", {"student_ids": [owing.pk], "message": "Please pay"}, format="json")
    assert (reply.data["sent"], reply.data["not_reached"]) == (1, [])
    assert CommunicationNotification.objects.filter(recipient=parent, body="Please pay").count() == 1
    (row,) = admin_client.get(f"{URL}by-class/").data[0]["students"]
    assert (row["has_login"], row["last_reminder"]) == (True, school_today().isoformat())
