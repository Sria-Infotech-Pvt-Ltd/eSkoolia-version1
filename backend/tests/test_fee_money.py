"""Every rupee: whatever happens to a fee, all the places that show it agree."""
from datetime import date, datetime, timedelta
from decimal import Decimal
from io import StringIO

import pytest
from django.core.management import call_command
from django.utils import timezone
from rest_framework.test import APIClient

from apps.access_control.models import Permission, Role, UserRole
from apps.core.models import AcademicYear
from apps.fees.models import AuditEvent, FeeAssignment, FeeSchedule, FeesGroup, FeesType, LedgerEntry, Payment, TermSettings
from apps.fees.services import FeeService, paid_between, schedule_total
from apps.students.models import Guardian, Student
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
D = Decimal


@pytest.fixture
def money(django_user_model):
    school = School.objects.create(name="Money School", code="MONEY")
    start = date.today() - timedelta(days=200)
    year = AcademicYear.objects.create(school=school, name="2026-27", start_date=start, end_date=start + timedelta(days=364), is_current=True)
    admin = django_user_model.objects.create_user(username="money", password="x12345678", school=school, is_school_admin=True)
    parent = django_user_model.objects.create_user(username="money_parent", password="x12345678", school=school)
    UserRole.objects.create(user=parent, role=Role.objects.create(school=school, name="Parent", portal_type="parent"))
    guardian = Guardian.objects.create(school=school, full_name="Asha Rao", relation="Mother", phone="9876543210", user=parent)
    student = Student.objects.create(
        school=school, admission_no="M1", first_name="Meera", last_name="Rao", gender="female", academic_year=year, guardian=guardian,
        date_of_birth=date(2020, 5, 1),
    )
    group = FeesGroup.objects.create(academic_year=year, name="Day Scholar", created_by=admin)
    kind = FeesType.objects.create(academic_year=year, fees_group=group, gl_code="4001-TUITION", name="Tuition Fee", amount=40000, created_by=admin)
    client = APIClient()
    client.force_authenticate(admin)
    return {"school": school, "year": year, "admin": admin, "parent": parent, "student": student, "group": group, "kind": kind, "client": client}


def assign(money, **extra):
    body = {
        "academic_year": money["year"].pk, "student": money["student"].pk, "fees_type": money["kind"].pk,
        "due_date": str(date.today() - timedelta(days=30)), "amount": "40000.00", "discount_amount": "0.00", "concession_amount": "2000.00", **extra,
    }
    return money["client"].post("/api/v1/fees/assignments/", body, format="json")


def pay(money, fee, amount, method="cash", ref="", **extra):
    body = {"assignment": fee, "amount_paid": amount, "method": method, "transaction_reference": ref,
            "paid_at": (timezone.now() + timedelta(hours=5, minutes=30)).strftime("%Y-%m-%dT%H:%M:%S"), **extra}
    return money["client"].post("/api/v1/fees/payments/", body, format="json")


def move(money, payment, status, reason=""):
    return money["client"].post(f"/api/v1/fees/payments/{payment}/transition/", {"status": status, "reason": reason}, format="json")


def everywhere(money):
    """The amount this student owes, from every place that shows it."""
    client, student = money["client"], money["student"]
    parent = APIClient()
    parent.force_authenticate(money["parent"])
    rows = client.get("/api/v1/fees/assignments/", {"student": student.pk}).data
    rows = rows["results"] if isinstance(rows, dict) else rows
    summary = client.get("/api/v1/fees/assignments/summary/").data
    child = parent.get("/api/v1/parent/fees/", {"child_id": student.pk}).data
    out = StringIO()
    call_command("audit_fees", stdout=out)
    assert "Every rupee matches" in out.getvalue(), out.getvalue()
    return {
        "ledger": FeeService.student_balance(student=student),
        "fees list": sum((D(r["net_due"]) for r in rows), D(0)),
        "fees home": D(summary["total_due"]),
        "parent": D(str(child["summary"]["total_due"])),
        "overdue": D(client.get("/api/v1/fees/dues/summary/").data["total_overdue_amount"]),
    }


