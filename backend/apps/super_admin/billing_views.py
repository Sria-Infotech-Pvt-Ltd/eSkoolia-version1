"""Super user > Billing: plans, invoices, payments, receipts, their format, and who owes what.

The rules and the arithmetic are in apps/tenancy/billing.py; these views only take the request and write the audit log.
"""
import io
import uuid
from datetime import timedelta

import openpyxl
from django.db import transaction
from django.db.models import Q
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from openpyxl.styles import Alignment, Font, PatternFill
from rest_framework import parsers, status
from rest_framework.response import Response

from apps.core.uploads import save_picture
from apps.reports.export_utils import _cell as safe_cell
from apps.tenancy import billing
from apps.tenancy.audit import log_audit
from apps.tenancy.billing_pdf import invoice_pdf, receipt_pdf
from apps.tenancy.models import SchoolTenant, SubscriptionPlan, SuperAdminInvoice, SuperAdminInvoicePayment
from apps.tenancy.notices import mail_admins, ring_admins
from apps.tenancy.plan_views import pdf_response
from apps.tenancy.states import state_code, state_name

from .serializers import (
    BillingFormatSerializer, InvoiceCreateSerializer, InvoicePaymentCreateSerializer, InvoicePaymentSerializer, InvoiceSerializer, InvoiceUpdateSerializer,
    SubscriptionPlanCreateSerializer, SubscriptionPlanSerializer, SubscriptionPlanUpdateSerializer,
)
from .views import SuperAdminBaseAPIView

PLAN_PAGE = "/settings/plan"


class _BillingView(SuperAdminBaseAPIView):
    def handle_exception(self, exc):
        """A refused change is answered with its own words, and nothing of it stays saved."""
        if isinstance(exc, billing.Refused):
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return super().handle_exception(exc)

    def invoice(self, invoice_id, lock=False):
        rows = SuperAdminInvoice.objects.select_for_update() if lock else SuperAdminInvoice.objects.select_related("tenant").prefetch_related("payments__received_by", "payments__reversed_by")
        return get_object_or_404(rows, pk=invoice_id)

    def answer(self, invoice, **more):
        data = InvoiceSerializer(self.invoice(invoice.pk)).data
        return Response({**data, **more})

    def audit(self, action, invoice=None, **details):
        log_audit(
            action=action, tenant_id=invoice.tenant.tenant_id if invoice is not None and invoice.tenant_id else None, status="success", actor_user=self.request.user, actor_ip=self._client_ip(self.request),
            details={**({"invoice_number": invoice.invoice_number, "school_name": invoice.school_name} if invoice is not None else {}), **details})


# ── Telling the school ───────────────────────────────────────────────────────

def deliver(invoice, title, line):
    """The bell in the school's ERP and an email with the PDF. Returns what really went out."""
    company = billing.seller()
    told = ring_admins(invoice.tenant, title, line, PLAN_PAGE, event="platform_invoice", dedupe_key=f"platform-invoice:{invoice.pk}:{title}")
    pay = [f"{name}: {value}" for name, value in (("Account name", company.account_name), ("Bank", company.bank_name), ("Account no.", company.account_number), ("IFSC", company.ifsc), ("UPI", company.upi_id)) if value]
    body = "\n".join([f"Dear {invoice.buyer_name},", "", line, *(["", "You can pay to:", *pay] if pay and invoice.due_amount else []), *(["", company.payment_note] if company.payment_note else []),
                      "", "The invoice is attached. You also find it in your ERP under Settings > Plan & Billing.", "", "Regards,", company.company_name or "eSkoolia"])
    mail = mail_admins(invoice.tenant, f"{title}: {invoice.invoice_number}", body, (f"{invoice.invoice_number.replace('/', '-')}.pdf", invoice_pdf(invoice, billing.seller()), "application/pdf"), also=invoice.buyer_email)
    return {"told": told, "emailed": mail["to"], "email_error": mail["error"]}


