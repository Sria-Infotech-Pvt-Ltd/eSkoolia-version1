/**
 * Super Admin Billing API Client
 * 
 * Handles billing, invoicing, and financial metrics.
 */

import {
  BillingFormat, DeliveredInvoice, Invoice, InvoiceFilters, InvoicePayment, InvoicePaymentMethod, InvoiceSuggestion, MrrData, PaginatedResponse, PaymentsDueData, PlansCatalog, SubscriptionPlan,
} from '@/types/super-admin';
import { fetchFile } from '@/lib/pdf';
import { apiRequestWithRefresh, apiRequestWithRefreshResponse } from '@/lib/api-auth';

/**
 * Fetch list of invoices with filtering and pagination
 */
export async function getInvoices(filters?: InvoiceFilters): Promise<PaginatedResponse<Invoice>> {
  try {
    const params = new URLSearchParams();

    if (filters?.page) params.append('page', filters.page.toString());
    if (filters?.page_size) params.append('page_size', filters.page_size.toString());
    if (filters?.status) params.append('status', filters.status);
    if (filters?.search) params.append('search', filters.search);
    if (filters?.school_name) params.append('school_name', filters.school_name);
    if (filters?.tenant_id) params.append('tenant_id', filters.tenant_id);
    if (filters?.date_from) params.append('date_from', filters.date_from);
    if (filters?.date_to) params.append('date_to', filters.date_to);

    const queryString = params.toString();
    const url = `/api/super-admin/billing/invoices/${queryString ? '?' + queryString : ''}`;
    return await apiRequestWithRefresh<PaginatedResponse<Invoice>>(url);
  } catch (error) {
    console.error('Error fetching invoices:', error);
    throw error;
  }
}

export const getInvoice = (invoiceId: string) => apiRequestWithRefresh<Invoice>(`/api/super-admin/billing/invoices/${invoiceId}/`);

/** What to invoice. The server fills in the names, the number, the tax and the totals. */
export interface CreateInvoicePayload {
  tenant_id: string;
  invoice_date: string;
  due_date: string;
  status: 'draft' | 'sent';
  line_items: { description: string; sac_code: string; quantity: number; unit_price: number }[];
  plan_code?: string;
  period_start?: string | null;
  period_end?: string | null;
  notes?: string;
  terms_conditions?: string;
  reverse_charge?: boolean;
  force?: boolean;
}

/**
 * Create a new invoice
 */