def test_every_place_agrees_from_assignment_to_reversal(money):
    def owed(amount):
        seen = everywhere(money)
        assert set(seen.values()) == {D(amount)}, seen

    fee = assign(money).data["id"]
    owed("38000")
    assert assign(money, concession_amount="0.00", discount_amount="500.55").status_code == 200  # the same fee, changed
    owed("39499.45")
    url = f"/api/v1/fees/assignments/{fee}/"
    assert money["client"].patch(url, {"amount": "30000.00", "reason": "Agreed with parent"}, format="json").status_code == 200
    owed("29499.45")

    assert pay(money, fee, "10000.45").status_code == 201
    owed("19499")
    cheque = pay(money, fee, "9000", "cheque", "123456").data
    assert cheque["status"] == "pending_clearance"
    owed("19499")  # not money yet
    assert pay(money, fee, "19499").status_code == 400  # but it cannot be taken twice
    assert move(money, cheque["id"], "posted").status_code == 200
    owed("10499")
    assert move(money, cheque["id"], "reversed").status_code == 400  # a reason is needed
    assert move(money, cheque["id"], "reversed", "Bank returned it").status_code == 200
    owed("19499")
    assert move(money, cheque["id"], "reversed", "again").status_code == 400
    owed("19499")

    bounced = pay(money, fee, "5000", "cheque", "123457").data["id"]
    assert money["client"].delete(f"/api/v1/fees/payments/{bounced}/", {"reason": "Bounced"}, format="json").status_code == 204
    assert Payment.objects.get(pk=bounced).status == "bounced"
    owed("19499")
    assert pay(money, fee, "19499").status_code == 201
    owed("0")
    assert Payment.objects.count() == 4 and AuditEvent.objects.filter(event_type__startswith="payment").count() == 7


def test_fee_cannot_go_below_what_is_paid_and_history_says_who_changed_what(money):
    fee = assign(money).data["id"]
    pay(money, fee, "20000")
    url = f"/api/v1/fees/assignments/{fee}/"
    refused = money["client"].patch(url, {"amount": "21000.00"}, format="json")
    assert refused.status_code == 400 and "20,000.00 is already paid" in str(refused.data)
    assert money["client"].delete(url).status_code == 400
    assert money["client"].patch(url, {"amount": "35000.00", "reason": "Sibling"}, format="json").status_code == 200
    event = AuditEvent.objects.filter(event_type="fee.updated").get()
    assert event.user == money["admin"] and "Rs. 40,000.00 to Rs. 35,000.00" in event.reason and "Sibling" in event.reason
    money["client"].patch(url, {"amount": "35000.00"}, format="json")
    assert AuditEvent.objects.filter(event_type="fee.updated").count() == 1  # nothing changed, nothing logged


def test_removing_an_unpaid_fee_keeps_the_ledger_history(money):
    fee = assign(money).data["id"]
    assert money["client"].delete(f"/api/v1/fees/assignments/{fee}/").status_code == 204
    assert set(everywhere(money).values()) == {D(0)}
    assert LedgerEntry.objects.count() == 3 and AuditEvent.objects.filter(event_type="fee.removed").exists()


def test_reference_date_and_repeat_checks(money):
    fee = assign(money).data["id"]
    assert "cheque number" in str(pay(money, fee, "100", "cheque").data)
    assert pay(money, fee, "100", "online", "UPI1").status_code == 201
    assert "already recorded" in str(pay(money, fee, "100", "online", "upi1").data)
    assert "future" in str(pay(money, fee, "100", paid_at=str(date.today() + timedelta(days=3)) + "T10:00:00").data)