def send_words(invoice):
    period = f" for {invoice.period_start:%d %b %Y} to {invoice.period_end:%d %b %Y}" if invoice.period_start and invoice.period_end else ""
    return f"Invoice {invoice.invoice_number}{period} is ready: Rs. {billing.rupees(invoice.due_amount)}, to be paid by {invoice.due_date:%d %b %Y}."


# ── Invoices ─────────────────────────────────────────────────────────────────

def filtered_invoices(params):
    today, rows = timezone.localdate(), SuperAdminInvoice.objects.select_related("tenant").prefetch_related("payments__received_by", "payments__reversed_by").order_by("-invoice_date", "-created_at")
    wanted = params.get("status")
    if wanted == "overdue":
        rows = billing.overdue(rows)
    elif wanted == "due":
        rows = billing.owed(rows)
    elif wanted == "sent":
        rows = rows.filter(status__in=["sent", "overdue"], due_date__gte=today)
    elif wanted:
        rows = rows.filter(status=wanted)
    if name := params.get("school_name"):
        rows = rows.filter(school_name__icontains=name)
    if tenant_id := params.get("tenant_id"):
        rows = rows.filter(tenant__tenant_id=tenant_id)
    if search := params.get("search", "").strip():
        rows = rows.filter(Q(invoice_number__icontains=search) | Q(school_name__icontains=search) | Q(buyer_name__icontains=search) | Q(payments__receipt_number__icontains=search)
                           | Q(payments__reference_no__icontains=search) | Q(tenant__tenant_id__icontains=search)).distinct()
    for name, lookup in (("date_from", "invoice_date__gte"), ("date_to", "invoice_date__lte")):
        try:
            day = timezone.datetime.strptime(params.get(name) or "", "%Y-%m-%d").date()
        except ValueError:
            continue
        rows = rows.filter(**{lookup: day})
    return rows


class InvoiceListView(_BillingView):
    def get(self, request):
        return self._paginate(request, filtered_invoices(request.query_params), InvoiceSerializer)

    def post(self, request):
        serializer = InvoiceCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        tenant = SchoolTenant.objects.filter(tenant_id=data["tenant_id"]).first()
        if tenant is None:
            return Response({"tenant_id": ["Choose a school."]}, status=status.HTTP_400_BAD_REQUEST)
        if not data["force"] and (clash := self.clash(tenant, data)):
            return Response({
                "code": "duplicate_invoice", "existing_invoice": {"id": str(clash.pk), "invoice_number": clash.invoice_number, "status": billing.shown_status(clash)},
                "detail": f"Invoice {clash.invoice_number} already covers {tenant.name} for these dates. Cancel it first, or confirm that you want one more.",
            }, status=status.HTTP_409_CONFLICT)
        invoice = billing.create_invoice(
            tenant=tenant, buyer=billing.buyer_of(tenant), lines=data["line_items"], invoice_date=data["invoice_date"], due_date=data["due_date"], send=data["status"] == "sent",
            reverse_charge=data["reverse_charge"], plan_code=data["plan_code"], period=(data["period_start"], data["period_end"]), notes=data["notes"], terms=data["terms_conditions"])
        self.audit("invoice.generated", invoice, status=invoice.status, total=str(invoice.grand_total()))
        delivery = deliver(invoice, "New invoice from eSkoolia", send_words(invoice)) if invoice.status == "sent" else None
        answer = self.answer(invoice, delivery=delivery)
        answer.status_code = status.HTTP_201_CREATED
        return answer

    @staticmethod
    def clash(tenant, data):
        """An invoice of this school for the same days, or for the same thing in the same month."""
        rows = SuperAdminInvoice.objects.filter(tenant=tenant).exclude(status="cancelled")
        if data["period_start"]:
            return rows.filter(period_start__lte=data["period_end"], period_end__gte=data["period_start"]).first()
        first = data["line_items"][0]["description"].strip().lower()
        day = data["invoice_date"]
        return next((i for i in rows.filter(invoice_date__year=day.year, invoice_date__month=day.month) if i.line_items and str(i.line_items[0].get("description", "")).strip().lower() == first), None)