export async function createInvoice(data: CreateInvoicePayload): Promise<DeliveredInvoice> {
  try {
    return await apiRequestWithRefresh<DeliveredInvoice>('/api/super-admin/billing/invoices/', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  } catch (error) {
    console.error('Error creating invoice:', error);
    throw error;
  }
}

/**
 * Fetch MRR and billing metrics
 */
export async function getMrr(): Promise<MrrData> {
  try {
    return await apiRequestWithRefresh<MrrData>('/api/super-admin/billing/mrr/');
  } catch (error) {
    console.error('Error fetching MRR:', error);
    throw error;
  }
}

/**
 * Export GSTR-1 report as CSV/Excel
 */
export async function exportGstr1(dates?: { date_from?: string; date_to?: string }): Promise<Blob> {
  try {
    const chosen = Object.entries(dates ?? {}).filter((entry): entry is [string, string] => !!entry[1]);
    return await fetchFile(`/api/super-admin/billing/export/gstr1/?${new URLSearchParams(chosen)}`);
  } catch (error) {
    console.error('Error exporting GSTR-1:', error);
    throw error;
  }
}

/**
 * Trigger download of exported file
 */
export function downloadFile(blob: Blob, filename: string) {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  window.URL.revokeObjectURL(url);
  document.body.removeChild(a);
}

/**
 * Record a payment (full or partial) against an invoice.
 * Backend updates paid_amount / due_amount and derives status
 * (partially_paid vs paid).
 */
export interface RecordInvoicePaymentPayload {
  amount: number;
  paid_on?: string;
  method?: InvoicePaymentMethod;
  reference_no?: string;
  notes?: string;
}

export async function recordInvoicePayment(
  invoiceId: string,
  payload: RecordInvoicePaymentPayload
): Promise<{ payment: InvoicePayment; invoice: Invoice }> {
  return apiRequestWithRefresh<{ payment: InvoicePayment; invoice: Invoice }>(
    `/api/super-admin/billing/invoices/${invoiceId}/payments/`,
    { method: 'POST', body: JSON.stringify(payload) }
  );
}

/** A wrong entry or a bounced cheque. It stays listed as reversed and the money is due again. */
export async function reverseInvoicePayment(
  invoiceId: string,
  paymentId: string,
  reason: string
): Promise<Invoice> {
  return apiRequestWithRefresh<Invoice>(
    `/api/super-admin/billing/invoices/${invoiceId}/payments/${paymentId}/`,
    { method: 'DELETE', body: JSON.stringify({ reason }) }
  );
}

/**
 * Update editable fields of an invoice. Paid and overdue follow from the payments and the date.
 */
export interface UpdateInvoicePayload extends Partial<Pick<CreateInvoicePayload, 'line_items' | 'reverse_charge' | 'period_start' | 'period_end'>> {
  due_date?: string;
  notes?: string;
  terms_conditions?: string;
}

export async function updateInvoice(
  invoiceId: string,
  payload: UpdateInvoicePayload
): Promise<Invoice> {
  return apiRequestWithRefresh<Invoice>(
    `/api/super-admin/billing/invoices/${invoiceId}/`,
    { method: 'PATCH', body: JSON.stringify(payload) }
  );
}

/**
 * Cancel (soft-delete) an invoice.
 */
export async function cancelInvoice(invoiceId: string, reason: string): Promise<Invoice> {
  return apiRequestWithRefresh<Invoice>(
    `/api/super-admin/billing/invoices/${invoiceId}/`,
    { method: 'DELETE', body: JSON.stringify({ reason }) }
  );
}

/** Send a draft or a sent invoice again, or remind the school. Both ring its admins and email the PDF. */
export async function sendInvoice(invoiceId: string, reminder = false): Promise<DeliveredInvoice> {
  return apiRequestWithRefresh<DeliveredInvoice>(`/api/super-admin/billing/invoices/${invoiceId}/${reminder ? 'reminder' : 'send'}/`, { method: 'POST' });
}

export const invoicePdfPath = (invoiceId: string) => `/api/super-admin/billing/invoices/${invoiceId}/pdf/`;
export const receiptPdfPath = (invoiceId: string, paymentId: string) => `/api/super-admin/billing/invoices/${invoiceId}/payments/${paymentId}/pdf/`;

export async function getInvoiceSuggestion(tenantId: string, plan?: string): Promise<InvoiceSuggestion> {
  return apiRequestWithRefresh<InvoiceSuggestion>(`/api/super-admin/billing/invoices/suggestion/?${new URLSearchParams({ tenant_id: tenantId, ...(plan ? { plan } : {}) })}`);
}

export async function getPaymentsDue(): Promise<PaymentsDueData> {
  return apiRequestWithRefresh<PaymentsDueData>('/api/super-admin/billing/due/');
}

const FORMAT = '/api/super-admin/billing/format/';
export const getBillingFormat = () => apiRequestWithRefresh<BillingFormat>(FORMAT);
export const saveBillingFormat = (data: Partial<BillingFormat>) => apiRequestWithRefresh<BillingFormat>(FORMAT, { method: 'PATCH', body: JSON.stringify(data) });
export const previewBillingFormat = (kind: 'invoice' | 'receipt', data: Partial<BillingFormat>) =>
  fetchFile(`${FORMAT}preview/?kind=${kind}`, { method: 'POST', body: JSON.stringify(data) });

export async function saveBillingLogo(file: File | null): Promise<BillingFormat> {
  if (!file) return apiRequestWithRefresh<BillingFormat>(`${FORMAT}logo/`, { method: 'DELETE' });
  const body = new FormData();
  body.append('logo', file);
  return apiRequestWithRefresh<BillingFormat>(`${FORMAT}logo/`, { method: 'POST', body });
}

/**
 * Fetch subscription plans catalog (server-driven pricing).
 */
export async function getPlans(): Promise<PlansCatalog> {
  return apiRequestWithRefresh<PlansCatalog>('/api/super-admin/billing/plans/');
}

/**
 * Create a new subscription plan.
 */
export interface CreatePlanPayload {
  name: string;
  code?: string;
  description?: string;
  price_inr: number;
  billing_cycle: 'monthly' | 'yearly';
  popular?: boolean;
  features?: string[];
  sort_order?: number;
  sac_code?: string;
  is_active?: boolean;
  default_student_seats?: number | null;
  default_staff_seats?: number | null;
  default_storage_gb?: number | null;
  default_trial_days?: number | null;
}

export async function createPlan(data: CreatePlanPayload): Promise<SubscriptionPlan> {
  try {
    return await apiRequestWithRefresh<SubscriptionPlan>(
      '/api/super-admin/billing/plans/',
      {
        method: 'POST',
        body: JSON.stringify(data),
      },
    );
  } catch (error) {
    console.error('Error creating plan:', error);
    throw error;
  }
}

export type UpdatePlanPayload = Partial<Omit<CreatePlanPayload, 'code'>>;

/**
 * Update an existing subscription plan (code is immutable).
 */
export async function updatePlan(
  code: string,
  data: UpdatePlanPayload,
): Promise<SubscriptionPlan> {
  try {
    return await apiRequestWithRefresh<SubscriptionPlan>(
      `/api/super-admin/billing/plans/${encodeURIComponent(code)}/`,
      { method: 'PATCH', body: JSON.stringify(data) },
    );
  } catch (error) {
    console.error('Error updating plan:', error);
    throw error;
  }
}

/**
 * Delete a subscription plan by code.
 */
export async function deletePlan(code: string): Promise<void> {
  try {
    await apiRequestWithRefreshResponse(
      `/api/super-admin/billing/plans/${encodeURIComponent(code)}/`,
      { method: 'DELETE' },
    );
  } catch (error) {
    console.error('Error deleting plan:', error);
    throw error;
  }
}