def test_payment_time_is_indian_time(money):
    fee = assign(money).data["id"]
    day = date.today() - timedelta(days=10)
    saved = pay(money, fee, "100", paid_at=f"{day}T23:30:00")
    assert saved.status_code == 201 and saved.data["paid_at"].startswith(f"{day}T23:30:00")
    assert Payment.objects.filter(paid_between(day, day)).count() == 1
    assert Payment.objects.filter(paid_between(day + timedelta(days=1), None)).count() == 0
    early = pay(money, fee, "100", paid_at=f"{day}T00:10:00")
    assert early.status_code == 201 and Payment.objects.filter(paid_between(day, day)).count() == 2


def test_audit_finds_and_corrects_old_differences(money):
    fee = assign(money).data["id"]
    FeeAssignment.objects.filter(pk=fee).update(amount=30000)  # how edits used to be saved
    out = StringIO()
    call_command("audit_fees", stdout=out)
    assert "1 difference(s) found" in out.getvalue()
    call_command("audit_fees", "--fix", stdout=StringIO())
    assert set(everywhere(money).values()) == {D(28000)}


def test_new_year_copies_fees_and_carries_dues_once(money):
    client = money["client"]
    FeeSchedule.objects.create(
        academic_year=money["year"], fee_group=money["group"], fee_type=money["kind"], amount=40000, collection_frequency="term_wise",
        due_date=money["year"].start_date, created_by=money["admin"],
        term_breakdown=[{"amount": "13333.33", "due_date": str(money["year"].start_date)}, {"amount": "26666.67"}],
    )
    fee = assign(money).data["id"]
    pay(money, fee, "8000")
    resolve = {"student_ids": [money["student"].pk], "resolution": "carry"}
    assert "Create the next academic year first" in str(client.post("/api/v1/fees/year-end/resolve/", resolve, format="json").data)

    new = client.post("/api/v1/fees/year-end/rollover/", {
        "next_year_name": "2027-28", "rollover_date": str(money["year"].end_date + timedelta(days=1)),
        "group_ids": [money["group"].pk], "amounts": {money["kind"].pk: "44000"},
    }, format="json")
    assert new.status_code == 201, new.data
    schedule = FeeSchedule.objects.get(academic_year__name="2027-28")
    assert (schedule.fee_type.name, schedule.fee_type.gl_code, schedule.amount) == ("Tuition Fee", "4001-TUITION", D(44000))
    assert [t["amount"] for t in schedule.term_breakdown] == ["14666.66", "29333.34"]

    carried = client.post("/api/v1/fees/year-end/resolve/", resolve, format="json")
    assert "30,000.00 carried forward for 1 student" in str(carried.data), carried.data
    assert client.post("/api/v1/fees/year-end/resolve/", resolve, format="json").status_code == 400  # not twice
    seen = everywhere(money)
    seen.pop("overdue")  # not due until the new year starts
    assert set(seen.values()) == {D(30000)}, seen

    writeoff = {**resolve, "resolution": "writeoff"}
    client.post("/api/v1/fees/year-end/resolve/", writeoff, format="json")
    assert FeeService.student_balance(student=money["student"]) == D(30000)  # not due yet, so not given up
    FeeAssignment.objects.update(due_date=date.today() - timedelta(days=1))
    assert "30,000.00 waived" in str(client.post("/api/v1/fees/year-end/resolve/", writeoff, format="json").data)
    assert set(everywhere(money).values()) == {D(0)}