class InvoiceSuggestionView(_BillingView):
    """GET ?tenant_id=&plan=: the next invoice of this school, filled in from its plan, its billing cycle and what it has paid for."""

    def get(self, request):
        tenant = get_object_or_404(SchoolTenant, tenant_id=request.query_params.get("tenant_id") or "")
        code = request.query_params.get("plan") or tenant.plan
        plan = SubscriptionPlan.objects.filter(code__iexact=code or "").first()
        company, buyer = billing.seller(), billing.buyer_of(tenant)
        rate = billing.gst_rate(company)
        cycle = tenant.billing_cycle or ("annual" if plan and plan.billing_cycle == "yearly" else "monthly")
        line = billing.plan_line(plan, cycle) if plan else None
        start = billing.next_period_start(tenant, billing.last_period(SuperAdminInvoice.objects.filter(tenant=tenant)))
        return Response(billing.plain({
            "plan_code": plan.code if plan else "", "cycle_label": billing.CYCLES.get(cycle, billing.CYCLES["monthly"])[1], "line": line,
            "period_start": start if plan else None, "period_end": billing.add_months(start, line["months"]) - timedelta(days=1) if plan else None,
            "buyer": {**buyer, "state": state_name(buyer["state"]), "state_code": state_code(buyer["state"])}, "gst_percent": rate, "same_state": state_code(company.state) == state_code(buyer["state"]),
            "seller_state": state_name(company.state), "seller_state_code": company.state, "due_date": timezone.localdate() + timedelta(days=billing.payment_days()),
            "terms": company.terms, "gst_registered": company.gst_registered, "missing_details": billing.missing_details(company),
            "unpaid": billing.owed(SuperAdminInvoice.objects.filter(tenant=tenant)).count(),
        }))


class InvoiceDetailView(_BillingView):
    def get(self, request, invoice_id):
        return Response(InvoiceSerializer(self.invoice(invoice_id)).data)

    def patch(self, request, invoice_id):
        serializer = InvoiceUpdateSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        with transaction.atomic():
            invoice = self.invoice(invoice_id, lock=True)
            if invoice.status in ("paid", "cancelled"):
                raise billing.Refused(f"This invoice is {invoice.status}, so it can no longer be changed. For a correction, make a new invoice.")
            wanted, before = data.pop("status", None), billing.shown_status(invoice)
            if data.get("due_date") and data["due_date"] < invoice.invoice_date:
                return Response({"due_date": ["The due date cannot be before the invoice date."]}, status=status.HTTP_400_BAD_REQUEST)
            if invoice.status != "draft" and any(field in data for field in serializer.DRAFT_ONLY):
                raise billing.Refused("This invoice was sent, so its amounts and dates paid for stay as they are. Cancel it and make a new one.")
            for field, value in data.items():
                setattr(invoice, field, value)
            if "line_items" in data or "reverse_charge" in data:
                billing.rework(invoice)
            invoice.save()
            if wanted == "cancelled":
                billing.cancel(invoice, request.data.get("reason") or "")
            elif wanted == "sent":
                billing.send_draft(invoice)
            elif wanted == "draft" and invoice.status != "draft":
                raise billing.Refused("A sent invoice cannot become a draft again. Cancel it and make a new one.")
            invoice.recalculate()
        self.audit("invoice.updated", invoice, previous_status=before, new_status=invoice.status, changed_fields=[*data, *(["status"] if wanted and wanted != before else [])])
        return self.answer(invoice)

    def delete(self, request, invoice_id):
        """Cancelled, never deleted: the number stays in the series."""
        with transaction.atomic():
            invoice = self.invoice(invoice_id, lock=True)
            before, reason = invoice.status, str(request.data.get("reason") or "").strip()
            billing.cancel(invoice, reason)
        self.audit("invoice.cancelled", invoice, previous_status=before, reason=reason)
        if before != "draft":
            ring_admins(invoice.tenant, "Invoice cancelled", f"Invoice {invoice.invoice_number} is cancelled. Nothing has to be paid for it.", PLAN_PAGE, event="platform_invoice", dedupe_key=f"platform-cancel:{invoice.pk}")
        return self.answer(invoice)


