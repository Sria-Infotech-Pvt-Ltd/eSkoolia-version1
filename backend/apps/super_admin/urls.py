"""Super Admin Console URL Configuration.

Public-schema routes used by the Sprint 0/1 frontend contracts.
Legacy aliases are kept so older documents still resolve.
"""

from django.urls import path

from apps.tenancy import connect

from . import billing_views
from .views import (
    AuditLogExportView,
    AuditLogListView,
    BotTelemetryListView,
    BotTelemetrySummaryView,
    DashboardKPIView,
    PolicySettingsView,
    PoliciesExportView,
    PoliciesView,
    SchoolImpersonateView,
    SchoolLogoUploadView,
    SchoolResetAdminPasswordView,
    SchoolLLMListView,
    SchoolTenantDetailView,
    SchoolTenantExportXlsxView,
    SchoolTenantListView,
    SchoolTenantProvisionView,
    SchoolFormChoicesView,
    ToggleSchoolLLMView,
)

urlpatterns = [
    path("dashboard/", DashboardKPIView.as_view(), name="dashboard"),
    path("dashboard/kpis/", DashboardKPIView.as_view(), name="dashboard-kpis"),
    path("schools/", SchoolTenantListView.as_view(), name="schools"),
    path("school-tenants/", SchoolTenantListView.as_view(), name="school-tenants"),
    path("schools/form-choices/", SchoolFormChoicesView.as_view(), name="schools-form-choices"),
    path("schools/provision/", SchoolTenantProvisionView.as_view(), name="schools-provision"),
    path("schools/export-xlsx/", SchoolTenantExportXlsxView.as_view(), name="schools-export-xlsx"),
    path("school-tenants/provision/", SchoolTenantProvisionView.as_view(), name="school-tenants-provision"),
    path("schools/<str:tenant_id>/", SchoolTenantDetailView.as_view(), name="schools-detail"),
    path("schools/<str:tenant_id>/logo/", SchoolLogoUploadView.as_view(), name="schools-logo-upload"),
    path("schools/<str:tenant_id>/impersonate/", SchoolImpersonateView.as_view(), name="schools-impersonate"),
    path("schools/<str:tenant_id>/reset-admin-password/", SchoolResetAdminPasswordView.as_view(), name="schools-reset-admin-password"),
    path("school-tenants/<str:tenant_id>/", SchoolTenantDetailView.as_view(), name="school-tenants-detail"),
    path("audit/", AuditLogListView.as_view(), name="audit"),
    path("audit-logs/", AuditLogListView.as_view(), name="audit-logs"),
    path("audit/export/", AuditLogExportView.as_view(), name="audit-export"),
    path("billing/invoices/", billing_views.InvoiceListView.as_view(), name="billing-invoices"),
    path("billing/invoices/suggestion/", billing_views.InvoiceSuggestionView.as_view(), name="billing-invoice-suggestion"),
    path("billing/invoices/<uuid:invoice_id>/", billing_views.InvoiceDetailView.as_view(), name="billing-invoice-detail"),
    path("billing/invoices/<uuid:invoice_id>/pdf/", billing_views.InvoicePdfView.as_view(), name="billing-invoice-pdf"),
    path("billing/invoices/<uuid:invoice_id>/send/", billing_views.InvoiceSendView.as_view(), name="billing-invoice-send"),
    path("billing/invoices/<uuid:invoice_id>/mark-paid/", billing_views.InvoiceMarkPaidView.as_view(), name="billing-invoice-mark-paid"),
    path("billing/invoices/<uuid:invoice_id>/payments/", billing_views.InvoicePaymentsView.as_view(), name="billing-invoice-payments"),
    path("billing/invoices/<uuid:invoice_id>/payments/<uuid:payment_id>/", billing_views.InvoicePaymentDetailView.as_view(), name="billing-invoice-payment-detail"),
    path("billing/invoices/<uuid:invoice_id>/payments/<uuid:payment_id>/pdf/", billing_views.ReceiptPdfView.as_view(), name="billing-receipt-pdf"),
    path("billing/invoices/<uuid:invoice_id>/reminder/", billing_views.InvoiceReminderView.as_view(), name="billing-invoice-reminder"),
    path("billing/mrr/", billing_views.FiguresView.as_view(), name="billing-mrr"),
    path("billing/due/", billing_views.DueView.as_view(), name="billing-due"),
    path("billing/format/", billing_views.FormatView.as_view(), name="billing-format"),
    path("billing/format/logo/", billing_views.FormatLogoView.as_view(), name="billing-format-logo"),
    path("billing/format/preview/", billing_views.FormatPreviewView.as_view(), name="billing-format-preview"),
    path("billing/plans/", billing_views.PlansView.as_view(), name="billing-plans"),
    path("billing/plans/<str:code>/", billing_views.PlanDetailView.as_view(), name="billing-plan-detail"),
    path("billing/export/gstr1/", billing_views.GSTR1ExportView.as_view(), name="billing-gstr1-export"),
    # Connect with eSkoolia: the super user's side of the messages with school admins
    path("support/", connect.PlatformThreadList.as_view(), name="support"),
    path("support/unread/", connect.PlatformUnreadCount.as_view(), name="support-unread"),
    path("support/<int:pk>/", connect.PlatformThreadDetail.as_view(), name="support-thread"),
    path("support/<int:pk>/read/", connect.PlatformThreadRead.as_view(), name="support-read"),
    path("policies/", PoliciesView.as_view(), name="policies"),
    path("policies/settings/", PolicySettingsView.as_view(), name="policies-settings"),
    path("policies/export/", PoliciesExportView.as_view(), name="policies-export"),
    # LLM access management (Tasks 4 & 5)
    path("llm/schools/", SchoolLLMListView.as_view(), name="llm-schools-list"),
    path("llm/schools/<int:school_id>/", ToggleSchoolLLMView.as_view(), name="llm-schools-toggle"),
    # "Ask eSkoolia" bot telemetry
    path("bot-telemetry/", BotTelemetryListView.as_view(), name="bot-telemetry"),
    path("bot-telemetry/summary/", BotTelemetrySummaryView.as_view(), name="bot-telemetry-summary"),
]