def test_only_people_with_the_right_can_touch_money(money, django_user_model):
    fee = assign(money).data["id"]
    paid = pay(money, fee, "500").data["id"]
    other_school = School.objects.create(name="Other", code="OTHER")
    stranger = django_user_model.objects.create_user(username="stranger", password="x12345678", school=other_school, is_school_admin=True)
    cashier = django_user_model.objects.create_user(username="cashier", password="x12345678", school=money["school"])
    role = Role.objects.create(school=money["school"], name="Counter")
    for code in ("fees.fees_collection.view", "fees.fees_collection.add"):
        role.role_permissions.create(permission=Permission.objects.get_or_create(code=code, defaults={"name": code, "module": "fees"})[0])
    UserRole.objects.create(user=cashier, role=role)

    outside, counter = APIClient(), APIClient()
    outside.force_authenticate(stranger)
    counter.force_authenticate(cashier)
    body = {"assignment": fee, "amount_paid": "100", "method": "cash", "paid_at": timezone.now().isoformat()}
    assert outside.post("/api/v1/fees/payments/", body, format="json").status_code == 400
    assert outside.post(f"/api/v1/fees/payments/{paid}/transition/", {"status": "reversed", "reason": "x"}, format="json").status_code == 404
    assert outside.patch(f"/api/v1/fees/assignments/{fee}/", {"amount": "1"}, format="json").status_code == 404
    assert outside.post("/api/v1/fees/year-end/resolve/", {"student_ids": [money["student"].pk], "resolution": "writeoff"}, format="json").status_code == 400
    assert counter.post("/api/v1/fees/payments/", body, format="json").status_code == 201
    for call in (
        counter.post(f"/api/v1/fees/payments/{paid}/transition/", {"status": "reversed", "reason": "x"}, format="json"),
        counter.patch(f"/api/v1/fees/assignments/{fee}/", {"amount": "600"}, format="json"),
        counter.delete(f"/api/v1/fees/assignments/{fee}/"),
        counter.post("/api/v1/fees/year-end/resolve/", {"student_ids": [money["student"].pk], "resolution": "writeoff"}, format="json"),
    ):
        assert call.status_code == 403


def test_the_same_payment_sent_twice_is_saved_once(money):
    """A double click, or a retry after a slow connection, must not take the money twice."""
    fee = assign(money).data["id"]
    at = (timezone.now() + timedelta(hours=5, minutes=30)).strftime("%Y-%m-%dT%H:%M:00")
    first = pay(money, fee, "500.00", paid_at=at)
    assert first.status_code == 201
    again = pay(money, fee, "500.00", paid_at=at)
    assert again.status_code == 400 and f"PMT-{first.data['id']}" in str(again.data)
    assert Payment.objects.count() == 1

    assert pay(money, fee, "250.00", paid_at=at).status_code == 201, "another amount is another payment"
    assert move(money, first.data["id"], "reversed", "Wrong child").status_code == 200
    assert pay(money, fee, "500.00", paid_at=at).status_code == 201, "a payment taken back may be entered again"
    everywhere(money)


def test_a_fee_is_charged_in_the_schedules_instalments(money):
    """A term-wise or monthly fee gets one charge per term with its own due date, never the whole year at once."""
    start = money["year"].start_date
    dates = [str(start + timedelta(days=30 * n)) for n in range(3)]
    schedule = FeeSchedule.objects.create(
        academic_year=money["year"], fee_group=money["group"], fee_type=money["kind"], amount=40000, collection_frequency="term_wise",
        due_date=start, created_by=money["admin"], term_breakdown=[{"amount": "10000", "due_date": day} for day in dates],
    )
    assert schedule_total(schedule) == D(30000), "the terms decide, not the amount beside them"

    made = assign(money, amount="1000.00", concession_amount="100.00", due_date=str(start), by_schedule=True)
    assert made.status_code == 201 and made.data["instalments"] == 3
    rows = list(FeeAssignment.objects.order_by("due_date").values_list("amount", "concession_amount", "due_date"))
    assert [(str(amount), str(off)) for amount, off, _day in rows] == [("333.33", "33.33"), ("333.33", "33.33"), ("333.34", "33.34")]
    assert [str(day) for _amount, _off, day in rows] == dates
    everywhere(money)

    again = assign(money, amount="1000.00", concession_amount="100.00", due_date=str(start), by_schedule=True)
    assert again.status_code == 400 and FeeAssignment.objects.count() == 3, "a second click changes nothing"


