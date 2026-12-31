"""The money between eSkoolia and its schools: plans, invoices, payments and what is due.

Every amount is worked out here, from the plan, the quantity and the GST rate; a total sent by a page is never used.
An invoice that was sent keeps its amounts, and a payment is reversed with a reason instead of being deleted.
"""
import calendar
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.conf import settings
from django.db import transaction
from django.db.models import Count, Min, Q, Sum
from django.utils import timezone

from .models import BillingCounter, PlatformBilling, SubscriptionPlan, SuperAdminInvoice, SuperAdminInvoicePayment, SuperAdminPolicy
from .states import state_code, state_name

SENT = ("sent", "partially_paid", "overdue")
CYCLES = {"monthly": (1, "Monthly"), "quarterly": (3, "Quarterly"), "half_yearly": (6, "Half-yearly"), "annual": (12, "Yearly")}
ZERO = Decimal("0")


class Refused(Exception):
    """The change is not allowed. The text says why and what to do instead, and is shown as it is."""


def money(value):
    return Decimal(str(value or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def plain(data):
    """Amounts as numbers, the way the pages read them, in any nesting."""
    if isinstance(data, dict):
        return {key: plain(value) for key, value in data.items()}
    if isinstance(data, (list, tuple)):
        return [plain(value) for value in data]
    return float(data) if isinstance(data, Decimal) else data


def rupees(value):
    """1234567.5 -> "12,34,567.50", as amounts are written in India."""
    sign, whole, paise = ("-" if money(value) < 0 else ""), *f"{abs(money(value)):.2f}".split(".")
    head, tail = whole[:-3], whole[-3:]
    while head:
        head, tail = head[:-2], f"{head[-2:]},{tail}"
    return f"{sign}{tail}.{paise}"


_ONES = ("", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen",
         "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen")
_TENS = ("", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety")


def _words(number):
    for size, name in ((10000000, "Crore"), (100000, "Lakh"), (1000, "Thousand"), (100, "Hundred")):
        if number >= size:
            return f"{_words(number // size)} {name} {_words(number % size)}".strip()
    return _ONES[number] if number < 20 else f"{_TENS[number // 10]} {_ONES[number % 10]}".strip()


def in_words(value):
    whole, paise = divmod(int(money(value) * 100), 100)
    return f"Indian Rupees {_words(whole) or 'Zero'}{f' and {_words(paise)} Paise' if paise else ''} Only"


def add_months(day, months):
    year, month = divmod(day.year * 12 + day.month - 1 + months, 12)
    return date(year, month + 1, min(day.day, calendar.monthrange(year, month + 1)[1]))


def financial_year(day):
    """April to March: 31 December 2026 -> "26-27"."""
    start = day.year if day.month >= 4 else day.year - 1
    return f"{start % 100:02d}-{(start + 1) % 100:02d}"


# ── Who sends the invoices ───────────────────────────────────────────────────

def seller():
    """The company details and the look of the papers. Not saved until the super user saves them."""
    return PlatformBilling.objects.order_by("pk").first() or PlatformBilling(
        pk=1, address=settings.PLATFORM_ADDRESS, payment_note=settings.PLATFORM_PAYMENT_DETAILS)


def missing_details(company):
    """What must be filled in before an invoice may be sent."""
    needed = {"company name": company.company_name, "address": company.address, "state": company.state}
    if company.gst_registered:
        needed["GSTIN"] = company.gstin
    return [name for name, value in needed.items() if not value.strip()]


def policy_number(key, default):
    row = SuperAdminPolicy.objects.filter(key=key).first()
    try:
        return Decimal(str(row.value)) if row else Decimal(default)
    except ArithmeticError:
        return Decimal(default)


def gst_rate(company=None):
    return policy_number("gst.rate_percent", 18) if (company or seller()).gst_registered else ZERO


def payment_days():
    return int(policy_number("invoice.payment_terms_days", 15))


def next_number(kind, prefix, day, taken):
    """ESK/26-27/0001: consecutive within the financial year and at most 16 characters, as GST asks. Call inside a transaction."""
    year = financial_year(day)
    BillingCounter.objects.get_or_create(kind=kind, year=year)
    counter = BillingCounter.objects.select_for_update().get(kind=kind, year=year)
    while True:
        counter.last += 1
        number = f"{prefix}/{year}/{counter.last:04d}"
        if not taken(number):
            counter.save(update_fields=["last"])
            return number


# ── Working out an invoice ───────────────────────────────────────────────────

def work_out(lines, company, buyer_state, reverse_charge=False):
    """(lines, totals) for [{description, sac_code, quantity, unit_price}]. IGST between states, CGST and SGST within one."""
    rate, done, subtotal = gst_rate(company), [], ZERO
    for line in lines:
        quantity = Decimal(str(line["quantity"]))
        amount = money(money(line["unit_price"]) * quantity)
        subtotal += amount
        done.append({
            "description": line["description"].strip(), "sac_code": line.get("sac_code") or "998313",
            "quantity": int(quantity) if quantity == int(quantity) else float(quantity),
            "unit_price": float(money(line["unit_price"])), "amount": float(amount), "gst_percent": float(rate), "gst_amount": float(money(amount * rate / 100)),
        })
    same_state = state_code(company.state) == state_code(buyer_state)
    half = money(subtotal * rate / 200)
    igst, cgst = (ZERO, half) if same_state else (money(subtotal * rate / 100), ZERO)
    tax = igst + 2 * cgst
    total = subtotal if reverse_charge else subtotal + tax  # under reverse charge the school pays the tax to the government itself
    return done, {
        "subtotal": float(subtotal), "igst": float(igst), "cgst": float(cgst), "sgst": float(cgst), "total_tax": float(tax),
        "grand_total": float(total), "gst_percent": float(rate), "amount_in_words": in_words(total),
    }


def plan_line(plan, cycle):
    """What one billing period of this plan costs, before GST."""
    months = CYCLES.get(cycle or "", CYCLES["annual" if plan.billing_cycle == "yearly" else "monthly"])[0]
    if plan.billing_cycle != "yearly":
        quantity, price = months, plan.price_inr
    elif months == 12:
        quantity, price = 1, plan.price_inr
    else:
        quantity, price = 1, money(plan.price_inr * months / 12)
    return {"description": f"eSkoolia ERP, {plan.name} plan", "sac_code": plan.sac_code or "998313", "quantity": quantity, "unit_price": money(price), "months": months}


def last_period(invoices):
    """The invoice with the newest days paid for, among these invoices of one school."""
    return invoices.filter(period_end__isnull=False).exclude(status="cancelled").order_by("-period_end").first()


def next_period_start(tenant, last):
    if last:
        return last.period_end + timedelta(days=1)
    if tenant.trial_ends_at:
        return tenant.trial_ends_at + timedelta(days=1)
    return tenant.go_live_date or (timezone.localdate(tenant.provisioned_at) if tenant.provisioned_at else timezone.localdate())


# ── What is owed ─────────────────────────────────────────────────────────────

def owed(rows=None):
    return (SuperAdminInvoice.objects.all() if rows is None else rows).filter(status__in=SENT, due_amount__gt=0)


def overdue(rows=None):
    return owed(rows).filter(due_date__lt=timezone.localdate())


def shown_status(invoice):
    """"Overdue" follows from the date, so it is right on the day itself without a nightly job."""
    if invoice.status in ("sent", "overdue"):
        return "overdue" if invoice.due_amount > 0 and invoice.due_date < timezone.localdate() else "sent"
    return invoice.status


def days_overdue(invoice):
    late = (timezone.localdate() - invoice.due_date).days
    return late if late > 0 and invoice.status in SENT and invoice.due_amount > 0 else 0


# ── Changes ──────────────────────────────────────────────────────────────────

def create_invoice(*, tenant, buyer, lines, invoice_date, due_date, send, reverse_charge=False, plan_code="", period=(None, None), notes="", terms=None):
    company = seller()
    if send:
        check_ready(company, buyer["name"], buyer["state"])
    lines, totals = work_out(lines, company, buyer["state"], reverse_charge)
    if totals["subtotal"] <= 0:
        raise Refused("The invoice total must be more than 0.")
    with transaction.atomic():
        return SuperAdminInvoice.objects.create(
            invoice_number=next_number("invoice", company.invoice_prefix, invoice_date, lambda n: SuperAdminInvoice.objects.filter(invoice_number=n).exists()),
            tenant=tenant, school_name=buyer["name"], invoice_date=invoice_date, due_date=due_date, status="sent" if send else "draft",
            seller_name=company.company_name, seller_gstin=company.gstin if company.gst_registered else "", seller_state=state_name(company.state), seller_address=company.address,
            buyer_name=buyer["name"], buyer_gstin=buyer["gstin"], buyer_state=state_name(buyer["state"]), buyer_address=buyer["address"], buyer_email=buyer["email"],
            line_items=lines, tax_breakdown=totals, due_amount=money(totals["grand_total"]), plan_code=plan_code, period_start=period[0], period_end=period[1],
            notes=notes, terms_conditions=company.terms if terms is None else terms, reverse_charge=reverse_charge,
        )


def buyer_of(tenant):
    """How a school is named and addressed on its invoices."""
    return {
        "name": tenant.name, "gstin": tenant.gstin or "", "state": tenant.state or "", "email": tenant.school_email or tenant.principal_email or "",
        "address": ", ".join(part.strip() for part in (tenant.campus_address, tenant.city, tenant.pin_code) if part and part.strip()),
    }


def check_ready(company, buyer_name, buyer_state):
    """What a sent invoice needs. Without the school's state nobody can say which GST applies."""
    if gaps := missing_details(company):
        raise Refused(f"Fill in your {', '.join(gaps)} in \"Invoice & receipt format\" first. They are printed on every invoice.")
    if company.gst_registered and not (buyer_state or "").strip():
        raise Refused(f"Fill in the state of {buyer_name} first. It decides between IGST and CGST + SGST.")


def rework(invoice):
    """Tax and totals again from the lines, for a draft."""
    invoice.line_items, invoice.tax_breakdown = work_out(invoice.line_items, seller(), invoice.buyer_state, invoice.reverse_charge)
    if invoice.tax_breakdown["subtotal"] <= 0:
        raise Refused("The invoice total must be more than 0.")


def send_draft(invoice):
    """A draft takes the company details of the day it is sent."""
    if invoice.status != "draft":
        return
    company = seller()
    check_ready(company, invoice.buyer_name, invoice.buyer_state)
    rework(invoice)
    invoice.seller_name, invoice.seller_address, invoice.seller_state = company.company_name, company.address, state_name(company.state)
    invoice.seller_gstin = company.gstin if company.gst_registered else ""
    invoice.status = "sent"
    invoice.save()
    invoice.recalculate()


def cancel(invoice, reason):
    if invoice.status == "cancelled":
        raise Refused("This invoice is already cancelled.")
    if invoice.payments.filter(reversed_at__isnull=True).exists():
        raise Refused(f"Rs. {rupees(invoice.paid_amount)} has been received on this invoice. Reverse the payment first, then cancel it.")
    invoice.status, invoice.cancel_reason = "cancelled", reason[:255]
    invoice.save(update_fields=["status", "cancel_reason", "updated_at"])


def take_payment(invoice, *, amount, paid_on, method, reference="", notes="", user=None):
    """Record money received. `invoice` must be locked by the caller's transaction."""
    amount, reference = money(amount), reference.strip()
    if invoice.status == "cancelled":
        raise Refused("This invoice is cancelled, so no payment can be recorded on it.")
    if paid_on > timezone.localdate():
        raise Refused("The payment date cannot be in the future.")
    send_draft(invoice)
    invoice.recalculate()
    if amount <= 0:
        raise Refused("Enter an amount of more than 0.")
    if amount > invoice.due_amount:
        raise Refused(f"Only Rs. {rupees(invoice.due_amount)} is due on this invoice. Enter that amount or less." if invoice.due_amount else "This invoice is already paid.")
    if reference:
        same = SuperAdminInvoicePayment.objects.filter(reversed_at__isnull=True, reference_no__iexact=reference, method=method).filter(
            Q(invoice=invoice) | ~Q(invoice__tenant_id=invoice.tenant_id)).select_related("invoice").first()  # one transfer may pay several invoices of a school
        if same:
            raise Refused(f"Reference {reference} is already recorded on invoice {same.invoice.invoice_number} ({same.invoice.school_name}).")
    payment = SuperAdminInvoicePayment.objects.create(
        invoice=invoice, amount=amount, paid_on=paid_on, method=method, reference_no=reference, notes=notes.strip(), received_by=user,
        receipt_number=next_number("receipt", seller().receipt_prefix, paid_on, lambda n: SuperAdminInvoicePayment.objects.filter(receipt_number=n).exists()),
    )
    invoice.recalculate()
    return payment


def reverse_payment(payment, reason, user=None):
    if payment.reversed_at:
        raise Refused("This payment is already reversed.")
    if not reason.strip():
        raise Refused("Say why the payment is reversed, for example \"cheque bounced\".")
    payment.reversed_at, payment.reversed_by, payment.reversal_reason = timezone.now(), user, reason.strip()[:255]
    payment.save(update_fields=["reversed_at", "reversed_by", "reversal_reason", "updated_at"])
    payment.invoice.recalculate()


# ── Figures ──────────────────────────────────────────────────────────────────

def _months_paid_for(invoice):
    end = invoice.period_end + timedelta(days=1)
    return max((end.year - invoice.period_start.year) * 12 + end.month - invoice.period_start.month, 1)


def recurring_on(day, invoices):
    """Monthly income before GST on this day: every invoice whose period includes it, spread over the months it pays for."""
    return sum((money(i.tax_breakdown.get("subtotal")) / _months_paid_for(i) for i in invoices if i.period_start and i.period_end and i.period_start <= day <= i.period_end), ZERO)


def change(now, before):
    return round(float((now - before) / before * 100), 1) if before else 0.0


def figures():
    """Everything the cards on the billing page and the dashboard show."""
    today = timezone.localdate()
    first = today.replace(day=1)
    starts = [add_months(first, -n) for n in range(6, -1, -1)]
    invoices = list(SuperAdminInvoice.objects.filter(Q(status__in=SENT) | Q(status="paid")).prefetch_related("payments"))
    received = [(invoice, payment) for invoice in invoices for payment in invoice.payments.all() if not payment.reversed_at]
    recurring, taxes, unpaid, issued = [], [], [], []
    for start in starts:
        end = min(add_months(start, 1) - timedelta(days=1), today)
        recurring.append(recurring_on(end, invoices))
        igst = local = ZERO
        for invoice, payment in received:
            total = invoice.grand_total()
            if start <= payment.paid_on <= end and total and payment.method != "adjustment" and not invoice.reverse_charge:
                part = payment.amount / total
                igst += money(invoice.tax_breakdown.get("igst")) * part
                local += (money(invoice.tax_breakdown.get("cgst")) + money(invoice.tax_breakdown.get("sgst"))) * part
        taxes.append((igst, local))
        unpaid.append(sum((i.grand_total() for i in invoices if i.invoice_date <= end), ZERO) - sum((p.amount for i, p in received if i.invoice_date <= end and p.paid_on <= end), ZERO))
        issued.append(sum(1 for i in invoices if start <= i.invoice_date <= end))
    company, open_rows, late_rows = seller(), owed(), overdue()
    year_start = date(today.year if today.month >= 4 else today.year - 1, 4, 1)
    this_year = [i for i in invoices if year_start <= i.invoice_date <= add_months(year_start, 12) - timedelta(days=1)]
    late_days = [(today - day).days for day in late_rows.values_list("due_date", flat=True)]
    gst = [sum(pair) for pair in taxes]
    return {
        "current_mrr": money(recurring[-1]), "previous_mrr": money(recurring[-2]), "trend_percent": change(recurring[-1], recurring[-2]),
        "gst_collected": money(gst[-1]), "gst_igst": money(taxes[-1][0]), "gst_cgst_sgst": money(taxes[-1][1]), "gst_trend_percent": change(gst[-1], gst[-2]),
        "gst_month_label": first.strftime("%b").upper(),
        "outstanding_amount": open_rows.aggregate(total=Sum("due_amount"))["total"] or ZERO, "outstanding_count": open_rows.count(),
        "at_risk_amount": late_rows.aggregate(total=Sum("due_amount"))["total"] or ZERO, "overdue_count": len(late_days),
        "outstanding_avg_overdue_days": round(sum(late_days) / len(late_days)) if late_days else 0,
        "invoices_ytd": len(this_year), "invoices_paid": sum(1 for i in this_year if i.status == "paid"), "fiscal_year_label": f"FY 20{financial_year(today)}",
        "mrr_series": [money(v) for v in recurring], "gst_series": [money(v) for v in gst], "outstanding_series": [money(max(v, ZERO)) for v in unpaid], "invoices_series": issued,
        "seller_name": company.company_name, "seller_gstin": company.gstin if company.gst_registered else "", "seller_state": state_name(company.state),
        "seller_address": company.address, "payment_details": company.payment_note, "missing_details": missing_details(company),
        "gst_percent": gst_rate(company), "payment_days": payment_days(),
    }


def recurring_by_plan():
    """{plan code: monthly income today}, by the plan each school is on now."""
    today, found = timezone.localdate(), {}
    for invoice in SuperAdminInvoice.objects.filter(Q(status__in=SENT) | Q(status="paid"), period_start__lte=today, period_end__gte=today).select_related("tenant"):
        code = (invoice.tenant.plan if invoice.tenant_id and invoice.tenant.plan else invoice.plan_code or "trial").lower()
        found[code] = found.get(code, ZERO) + recurring_on(today, [invoice])
    return found


def schools_that_owe(company=None):
    """One line per school with money due, the longest overdue first."""
    today, soon = timezone.localdate(), timezone.localdate() + timedelta(days=(company or seller()).notice_days)
    late = Q(due_date__lt=today)
    rows = owed().exclude(tenant__isnull=True).order_by().values("tenant__tenant_id", "tenant__name", "tenant__status").annotate(
        due=Sum("due_amount"), late=Sum("due_amount", filter=late), invoices=Count("pk"), late_invoices=Count("pk", filter=late), oldest=Min("due_date"))
    return [{
        "tenant_id": r["tenant__tenant_id"], "school_name": r["tenant__name"], "status": r["tenant__status"], "due_amount": r["due"], "overdue_amount": r["late"] or ZERO,
        "invoices": r["invoices"], "overdue_invoices": r["late_invoices"], "due_date": r["oldest"], "days_overdue": max((today - r["oldest"]).days, 0),
        "level": "overdue" if r["oldest"] < today else "soon" if r["oldest"] <= soon else "later",
    } for r in sorted(rows, key=lambda r: r["oldest"])]


# ── What a school sees ───────────────────────────────────────────────────────

def upi_link(company, invoice):
    from urllib.parse import quote

    if not company.upi_id or invoice.due_amount <= 0 or invoice.status not in SENT:
        return ""
    return (f"upi://pay?pa={quote(company.upi_id, safe='@.-_')}&pn={quote(company.company_name or 'eSkoolia')}"
            f"&am={money(invoice.due_amount)}&cu=INR&tn={quote(invoice.invoice_number)}")


def visible_to_school(tenant):
    """Drafts stay with eSkoolia until they are sent."""
    return SuperAdminInvoice.objects.filter(tenant=tenant).exclude(status="draft")


def plan_of(tenant):
    return SubscriptionPlan.objects.filter(code__iexact=tenant.plan or "").first()


def notice_for(tenant):
    """The one thing about money a school's admin should know today, or None."""
    today, company = timezone.localdate(), seller()
    rows = owed(visible_to_school(tenant))
    due = rows.aggregate(total=Sum("due_amount"), first=Min("due_date"), count=Count("pk"))
    if due["count"] and due["first"] <= today + timedelta(days=company.notice_days):
        late = overdue(rows).aggregate(total=Sum("due_amount"))["total"]
        return {"level": "overdue" if late else "due", "amount": late or rows.filter(due_date__lte=today + timedelta(days=company.notice_days)).aggregate(total=Sum("due_amount"))["total"],
                "due_date": due["first"], "days": abs((today - due["first"]).days), "invoices": due["count"]}
    if tenant.trial_ends_at and not last_period(visible_to_school(tenant)) and today <= tenant.trial_ends_at <= today + timedelta(days=max(company.notice_days, 7)):
        return {"level": "trial", "amount": None, "due_date": tenant.trial_ends_at, "days": (tenant.trial_ends_at - today).days, "invoices": 0}
    return None


def limit(own, planned):
    """The school's own limit, else the plan's. 0 and empty mean there is none."""
    return (own if own is not None else planned) or None