class InvoicePdfView(_BillingView):
    def get(self, request, invoice_id):
        invoice = self.invoice(invoice_id)
        return pdf_response(invoice_pdf(invoice, billing.seller()), invoice.invoice_number, request.query_params.get("show"))


class InvoiceSendView(_BillingView):
    """POST: send a draft, or send an invoice once more. Says who was really reached."""

    def post(self, request, invoice_id):
        with transaction.atomic():
            invoice = self.invoice(invoice_id, lock=True)
            if invoice.status == "cancelled":
                raise billing.Refused("This invoice is cancelled, so it cannot be sent.")
            billing.send_draft(invoice)
        paid = invoice.status == "paid"
        delivery = deliver(invoice, "Your paid invoice from eSkoolia" if paid else "New invoice from eSkoolia", f"Invoice {invoice.invoice_number} is paid. Thank you." if paid else send_words(invoice))
        self.audit("invoice.sent", invoice, bell=delivery["told"], emails=len(delivery["emailed"]), email_error=delivery["email_error"])
        return self.answer(invoice, delivery=delivery)


class InvoiceReminderView(_BillingView):
    def post(self, request, invoice_id):
        invoice = self.invoice(invoice_id)
        if invoice.status not in billing.SENT or invoice.due_amount <= 0:
            raise billing.Refused("Nothing is due on this invoice, so no reminder is needed." if invoice.status != "draft" else "This invoice is still a draft. Send it first.")
        late = billing.days_overdue(invoice)
        when = f"was to be paid by {invoice.due_date:%d %b %Y} ({late} day{'s' if late > 1 else ''} ago)" if late else f"is to be paid by {invoice.due_date:%d %b %Y}"
        delivery = deliver(invoice, "Payment overdue" if late else "Payment reminder", f"Rs. {billing.rupees(invoice.due_amount)} on invoice {invoice.invoice_number} {when}. If you have already paid, please tell us under Connect with eSkoolia.")
        self.audit("invoice.reminder_sent", invoice, bell=delivery["told"], emails=len(delivery["emailed"]), email_error=delivery["email_error"])
        return self.answer(invoice, delivery=delivery)


# ── Payments ─────────────────────────────────────────────────────────────────

class InvoicePaymentsView(_BillingView):
    """POST: money received, in full or in part. Every entry gets a receipt number."""

    def get(self, request, invoice_id):
        return Response(InvoicePaymentSerializer(self.invoice(invoice_id).payments.all(), many=True).data)

    def post(self, request, invoice_id):
        serializer = InvoicePaymentCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return self.record(request, invoice_id, serializer.validated_data)

    def record(self, request, invoice_id, data):
        with transaction.atomic():
            invoice = self.invoice(invoice_id, lock=True)
            payment = billing.take_payment(
                invoice, amount=invoice.due_amount if data.get("amount") is None else data["amount"], paid_on=data.get("paid_on") or timezone.localdate(), method=data["method"],
                reference=data.get("reference_no") or "", notes=data.get("notes") or "", user=request.user)
        self.audit("invoice.payment_recorded", invoice, amount=str(payment.amount), method=payment.method, receipt_number=payment.receipt_number, reference_no=payment.reference_no, new_status=invoice.status, remaining_due=str(invoice.due_amount))
        ring_admins(invoice.tenant, "Payment received", f"eSkoolia received Rs. {billing.rupees(payment.amount)} for invoice {invoice.invoice_number}. Receipt {payment.receipt_number} is ready.", PLAN_PAGE,
                    event="platform_receipt", dedupe_key=f"platform-receipt:{payment.pk}")
        return Response({"payment": InvoicePaymentSerializer(payment).data, "invoice": InvoiceSerializer(self.invoice(invoice_id)).data}, status=status.HTTP_201_CREATED)


