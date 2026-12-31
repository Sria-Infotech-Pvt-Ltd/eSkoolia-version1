"""The money between eSkoolia and its schools, and the messages between them: amounts, numbers, receipts and who may see what."""
import io
from datetime import timedelta
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from django.core import mail
from django.utils import timezone
from PIL import Image
from pypdf import PdfReader
from rest_framework.test import APIClient

from apps.communication.models import CommunicationNotification
from apps.tenancy import billing
from apps.tenancy.models import PlatformBilling, School, SchoolTenant, SubscriptionPlan, SuperAdminInvoice, SuperAdminInvoicePayment, SupportMessage

pytestmark = pytest.mark.django_db
SA, MINE = "/api/super-admin", "/api/v1/tenancy"
TODAY = timezone.localdate()


def client_of(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


def account(name, school=None, **more):
    return get_user_model().objects.create_user(username=name, password="x", email=f"{name}@example.com", school=school, **more)


def make_school(name, state="36", **more):
    school = School.objects.create(name=name, code=name.upper().replace(" ", "_"), subdomain=name.lower().replace(" ", "-"))
    tenant = SchoolTenant.objects.create(
        tenant_id=f"TNT_{school.pk:08d}", name=name, subdomain_url=school.subdomain, schema_name=f"school_{school.pk}", school=school, plan="standard", status="active", state=state,
        campus_address="1 School Road", city="Hyderabad", pin_code="500001", school_email="office@example.com", **more)
    return tenant, account(f"admin{school.pk}", school, is_school_admin=True)


@pytest.fixture
def world(db, settings, tmp_path):
    settings.EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
    settings.MEDIA_ROOT = str(tmp_path)
    PlatformBilling.objects.create(pk=1, company_name="eSkoolia Test Ltd", address="5 Office Street\nHyderabad", state="36", gstin="36AABCE1234F1Z5", bank_name="Test Bank", account_number="12345678", upi_id="pay@test")
    SubscriptionPlan.objects.update_or_create(code="standard", defaults={"name": "Standard", "price_inr": 9000, "billing_cycle": "monthly", "default_student_seats": 500, "default_trial_days": 30})

    class World:
        root = client_of(account("root", is_superuser=True, is_staff=True))
        tenant, admin = make_school("First School")
        other, other_admin = make_school("Second School", state="29")

        def invoice(self, tenant=None, price="9000", quantity=1, status="sent", **more):
            return self.root.post(f"{SA}/billing/invoices/", {
                "tenant_id": (tenant or self.tenant).tenant_id, "invoice_date": TODAY, "due_date": TODAY + timedelta(days=15), "status": status,
                "line_items": [{"description": "Standard plan", "quantity": quantity, "unit_price": price}], **more}, format="json")

        def pay(self, invoice, amount, **more):
            return self.root.post(f"{SA}/billing/invoices/{invoice['id']}/payments/", {"amount": amount, "method": "upi", "paid_on": TODAY, **more}, format="json")

    return World()


def words_of(response):
    assert response.status_code == 200, response.content[:300]
    assert response["Content-Type"] == "application/pdf"
    return " ".join(" ".join(page.extract_text() for page in PdfReader(io.BytesIO(response.content)).pages).split())


# ── Invoices ─────────────────────────────────────────────────────────────────

def test_the_server_works_out_the_invoice(world):
    made = world.invoice(price="9000.55", quantity=3, tax_breakdown={"grand_total": 1}, seller_name="Someone else", invoice_number="MINE-1")
    assert made.status_code == 201, made.content
    invoice, tax = made.json(), made.json()["tax_breakdown"]
    assert invoice["invoice_number"] == f"ESK/{billing.financial_year(TODAY)}/0001" and len(invoice["invoice_number"]) <= 16
    assert (tax["subtotal"], tax["cgst"], tax["sgst"], tax["igst"], tax["grand_total"]) == (27001.65, 2430.15, 2430.15, 0, 31861.95)
    assert invoice["seller_name"] == "eSkoolia Test Ltd" and float(invoice["due_amount"]) == 31861.95
    assert "1 School Road" in invoice["buyer_address"]
    other = world.invoice(world.other).json()
    assert other["invoice_number"].endswith("/0002") and other["tax_breakdown"]["igst"] == 1620 and other["tax_breakdown"]["cgst"] == 0


def test_no_gst_when_eskoolia_is_not_registered_and_the_saved_rate_is_kept(world):
    assert world.root.patch(f"{SA}/policies/", {"gst.rate_percent": 12}, format="json").status_code == 200
    world.root.get(f"{SA}/policies/")
    assert world.invoice().json()["tax_breakdown"]["total_tax"] == 1080
    assert world.root.patch(f"{SA}/policies/", {"gst.rate_percent": "lots"}, format="json").status_code == 400
    PlatformBilling.objects.update(gst_registered=False, gstin="")
    invoice = world.invoice(force=True).json()
    assert invoice["tax_breakdown"]["grand_total"] == 9000
    assert "TAX INVOICE" not in words_of(world.root.get(f"{SA}/billing/invoices/{invoice['id']}/pdf/"))


def test_under_reverse_charge_the_tax_is_not_in_the_total(world):
    tax = world.invoice(reverse_charge=True).json()["tax_breakdown"]
    assert tax["total_tax"] == 1620 and tax["grand_total"] == 9000


def test_an_invoice_is_not_sent_without_the_company_details_or_the_state(world):
    SchoolTenant.objects.filter(pk=world.tenant.pk).update(state="")
    assert "state of First School" in world.invoice().json()["detail"]
    PlatformBilling.objects.update(company_name="", gstin="")
    refused = world.invoice(world.other)
    assert refused.status_code == 400 and "company name" in refused.json()["detail"] and "GSTIN" in refused.json()["detail"]
    assert not SuperAdminInvoice.objects.exists()
    draft = world.invoice(world.other, status="draft")
    assert draft.status_code == 201 and world.root.post(f"{SA}/billing/invoices/{draft.json()['id']}/send/").status_code == 400
    PlatformBilling.objects.update(company_name="New Name Ltd", gstin="36AABCE1234F1Z5")
    sent = world.root.post(f"{SA}/billing/invoices/{draft.json()['id']}/send/").json()
    assert sent["status"] == "sent" and sent["seller_name"] == "New Name Ltd"


def test_the_same_period_is_not_invoiced_twice_by_mistake(world):
    period = {"period_start": TODAY, "period_end": TODAY + timedelta(days=30)}
    assert world.invoice(**period).status_code == 201
    clash = world.invoice(**period)
    assert clash.status_code == 409 and clash.json()["code"] == "duplicate_invoice"
    assert world.invoice(**period, force=True).status_code == 201
    assert world.invoice(world.other, **period).status_code == 201


@pytest.mark.parametrize("wrong", [
    {"price": "-5"}, {"price": "0"}, {"quantity": -1}, {"due_date": str(TODAY - timedelta(days=1))}, {"status": "paid"}, {"line_items": []}, {"tenant_id": "TNT_NOBODY"}, {"period_start": str(TODAY)}])
def test_wrong_invoices_are_refused(world, wrong):
    assert world.invoice(**wrong).status_code == 400
    assert not SuperAdminInvoice.objects.exists()


def test_a_draft_can_be_corrected_and_a_sent_invoice_cannot(world):
    draft = world.invoice(status="draft").json()
    address = f"{SA}/billing/invoices/{draft['id']}/"
    lines = [{"description": "Standard plan", "quantity": 2, "unit_price": "1000"}]
    fixed = world.root.patch(address, {"line_items": lines, "period_start": TODAY, "period_end": TODAY + timedelta(days=30)}, format="json")
    assert fixed.status_code == 200, fixed.content
    assert fixed.json()["tax_breakdown"]["grand_total"] == 2360 and float(fixed.json()["due_amount"]) == 2360 and fixed.json()["invoice_number"] == draft["invoice_number"]
    assert world.root.patch(address, {"period_start": TODAY, "period_end": TODAY - timedelta(days=1)}, format="json").status_code == 400
    assert world.root.post(f"{address}send/").status_code == 200
    assert world.root.patch(address, {"line_items": lines}, format="json").status_code == 400
    assert world.root.patch(address, {"notes": "Thank you"}, format="json").status_code == 200


def test_students_are_counted_for_a_school_without_its_own_schema(world):
    from apps.students.models import Student

    SchoolTenant.objects.filter(pk=world.tenant.pk).update(schema_name="")
    for number in (1, 2):
        Student.objects.create(school=world.tenant.school, first_name=f"Child {number}", admission_no=f"A{number}", status="active", gender="male", date_of_birth="2015-01-01")
    assert world.root.get(f"{SA}/dashboard/").json()["activeStudents"] == 2
    shown = {s["tenant_id"]: s["students"] for s in world.root.get(f"{SA}/schools/").json()["results"]}
    assert shown == {world.tenant.tenant_id: 2, world.other.tenant_id: 0}


def test_a_school_type_the_school_wrote_itself_does_not_block_the_super_user(world):
    SchoolTenant.objects.filter(pk=world.tenant.pk).update(school_type="Forest school")
    address = f"{SA}/schools/{world.tenant.tenant_id}/"
    assert world.root.patch(address, {"school_type": "Forest school", "city": "Warangal"}, format="json").status_code == 200
    assert world.root.patch(address, {"school_type": "Another kind"}, format="json").status_code == 400


def test_status_follows_the_money_and_is_never_typed(world):
    invoice = world.invoice().json()
    url = f"{SA}/billing/invoices/{invoice['id']}/"
    for status in ("paid", "overdue", "partially_paid", "draft"):
        assert world.root.patch(url, {"status": status}, format="json").status_code == 400
    assert world.root.patch(url, {"due_date": str(TODAY + timedelta(days=3)), "notes": "Hello"}, format="json").json()["notes"] == "Hello"
    SuperAdminInvoice.objects.update(due_date=TODAY - timedelta(days=4), invoice_date=TODAY - timedelta(days=20))
    late = world.root.get(url).json()
    assert (late["status"], late["days_overdue"]) == ("overdue", 4)
    assert world.root.get(f"{SA}/billing/invoices/?status=overdue").json()["count"] == 1
    assert world.root.get(f"{SA}/billing/invoices/?status=sent").json()["count"] == 0


# ── Payments and receipts ────────────────────────────────────────────────────

def test_part_payments_receipts_and_a_reversal(world):
    invoice = world.invoice().json()  # 10,620
    first = world.pay(invoice, "620", reference_no="UTR1")
    assert first.status_code == 201, first.content
    first = first.json()
    assert first["payment"]["receipt_number"] == f"RCT/{billing.financial_year(TODAY)}/0001" and first["invoice"]["status"] == "partially_paid"
    assert "Only Rs. 10,000.00 is due" in world.pay(invoice, "10000.01").json()["detail"]
    assert world.pay(invoice, "5", reference_no="utr1").status_code == 400
    assert world.pay(invoice, "5", paid_on=str(TODAY + timedelta(days=1))).status_code == 400
    assert world.pay(invoice, "0").status_code == 400
    second = world.pay(invoice, "10000").json()
    assert second["invoice"]["status"] == "paid" and float(second["invoice"]["due_amount"]) == 0
    assert world.pay(invoice, "1").status_code == 400
    url = f"{SA}/billing/invoices/{invoice['id']}/payments/{second['payment']['id']}/"
    assert world.root.delete(f"{SA}/billing/invoices/{invoice['id']}/").status_code == 400  # money came in
    assert world.root.delete(url, {}, format="json").status_code == 400  # no reason
    back = world.root.delete(url, {"reason": "Cheque bounced"}, format="json").json()
    assert back["status"] == "partially_paid" and float(back["due_amount"]) == 10000
    assert SuperAdminInvoicePayment.objects.count() == 2
    assert world.root.delete(url, {"reason": "Again"}, format="json").status_code == 400
    words = words_of(world.root.get(f"{url}pdf/"))
    assert "Cheque bounced" in words and "REVERSED" in words
    receipt = words_of(world.root.get(f"{SA}/billing/invoices/{invoice['id']}/payments/{first['payment']['id']}/pdf/"))
    assert "PAYMENT RECEIPT" in receipt and "Six Hundred Twenty Only" in receipt and "10,000.00" in receipt and "UTR1" in receipt


def test_mark_paid_records_a_payment_with_a_receipt(world):
    invoice = world.invoice().json()
    paid = world.root.post(f"{SA}/billing/invoices/{invoice['id']}/mark-paid/", {"method": "bank_transfer", "reference_no": "N1"}, format="json").json()
    assert paid["status"] == "paid" and len(paid["payments"]) == 1 and paid["payments"][0]["receipt_number"]
    assert Decimal(paid["paid_amount"]) == Decimal("10620")


def test_a_cancelled_invoice_keeps_its_number_and_takes_no_money(world):
    invoice = world.invoice().json()
    gone = world.root.delete(f"{SA}/billing/invoices/{invoice['id']}/", {"reason": "Wrong plan"}, format="json").json()
    assert gone["status"] == "cancelled" and gone["cancel_reason"] == "Wrong plan"
    assert world.pay(invoice, "5").status_code == 400
    assert world.invoice().json()["invoice_number"].endswith("/0002")
    assert world.root.get(f"{SA}/billing/mrr/").json()["outstanding_count"] == 1


# ── Papers, format, telling the school ───────────────────────────────────────

@pytest.mark.parametrize("template", ["modern", "classic", "compact"])
def test_the_invoice_pdf_in_every_format(world, template):
    PlatformBilling.objects.update(template=template, terms="Pay within 15 days < please", footer_note="Thank you", signatory_name="A Person")
    invoice = world.invoice().json()
    response = world.root.get(f"{SA}/billing/invoices/{invoice['id']}/pdf/")
    assert response["Content-Disposition"].startswith("attachment")
    words = words_of(response)
    for part in ("TAX INVOICE", invoice["invoice_number"], "First School", "36AABCE1234F1Z5", "36 - Telangana", "CGST @ 9%", "10,620.00", "Ten Thousand Six Hundred Twenty Only", "Test Bank", "< please", "Thank you", "A Person"):
        assert part in words, part
    assert "\u25a0" not in words
    assert world.root.get(f"{SA}/billing/invoices/{invoice['id']}/pdf/?show=1")["Content-Disposition"].startswith("inline")


def test_saving_the_format_logo_and_preview(world):
    url = f"{SA}/billing/format/"
    assert world.root.patch(url, {"template": "classic", "accent_color": "#112233", "invoice_prefix": "abc"}, format="json").json()["invoice_prefix"] == "ABC"
    for wrong in ({"gstin": "36AABCE1234F1ZS1"}, {"gstin": "27AABCE1234F1Z5"}, {"state": "Mars"}, {"accent_color": "red"}, {"invoice_prefix": "TOOLONG"}, {"receipt_prefix": "ABC"}, {"ifsc": "X"}, {"upi_id": "nobank"}, {"template": "fancy"}):
        assert world.root.patch(url, wrong, format="json").status_code == 400, wrong
    picture = io.BytesIO()
    Image.new("RGB", (400, 100), "red").save(picture, "PNG")
    picture.seek(0); picture.name = "logo.png"
    logo = world.root.post(f"{url}logo/", {"logo": picture}, format="multipart").json()["logo_url"]
    assert logo.startswith("/media/platform/")
    assert world.root.get(logo).status_code in (200, 403)  # the media view reads the token itself, see its own tests
    svg = io.BytesIO(b"<svg xmlns='http://www.w3.org/2000/svg'/>"); svg.name = "logo.png"
    assert world.root.post(f"{url}logo/", {"logo": svg}, format="multipart").status_code == 400
    assert "Typed Name Ltd" in words_of(world.root.post(f"{url}preview/", {"company_name": "Typed Name Ltd"}, format="json"))
    assert "PAYMENT RECEIPT" in words_of(world.root.post(f"{url}preview/?kind=receipt", {"template": "compact"}, format="json"))
    assert PlatformBilling.objects.get().company_name == "eSkoolia Test Ltd" and not SuperAdminInvoice.objects.exists()


def test_sending_tells_the_school_and_says_the_truth(world):
    account("teacher1", world.tenant.school)
    sent = world.invoice().json()
    assert sent["delivery"]["told"] == 1 and "office@example.com" in sent["delivery"]["emailed"]
    assert [a[0].endswith(".pdf") for a in mail.outbox[0].attachments] == [True]
    assert list(CommunicationNotification.objects.values_list("recipient", flat=True)) == [world.admin.pk]
    SchoolTenant.objects.filter(pk=world.tenant.pk).update(school_email="", principal_email="")
    get_user_model().objects.filter(pk=world.admin.pk).update(email="admin@first-school.eskoolia.com")
    SuperAdminInvoice.objects.update(buyer_email="")
    told = world.root.post(f"{SA}/billing/invoices/{sent['id']}/reminder/").json()["delivery"]
    assert told["emailed"] == [] and "No email address" in told["email_error"] and told["told"] == 1
    world.pay(sent, "10620")
    assert world.root.post(f"{SA}/billing/invoices/{sent['id']}/reminder/").status_code == 400


# ── Figures ──────────────────────────────────────────────────────────────────

def test_figures_due_list_and_dashboard(world):
    period = {"period_start": TODAY, "period_end": billing.add_months(TODAY, 12) - timedelta(days=1)}
    yearly = world.invoice(price="120000", **period).json()  # 141,600
    late = world.invoice(world.other).json()  # 10,620, no period
    SuperAdminInvoice.objects.filter(pk=late["id"]).update(invoice_date=TODAY - timedelta(days=40), due_date=TODAY - timedelta(days=10))
    world.invoice(world.other, status="draft", force=True)
    world.pay(yearly, "70800")
    figures = world.root.get(f"{SA}/billing/mrr/").json()
    assert figures["current_mrr"] == 10000 and figures["gst_collected"] == 10800
    assert (figures["outstanding_amount"], figures["at_risk_amount"], figures["overdue_count"]) == (81420, 10620, 1)
    due = world.root.get(f"{SA}/billing/due/").json()
    assert [(row["school_name"], row["level"], row["days_overdue"]) for row in due["owing"]] == [("Second School", "overdue", 10), ("First School", "later", 0)]
    assert [row["school_name"] for row in due["renewals"]] == ["Second School"]
    board = world.root.get(f"{SA}/dashboard/").json()
    assert board["mrr"]["current"] == 10000 and board["overdueCount"] == 1
    assert next(p for p in board["planBreakdown"] if p["plan"] == "Standard")["mrr"] == 10000
    schools = {row["name"]: row for row in world.root.get(f"{SA}/schools/").json()["results"]}
    assert schools["Second School"]["overdue_amount"] == 10620 and schools["First School"]["overdue_amount"] == 0
    assert world.root.get(f"{SA}/schools/?health_flag=billing_overdue").json()["count"] == 1
    sheet = world.root.get(f"{SA}/billing/export/gstr1/")
    import openpyxl
    book = openpyxl.load_workbook(io.BytesIO(sheet.content))
    rows = list(book["GSTR-1 Report"].values)
    assert len(rows) == 3 and "36-Telangana" in {row[4] for row in rows[1:]}


def test_the_suggested_invoice_follows_the_plan_and_what_is_paid_for(world):
    SchoolTenant.objects.filter(pk=world.tenant.pk).update(billing_cycle="quarterly", trial_ends_at=TODAY + timedelta(days=4))
    url = f"{SA}/billing/invoices/suggestion/?tenant_id={world.tenant.tenant_id}"
    first = world.root.get(url).json()
    assert first["line"]["quantity"] == 3 and first["line"]["unit_price"] == 9000 and first["same_state"] is True
    assert first["period_start"] == str(TODAY + timedelta(days=5))
    world.invoice(period_start=first["period_start"], period_end=first["period_end"])
    assert world.root.get(url).json()["period_start"] == str(billing.add_months(TODAY + timedelta(days=5), 3))


# ── The school's side ────────────────────────────────────────────────────────

def test_only_the_schools_admin_sees_its_plan_and_only_its_own(world):
    mine, theirs, draft = world.invoice().json(), world.invoice(world.other).json(), world.invoice(status="draft", force=True).json()
    receipt = world.pay(theirs, "10620").json()["payment"]
    page = client_of(world.admin).get(f"{MINE}/my-plan/")
    assert page.status_code == 200, page.content
    page = page.json()
    assert [row["id"] for row in page["invoices"]] == [mine["id"]] and page["receipts"] == []
    assert page["plan"]["name"] == "Standard" and page["plan"]["price_with_gst"] == 10620 and page["outstanding"] == 10620
    assert page["limits"][0] == {"name": "Students", "used": 0, "limit": 500} and page["next_due"]["upi_link"].startswith("upi://pay?pa=pay@test")
    client = client_of(world.admin)
    assert "First School" in words_of(client.get(f"{MINE}/my-plan/invoices/{mine['id']}/pdf/"))
    for hidden in (f"invoices/{theirs['id']}", f"invoices/{draft['id']}", f"receipts/{receipt['id']}"):
        assert client.get(f"{MINE}/my-plan/{hidden}/pdf/").status_code == 404
    assert client_of(world.other_admin).get(f"{MINE}/my-plan/receipts/{receipt['id']}/pdf/").status_code == 200
    for person in (account("teacher2", world.tenant.school), get_user_model().objects.get(username="root"), account("nobody", is_school_admin=True)):
        for path in ("my-plan/", "my-plan/notice/", f"my-plan/invoices/{mine['id']}/pdf/", "connect/", "connect/unread/"):
            assert client_of(person).get(f"{MINE}/{path}").status_code == 403
    assert APIClient().get(f"{MINE}/my-plan/").status_code == 401
    for path in ("billing/invoices/", "billing/format/", "billing/due/", "support/", "support/unread/", f"billing/invoices/{mine['id']}/pdf/"):
        assert client.get(f"{SA}/{path}").status_code == 403


def test_the_notice_on_the_home_page(world):
    client, url = client_of(world.admin), f"{MINE}/my-plan/notice/"
    assert client.get(url).json()["notice"] is None
    world.invoice()
    assert client.get(url).json()["notice"] is None  # 15 days to go
    SuperAdminInvoice.objects.update(due_date=TODAY + timedelta(days=2))
    assert {**client.get(url).json()["notice"]}.items() >= {"level": "due", "amount": 10620, "days": 2}.items()
    SuperAdminInvoice.objects.update(due_date=TODAY - timedelta(days=2))
    assert client.get(url).json()["notice"]["level"] == "overdue"
    assert client_of(world.other_admin).get(url).json()["notice"] is None
    SchoolTenant.objects.filter(pk=world.other.pk).update(trial_ends_at=TODAY + timedelta(days=3))
    assert client_of(world.other_admin).get(url).json()["notice"]["level"] == "trial"


# ── Connect with eSkoolia ────────────────────────────────────────────────────

def test_connect_is_between_one_school_and_the_super_user(world):
    first, second = client_of(world.admin), client_of(world.other_admin)
    invoice = world.invoice().json()
    made = first.post(f"{MINE}/connect/", {"subject": "Paid by bank", "category": "billing", "body": "We paid today.", "invoice_id": invoice["id"]}, format="json")
    assert made.status_code == 201, made.content
    thread = made.json()["id"]
    assert made.json()["invoice"]["number"] == invoice["invoice_number"]
    assert second.get(f"{MINE}/connect/").json()["results"] == []
    for call in (second.get(f"{MINE}/connect/{thread}/"), second.post(f"{MINE}/connect/{thread}/", {"body": "x"}, format="json"), second.patch(f"{MINE}/connect/{thread}/", {"status": "closed"}, format="json"), second.post(f"{MINE}/connect/{thread}/read/")):
        assert call.status_code == 404
    assert second.post(f"{MINE}/connect/", {"subject": "a", "body": "b", "invoice_id": invoice["id"]}, format="json").status_code == 400
    assert world.root.get(f"{SA}/support/unread/").json()["unread"] == 1
    row = world.root.get(f"{SA}/support/").json()["results"][0]
    assert row["school_name"] == "First School" and row["unread"] == 1 and row["last"]["from_me"] is False
    seen = world.root.get(f"{SA}/support/{thread}/").json()["messages"]
    assert seen[0]["body"] == "We paid today." and seen[0]["from_me"] is False
    world.root.post(f"{SA}/support/{thread}/read/")
    assert world.root.get(f"{SA}/support/unread/").json()["unread"] == 0


def test_an_answer_rings_only_the_schools_admins_and_opens_the_matter_again(world, django_capture_on_commit_callbacks):
    client = client_of(world.admin)
    account("teacher3", world.tenant.school)
    thread = client.post(f"{MINE}/connect/", {"subject": "Help", "body": "Hello"}, format="json").json()["id"]
    client.patch(f"{MINE}/connect/{thread}/", {"status": "closed"}, format="json")
    with django_capture_on_commit_callbacks(execute=True):
        assert world.root.post(f"{SA}/support/{thread}/", {"body": "Here is the answer"}, format="json").status_code == 201
    bell = CommunicationNotification.objects.get()
    assert bell.recipient_id == world.admin.pk and bell.link_url == f"/connect?thread={thread}"
    now = client.get(f"{MINE}/connect/{thread}/").json()
    assert now["status"] == "open" and now["messages"][-1]["name"] == "eSkoolia" and client.get(f"{MINE}/connect/unread/").json()["unread"] == 1
    client.post(f"{MINE}/connect/{thread}/read/")
    bell.refresh_from_db()
    assert bell.is_read and SupportMessage.objects.filter(from_platform=True, read_at__isnull=True).count() == 0
    for wrong in ({"body": " "}, {"body": "x" * 4001}):
        assert client.post(f"{MINE}/connect/{thread}/", wrong, format="json").status_code == 400


def test_the_super_user_can_write_first(world):
    made = world.root.post(f"{SA}/support/", {"tenant_id": world.other.tenant_id, "subject": "Planned work", "body": "Tonight at 10"}, format="json")
    assert made.status_code == 201
    assert client_of(world.other_admin).get(f"{MINE}/connect/").json()["unread"] == 1
    assert client_of(world.admin).get(f"{MINE}/connect/").json()["results"] == []
    assert world.root.post(f"{SA}/support/", {"tenant_id": "x", "subject": "a", "body": "b"}, format="json").status_code == 400


# ── Adding a school, and what the school then finds ──────────────────────────

def test_everything_typed_when_adding_a_school_is_kept_and_shown_to_the_school(world):
    made = world.root.post(f"{SA}/schools/provision/", {
        "name": "New School", "subdomain_url": "new-school", "plan": "standard", "board": "CBSE", "state": "29", "city": "Bengaluru", "pin_code": "560001", "campus_address": "2 Lake Road", "school_type": "K-12 · Day school",
        "medium_of_instruction": "English", "year_established": 1999, "motto": "Learn", "school_phone": "9800000001", "school_email": "new@example.com", "website": "https://new.example.com", "principal_name": "P Q",
        "brand_color": "#123456", "student_seat_limit": 300, "go_live_date": str(TODAY), "billing_cycle": "annual"}, format="json")
    assert made.status_code == 201, made.content
    tenant = SchoolTenant.objects.get(tenant_id=made.json()["tenant_id"])
    assert tenant.region == "south" and tenant.trial_ends_at == TODAY + timedelta(days=29) and tenant.billing_cycle == "annual" and tenant.student_seat_limit == 300
    admin = client_of(get_user_model().objects.get(username=made.json()["admin_username"]))
    info = admin.get("/api/v1/settings/school-info/").json()
    for key, value in {"school_name": "New School", "city": "Bengaluru", "campus_address": "2 Lake Road", "medium_of_instruction": "English", "year_established": 1999, "motto": "Learn", "school_email": "new@example.com", "principal_name": "P Q", "region": "south"}.items():
        assert info[key] == value, key
    url = f"{SA}/schools/{tenant.tenant_id}/"
    changed = world.root.patch(url, {"name": "Renamed School", "brand_color": "#654321", "trial_days": 10}, format="json").json()
    assert changed["brand_color"] == "#654321" and changed["trial_ends_at"] == str(TODAY + timedelta(days=9))
    tenant.school.refresh_from_db()
    assert tenant.school.name == "Renamed School"
    assert world.root.patch(url, {"brand_color": "blue"}, format="json").status_code == 400


def test_opening_a_school_never_lands_in_another_one(world):
    School.objects.filter(pk=world.other.school_id).update(subdomain="")
    SchoolTenant.objects.filter(pk=world.tenant.pk).update(subdomain_url="")
    answer = world.root.post(f"{SA}/schools/{world.tenant.tenant_id}/impersonate/", {}, format="json")
    assert answer.json()["username"] == world.admin.username
    assert world.root.post(f"{SA}/schools/{world.tenant.tenant_id}/impersonate/", {"username": world.other_admin.username}, format="json").status_code == 404
    assert world.root.post(f"{SA}/schools/{world.tenant.tenant_id}/reset-admin-password/").json()["admin_username"] == world.admin.username


def test_numbers_in_words_and_rupees():
    assert billing.rupees("1234567.5") == "12,34,567.50" and billing.rupees(-999) == "-999.00"
    assert billing.in_words("10620.05") == "Indian Rupees Ten Thousand Six Hundred Twenty and Five Paise Only"
    assert billing.financial_year(TODAY.replace(year=2027, month=3, day=31)) == "26-27"
    assert str(billing.add_months(TODAY.replace(year=2027, month=1, day=31), 1)) == "2027-02-28"


def test_a_school_that_is_overdue_and_suspended_needs_attention_once(world):
    late = {"invoice_date": TODAY - timedelta(days=20), "due_date": TODAY - timedelta(days=5)}
    assert world.invoice(**late).status_code == 201
    flags = lambda: world.root.get(f"{SA}/schools/").json()["health_flags_counts"]
    assert (flags()["billing_overdue"], flags()["attention"]) == (1, 1)
    SchoolTenant.objects.update(status="suspended")
    assert (flags()["billing_overdue"], flags()["attention"]) == (1, 2)


def test_everything_typed_when_a_school_is_added_is_kept(world):
    from apps.core.models import AcademicYear

    typed = {"principal_designation": "Head Teacher", "alternate_contact": "9800000002", "owner_role": "Correspondent", "affiliation_valid_till": "2031-03-31"}
    school = {"name": "Kept School", "subdomain_url": "kept", "state": "29", "board": "CBSE", "plan": "standard"}
    assert world.root.post(f"{SA}/schools/provision/", {**school, "academic_year_start": "2026-06-01", "academic_year_end": "2026-05-31"}, format="json").status_code == 400
    made = world.root.post(f"{SA}/schools/provision/", {**school, **typed, "academic_year_start": "2026-06-01", "academic_year_end": "2027-05-31"}, format="json").json()
    kept = world.root.get(f"{SA}/schools/{made['tenant_id']}/").json()
    assert {key: kept[key] for key in typed} == typed
    year = AcademicYear.objects.get(school_id=made["school_id"])
    assert (year.name, str(year.start_date), str(year.end_date), year.is_current) == ("2026-2027", "2026-06-01", "2027-05-31", True)
    changed = world.root.patch(f"{SA}/schools/{made['tenant_id']}/", {"alternate_contact": "", "affiliation_valid_till": None}, format="json").json()
    assert (changed["alternate_contact"], changed["affiliation_valid_till"], changed["owner_role"]) == ("", None, "Correspondent")


def test_counting_the_people_of_many_schools_takes_no_more_queries(world):
    """The database can be far away, so the dashboard and the school list must not ask once per school."""
    from django.db import connection
    from django.test.utils import CaptureQueriesContext

    from apps.hr.models import Staff
    from apps.students.models import Student

    def look(address):
        with CaptureQueriesContext(connection) as asked:
            answer = world.root.get(f"{SA}/{address}").json()
        return answer, len(asked)

    before = {address: look(address)[1] for address in ("dashboard/", "schools/")}
    made = [make_school(f"Extra School {n}")[0] for n in range(6)]
    for n, status in enumerate(("active", "active", "inactive")):
        Student.objects.create(school=made[0].school, admission_no=f"A{n}", first_name="A", last_name="B", status=status)
    Student.objects.create(school=made[1].school, admission_no="B1", first_name="A", last_name="B", status="active")
    Staff.objects.create(school=made[1].school, staff_no="S1", first_name="S", join_date=TODAY)
    dashboard, asked = look("dashboard/")
    assert asked == before["dashboard/"]
    assert (dashboard["activeStudents"], dashboard["inactiveStudents"], dashboard["totalStaff"]) == (3, 1, 1)
    schools, asked = look("schools/")
    assert asked == before["schools/"]
    rows = {row["name"]: row for row in schools["results"]}
    assert [rows[f"Extra School {n}"]["students"] for n in range(3)] == [3, 1, 0]
    assert [rows[f"Extra School {n}"]["staff"] for n in range(3)] == [0, 1, 0]
