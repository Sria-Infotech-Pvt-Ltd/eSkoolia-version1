"""Bring the invoices made so far to the new records: a receipt number for every payment, a payment entry behind every invoice
marked as paid by hand, the right amount due, and the days a plan invoice paid for."""
import calendar
from datetime import date, timedelta
from decimal import Decimal

from django.db import migrations
from django.utils import timezone

MONTHS = {"monthly": 1, "quarterly": 3, "half_yearly": 6, "annual": 12}


def _add_months(day, months):
    year, month = divmod(day.year * 12 + day.month - 1 + months, 12)
    return date(year, month + 1, min(day.day, calendar.monthrange(year, month + 1)[1]))


def _total(invoice):
    tax = invoice.tax_breakdown if isinstance(invoice.tax_breakdown, dict) else {}
    if tax.get("grand_total") is not None:
        return Decimal(str(tax["grand_total"]))
    return Decimal(str(tax.get("subtotal") or 0)) + Decimal(str(tax.get("total_tax") or 0))


def fill(apps, schema_editor):
    Invoice, Payment, Counter, Plan = (apps.get_model("tenancy", name) for name in ("SuperAdminInvoice", "SuperAdminInvoicePayment", "BillingCounter", "SubscriptionPlan"))
    plans = {plan.code.lower(): plan for plan in Plan.objects.all()}

    for invoice in Invoice.objects.filter(status="paid", payments__isnull=True):
        if (total := _total(invoice)) > 0:
            Payment.objects.create(
                invoice=invoice, amount=total, paid_on=invoice.last_payment_on or timezone.localdate(invoice.updated_at), method="other",
                notes="Marked as paid before payments were recorded one by one.")

    last = {}
    for payment in Payment.objects.filter(receipt_number__isnull=True).order_by("paid_on", "created_at"):
        start = payment.paid_on.year if payment.paid_on.month >= 4 else payment.paid_on.year - 1
        year = f"{start % 100:02d}-{(start + 1) % 100:02d}"
        last[year] = last.get(year, 0) + 1
        payment.receipt_number = f"RCT/{year}/{last[year]:04d}"
        payment.save(update_fields=["receipt_number"])
    for year, number in last.items():
        Counter.objects.update_or_create(kind="receipt", year=year, defaults={"last": number})

    today = timezone.localdate()
    for invoice in Invoice.objects.select_related("tenant").prefetch_related("payments"):
        payments = list(invoice.payments.all())
        paid, total = sum((p.amount for p in payments), Decimal("0")), _total(invoice)
        invoice.paid_amount, invoice.due_amount = paid, max(total - paid, Decimal("0"))
        invoice.last_payment_on = max((p.paid_on for p in payments), default=None)
        if invoice.status not in ("draft", "cancelled"):
            invoice.status = "paid" if paid >= total else "partially_paid" if paid else "overdue" if invoice.due_date < today else "sent"
        lines = invoice.line_items if isinstance(invoice.line_items, list) else []
        words = str(lines[0].get("description", "")).lower() if lines and isinstance(lines[0], dict) else ""
        if invoice.tenant_id and not invoice.period_start and ("plan" in words or "subscription" in words):
            code = (invoice.tenant.plan or "").lower()
            plan = plans.get(code)
            months = MONTHS.get(invoice.tenant.billing_cycle or "") or (12 if plan and plan.billing_cycle == "yearly" else 1)
            invoice.plan_code = code
            invoice.period_start, invoice.period_end = invoice.invoice_date, _add_months(invoice.invoice_date, months) - timedelta(days=1)
        invoice.save()


class Migration(migrations.Migration):
    dependencies = [("tenancy", "0024_platform_billing_and_connect")]
    operations = [migrations.RunPython(fill, migrations.RunPython.noop)]