class InvoiceMarkPaidView(InvoicePaymentsView):
    """POST: everything still due came in at once."""

    def post(self, request, invoice_id):
        serializer = InvoicePaymentCreateSerializer(data={**request.data, "amount": None})
        serializer.is_valid(raise_exception=True)
        answer = self.record(request, invoice_id, serializer.validated_data)
        return Response(answer.data["invoice"])


class InvoicePaymentDetailView(_BillingView):
    """DELETE {reason}: a wrong entry or a bounced cheque. The entry stays in the list as reversed and the money is due again."""

    def delete(self, request, invoice_id, payment_id):
        with transaction.atomic():
            invoice = self.invoice(invoice_id, lock=True)
            payment = get_object_or_404(invoice.payments.select_for_update(), pk=payment_id)
            billing.reverse_payment(payment, str(request.data.get("reason") or ""), request.user)
            invoice.refresh_from_db()
        self.audit("invoice.payment_reversed", invoice, amount=str(payment.amount), receipt_number=payment.receipt_number, reason=payment.reversal_reason, new_status=invoice.status, remaining_due=str(invoice.due_amount))
        ring_admins(invoice.tenant, "Payment reversed", f"Receipt {payment.receipt_number} of Rs. {billing.rupees(payment.amount)} was reversed: {payment.reversal_reason}. Invoice {invoice.invoice_number} is due again.",
                    PLAN_PAGE, event="platform_receipt", dedupe_key=f"platform-reversal:{payment.pk}")
        return self.answer(invoice)


class ReceiptPdfView(_BillingView):
    def get(self, request, invoice_id, payment_id):
        payment = get_object_or_404(SuperAdminInvoicePayment.objects.select_related("invoice"), pk=payment_id, invoice_id=invoice_id)
        return pdf_response(receipt_pdf(payment, billing.seller()), payment.receipt_number or "receipt", request.query_params.get("show"))


# ── Figures and who owes ─────────────────────────────────────────────────────

class FiguresView(_BillingView):
    def get(self, request):
        return Response(billing.plain(billing.figures()))


class DueView(_BillingView):
    """GET: the schools that owe money, and the schools whose next invoice should be made."""

    def get(self, request):
        company, today = billing.seller(), timezone.localdate()
        plans = {plan.code.lower(): plan for plan in SubscriptionPlan.objects.filter(price_inr__gt=0)}
        newest = {}
        for invoice in SuperAdminInvoice.objects.filter(period_end__isnull=False, tenant__isnull=False).exclude(status="cancelled").order_by("period_end"):
            newest[invoice.tenant_id] = invoice
        renewals = []
        for tenant in SchoolTenant.objects.filter(school__isnull=False).exclude(status__in=["suspended", "archived", "pending"]):
            plan = plans.get((tenant.plan or "").lower())
            start = billing.next_period_start(tenant, newest.get(tenant.pk)) if plan else None
            if start and start <= today + timedelta(days=company.notice_days):
                line = billing.plan_line(plan, tenant.billing_cycle or ("annual" if plan.billing_cycle == "yearly" else "monthly"))
                renewals.append({"tenant_id": tenant.tenant_id, "school_name": tenant.name, "plan": plan.name, "next_bill_on": start, "amount": billing.money(line["unit_price"] * line["quantity"]), "first": tenant.pk not in newest})
        return Response(billing.plain({"owing": billing.schools_that_owe(company), "renewals": sorted(renewals, key=lambda r: r["next_bill_on"])}))


# ── Plans ────────────────────────────────────────────────────────────────────

