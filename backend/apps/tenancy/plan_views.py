"""Settings > Plan & Billing: what the school pays eSkoolia for, until when, and its invoices and receipts.

Only the school's admin account may open it, and only for its own school.
"""
from django.db.models import Sum
from django.http import Http404, HttpResponse
from django.utils import timezone
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from . import billing
from .billing_pdf import invoice_pdf, receipt_pdf
from .connect import IsSchoolAdminAccount
from .models import SuperAdminInvoicePayment
from .profile import school_profile


def pdf_response(data, number, show):
    """The file to save, or the same file shown for printing."""
    response = HttpResponse(data, content_type="application/pdf")
    response["Content-Disposition"] = f'{"inline" if show else "attachment"}; filename="{number.replace("/", "-")}.pdf"'
    response["Cache-Control"] = "private, no-store"
    return response


def invoice_card(invoice):
    return {
        "id": str(invoice.pk), "invoice_number": invoice.invoice_number, "invoice_date": invoice.invoice_date, "due_date": invoice.due_date,
        "period_start": invoice.period_start, "period_end": invoice.period_end, "what": ", ".join(line.get("description", "") for line in invoice.line_items),
        "status": billing.shown_status(invoice), "days_overdue": billing.days_overdue(invoice), "total": invoice.grand_total(),
        "paid_amount": invoice.paid_amount, "due_amount": invoice.due_amount if invoice.status in billing.SENT else 0,
    }


class _MyPlan(APIView):
    permission_classes = [IsAuthenticated, IsSchoolAdminAccount]

    def tenant(self):
        return school_profile(self.request.user.school)


class MyPlanView(_MyPlan):
    def get(self, request):
        from apps.hr.models import Staff
        from apps.students.models import Student

        tenant, today, company = self.tenant(), timezone.localdate(), billing.seller()
        plan, last = billing.plan_of(tenant), billing.last_period(billing.visible_to_school(tenant))
        invoices = list(billing.visible_to_school(tenant).order_by("-invoice_date", "-created_at")[:200])
        open_rows = billing.owed(billing.visible_to_school(tenant))
        cycle = tenant.billing_cycle or ("annual" if plan and plan.billing_cycle == "yearly" else "monthly")
        line = billing.plan_line(plan, cycle) if plan else None
        price = billing.money(line["unit_price"] * line["quantity"]) if line else None
        rate = billing.gst_rate(company)
        next_due = open_rows.order_by("due_date").first()
        students = Student.objects.filter(school_id=tenant.school_id, status="active").count()
        staff = Staff.objects.filter(school_id=tenant.school_id, status="active").count()
        return Response(billing.plain({
            "plan": {
                "code": tenant.plan, "name": plan.name if plan else (tenant.plan or "").replace("_", " ").title(), "description": plan.description if plan else "",
                "features": plan.features if plan else [], "price": price, "gst_percent": rate, "price_with_gst": billing.money(price * (100 + rate) / 100) if price else None,
                "cycle": cycle, "cycle_label": billing.CYCLES.get(cycle, billing.CYCLES["monthly"])[1],
            },
            "status": tenant.status, "started_on": timezone.localdate(tenant.provisioned_at) if tenant.provisioned_at else None, "go_live_date": tenant.go_live_date,
            "trial_ends_at": tenant.trial_ends_at, "in_trial": bool(tenant.trial_ends_at and tenant.trial_ends_at >= today and not last),
            "paid_period": {"start": last.period_start, "end": last.period_end} if last else None,
            "next_bill_on": billing.next_period_start(tenant, last) if plan and (last or tenant.trial_ends_at or tenant.go_live_date) else None,
            "limits": [
                {"name": "Students", "used": students, "limit": billing.limit(tenant.student_seat_limit, plan and plan.default_student_seats)},
                {"name": "Staff", "used": staff, "limit": billing.limit(tenant.staff_seat_limit, plan and plan.default_staff_seats)},
                {"name": "Storage (GB)", "used": None, "limit": billing.limit(tenant.storage_cap_gb, plan and plan.default_storage_gb)},
            ],
            "outstanding": open_rows.aggregate(total=Sum("due_amount"))["total"] or 0,
            "overdue": billing.overdue(billing.visible_to_school(tenant)).aggregate(total=Sum("due_amount"))["total"] or 0,
            "next_due": {**invoice_card(next_due), "upi_link": billing.upi_link(company, next_due)} if next_due else None,
            "invoices": [invoice_card(i) for i in invoices],
            "receipts": [{
                "id": str(p.pk), "receipt_number": p.receipt_number, "paid_on": p.paid_on, "amount": p.amount, "method": p.get_method_display(), "reference_no": p.reference_no,
                "invoice_number": p.invoice.invoice_number, "reversed": bool(p.reversed_at), "reversal_reason": p.reversal_reason,
            } for p in SuperAdminInvoicePayment.objects.filter(invoice__in=billing.visible_to_school(tenant)).select_related("invoice")[:200]],
            "pay_to": {"company_name": company.company_name, "account_name": company.account_name, "bank_name": company.bank_name, "account_number": company.account_number,
                       "ifsc": company.ifsc, "upi_id": company.upi_id, "note": company.payment_note, "email": company.email, "phone": company.phone},
        }))


class MyPlanNoticeView(_MyPlan):
    """The line shown on the admin's home page while a payment is near or late."""

    def get(self, request):
        return Response(billing.plain({"notice": billing.notice_for(self.tenant())}))


class MyInvoicePdfView(_MyPlan):
    def get(self, request, pk):
        invoice = billing.visible_to_school(self.tenant()).filter(pk=pk).first()
        if invoice is None:
            raise Http404
        return pdf_response(invoice_pdf(invoice, billing.seller()), invoice.invoice_number, request.query_params.get("show"))


class MyReceiptPdfView(_MyPlan):
    def get(self, request, pk):
        payment = SuperAdminInvoicePayment.objects.select_related("invoice").filter(pk=pk, invoice__in=billing.visible_to_school(self.tenant())).first()
        if payment is None:
            raise Http404
        return pdf_response(receipt_pdf(payment, billing.seller()), payment.receipt_number or "receipt", request.query_params.get("show"))