def test_a_fee_paid_at_once_stays_one_charge(money):
    FeeSchedule.objects.create(
        academic_year=money["year"], fee_group=money["group"], fee_type=money["kind"], amount=40000, collection_frequency="yearly",
        due_date=money["year"].start_date, created_by=money["admin"], term_breakdown=[],
    )
    assert assign(money, by_schedule=True).data["instalments"] == 1
    assert FeeAssignment.objects.get().amount == D(40000)


def test_a_fee_group_or_year_in_use_is_kept_with_a_plain_reason(money):
    fee = assign(money).data["id"]
    assert pay(money, fee, "100.00").status_code == 201
    group = money["client"].delete(f"/api/v1/fees/groups/{money['group'].pk}/")
    assert group.status_code == 400 and "Day Scholar cannot be deleted because its fees are already given to 1 student." in group.data["message"]
    year = money["client"].delete(f"/api/v1/core/academic-years/{money['year'].pk}/")
    assert year.status_code == 400 and "cannot be deleted because it is in use" in str(year.data)
    assert Payment.objects.count() == 1 and FeesType.objects.filter(pk=money["kind"].pk).exists()


def test_a_payment_says_what_it_was_for(money):
    """The fee and its term are saved with the payment, shown everywhere, and stay as they were when the fee is renamed."""
    kind, year, client = money["kind"], money["year"], money["client"]
    kind.default_structure = "term_wise"
    kind.save()
    due = year.start_date + timedelta(days=20)
    TermSettings.objects.create(
        academic_year=year, term_number=1, term_name="Term 1", start_date=year.start_date,
        end_date=year.start_date + timedelta(days=100), default_due_date=due, created_by=money["admin"],
    )
    fee = assign(money, amount="1000.00", concession_amount="0.00", due_date=due.isoformat()).data["id"]
    label = f"{kind.name} (Term 1)"
    assert client.get("/api/v1/fees/assignments/").data["results"][0]["fee_label"] == label

    first = pay(money, fee, "400.00", note="Rest on Monday", paid_for="Something else").data
    rest = pay(money, fee, "600.00").data
    assert (first["paid_for"], first["note"]) == (f"{label}, part payment", "Rest on Monday")
    assert rest["paid_for"] == f"{label}, balance payment"
    assert label in LedgerEntry.objects.get(payment_id=rest["id"]).notes

    kind.name = "Renamed Fee"
    kind.save()
    assert {p["paid_for"] for p in client.get("/api/v1/fees/payments/").data["results"]} == {first["paid_for"], rest["paid_for"]}

    parent = APIClient()
    parent.force_authenticate(money["parent"])
    seen = parent.get(f"/api/v1/parent/fees/?child_id={money['student'].pk}").data["payments"]
    assert [(p["paid_for"], p["amount"], "note" in p) for p in seen] == [(rest["paid_for"], 600.0, False), (first["paid_for"], 400.0, False)]

    back = move(money, rest["id"], "reversed", "Paid twice").data
    assert back["note"] == "Reversed: Paid twice" and back["paid_for"] == rest["paid_for"]


@pytest.mark.parametrize("name, structure, expected", [
    ("Bus Fee", "monthly", "Bus Fee (December 2026)"),
    ("Annual Fee", "yearly", "Annual Fee (2026-27)"),
    ("Tuition Fee", "term_wise", "Tuition Fee (December 2026)"),
    ("Term 2 Tuition", "term_wise", "Term 2 Tuition"),
    ("Bus Fee December 2026", "monthly", "Bus Fee December 2026"),
    ("Picnic", "custom", "Picnic (due 14 December 2026)"),
])
def test_a_fee_is_named_with_its_month_term_or_year(name, structure, expected):
    from apps.fees.naming import fee_period, with_period

    assert with_period(name, fee_period(structure, date(2026, 12, 14), "2026-27", [])) == expected