class PlansView(_BillingView):
    def get(self, request):
        plans = SubscriptionPlan.objects.filter(is_active=True).order_by("sort_order", "price_inr", "name")
        return Response({"plans": SubscriptionPlanSerializer(plans, many=True).data, "gst_percent": float(billing.gst_rate()), "sac_code": "998313", "sac_description": "Education software", "currency": "INR"})

    def post(self, request):
        serializer = SubscriptionPlanCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        plan = SubscriptionPlan.objects.create(**serializer.validated_data)
        self.audit("plan.created", code=plan.code, name=plan.name, price_inr=str(plan.price_inr), billing_cycle=plan.billing_cycle)
        return Response(SubscriptionPlanSerializer(plan).data, status=status.HTTP_201_CREATED)


class PlanDetailView(_BillingView):
    def patch(self, request, code):
        plan = get_object_or_404(SubscriptionPlan, code=code)
        serializer = SubscriptionPlanUpdateSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        changes = {field: [str(getattr(plan, field)), str(value)] for field, value in serializer.validated_data.items() if getattr(plan, field) != value}
        for field, value in serializer.validated_data.items():
            setattr(plan, field, value)
        plan.save()
        self.audit("plan.updated", code=plan.code, changes=changes)
        return Response(SubscriptionPlanSerializer(plan).data)

    def delete(self, request, code):
        """Taken off the list. Schools already on it keep it, and their invoices stay as they are."""
        plan = get_object_or_404(SubscriptionPlan, code=code)
        plan.is_active = False
        plan.save(update_fields=["is_active", "updated_at"])
        self.audit("plan.archived", code=plan.code, name=plan.name, price_inr=str(plan.price_inr))
        return Response(status=status.HTTP_204_NO_CONTENT)


# ── The format of invoices and receipts ──────────────────────────────────────

class FormatView(_BillingView):
    def get(self, request):
        return Response(self.shown(billing.seller()))

    def patch(self, request):
        company = billing.seller()
        serializer = BillingFormatSerializer(company, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        before = {field: getattr(company, field) for field in serializer.validated_data}
        company = serializer.save(updated_by=request.user.username)
        hidden = {"account_number"}
        self.audit("billing.format_updated", changes={field: "changed" if field in hidden else [str(old), str(getattr(company, field))] for field, old in before.items() if old != getattr(company, field)})
        return Response(self.shown(company))

    @staticmethod
    def shown(company):
        return {**BillingFormatSerializer(company).data, "missing_details": billing.missing_details(company)}


class FormatLogoView(_BillingView):
    parser_classes = [parsers.MultiPartParser]

    def post(self, request):
        try:
            return self.keep(save_picture(request.FILES.get("logo"), "platform", f"logo-{uuid.uuid4().hex[:10]}", longest=900, max_mb=2))
        except ValueError as exc:
            return Response({"logo": [str(exc)]}, status=status.HTTP_400_BAD_REQUEST)

    def delete(self, request):
        return self.keep("")

    def keep(self, url):
        company = billing.seller()
        company.logo_url, company.updated_by = url, self.request.user.username
        company.save()
        self.audit("billing.format_updated", changes={"logo": "changed" if url else "removed"})
        return Response(FormatView.shown(company))


class FormatPreviewView(_BillingView):
    """POST the details as typed, ?kind=invoice|receipt: a sample with them. Nothing is saved."""

    def post(self, request):
        company = billing.seller()
        serializer = BillingFormatSerializer(company, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        for field, value in serializer.validated_data.items():
            setattr(company, field, value)
        today = timezone.localdate()
        plan = SubscriptionPlan.objects.filter(is_active=True, price_inr__gt=0).first() or SubscriptionPlan(name="Standard", price_inr=9000)
        line = billing.plan_line(plan, "annual")
        lines, totals = billing.work_out([line], company, company.state or "36")
        invoice = SuperAdminInvoice(
            invoice_number=f"{company.invoice_prefix}/{billing.financial_year(today)}/0001", invoice_date=today, due_date=today + timedelta(days=billing.payment_days()), status="sent", buyer_name="Sample School",
            buyer_address="1 Sample Street, Sample City, 500001", buyer_state=state_name(company.state or "36"), line_items=lines, tax_breakdown=totals, due_amount=billing.money(totals["grand_total"]), period_start=today,
            period_end=billing.add_months(today, 12) - timedelta(days=1), terms_conditions=company.terms)
        invoice.seller_name, invoice.seller_address, invoice.seller_gstin = company.company_name, company.address, company.gstin if company.gst_registered else ""
        if request.query_params.get("kind") == "receipt":
            invoice.pk = None
            payment = SuperAdminInvoicePayment(invoice=invoice, amount=invoice.due_amount, paid_on=today, method="bank_transfer", reference_no="SAMPLE123", receipt_number=f"{company.receipt_prefix}/{billing.financial_year(today)}/0001")
            return pdf_response(receipt_pdf(payment, company), "sample-receipt", True)
        return pdf_response(invoice_pdf(invoice, company), "sample-invoice", True)


# ── GST return ───────────────────────────────────────────────────────────────

class GSTR1ExportView(_BillingView):
    """The sent invoices of the chosen dates for the GSTR-1 return, and the numbers used with the cancelled ones."""

    HEADERS = ("Invoice Number", "School Name", "Tenant ID", "Buyer GSTIN", "Place of Supply", "Invoice Date", "Due Date", "Status", "Reverse Charge", "GST Rate (%)", "Taxable Value (₹)", "IGST (₹)", "CGST (₹)", "SGST (₹)", "Total Tax (₹)", "Grand Total (₹)")
    WIDTHS = (22, 28, 18, 20, 22, 14, 14, 14, 10, 10, 16, 14, 14, 14, 14, 16)

    def get(self, request):
        rows = list(filtered_invoices(request.query_params).exclude(status="draft").order_by("invoice_date", "invoice_number"))
        book = openpyxl.Workbook()
        sheet = book.active
        sheet.title = "GSTR-1 Report"
        self.head(sheet, self.HEADERS, self.WIDTHS)
        for invoice in rows:
            if invoice.status == "cancelled":
                continue
            tax, code = invoice.tax_breakdown or {}, state_code(invoice.buyer_state)
            rate = tax.get("gst_percent") or next((line.get("gst_percent") for line in invoice.line_items if line.get("gst_percent")), 0)
            sheet.append([safe_cell(v) for v in (
                invoice.invoice_number, invoice.school_name, invoice.tenant.tenant_id if invoice.tenant_id else "-", invoice.buyer_gstin or "Unregistered", f"{code}-{state_name(invoice.buyer_state)}" if code else invoice.buyer_state or "-",
                invoice.invoice_date, invoice.due_date, billing.shown_status(invoice).replace("_", " "), "Y" if invoice.reverse_charge else "N", rate,
                *(float(billing.money(tax.get(key))) for key in ("subtotal", "igst", "cgst", "sgst", "total_tax")), float(invoice.grand_total()))])
        numbers = book.create_sheet("Documents issued")
        self.head(numbers, ("Invoice Number", "Invoice Date", "Status", "Reason for cancelling"), (22, 14, 14, 40))
        for invoice in rows:
            numbers.append([safe_cell(v) for v in (invoice.invoice_number, invoice.invoice_date, "Cancelled" if invoice.status == "cancelled" else "Issued", invoice.cancel_reason)])
        numbers.append([])
        numbers.append(["Total issued", len(rows), "Cancelled", sum(1 for i in rows if i.status == "cancelled")])
        out = io.BytesIO()
        book.save(out)
        response = HttpResponse(out.getvalue(), content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        response["Content-Disposition"] = f'attachment; filename="gstr1-report-{timezone.localdate()}.xlsx"'
        return response

    @staticmethod
    def head(sheet, names, widths):
        sheet.append(names)
        for cell, width in zip(sheet[1], widths):
            cell.fill, cell.font = PatternFill("solid", start_color="5B4FCF"), Font(color="FFFFFF", bold=True, size=11)
            cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            sheet.column_dimensions[cell.column_letter].width = width
        sheet.row_dimensions[1].height = 30
        sheet.freeze_panes = "A2"
