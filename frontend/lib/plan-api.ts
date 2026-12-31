/** Settings > Plan & Billing: what this school pays eSkoolia. Only the school's admin account gets an answer. */
import { apiRequestWithRefresh } from "@/lib/api-auth";

export interface PlanInvoice {
  id: string; invoice_number: string; invoice_date: string; due_date: string | null; period_start: string | null; period_end: string | null;
  what: string; status: string; days_overdue: number; total: number; paid_amount: number; due_amount: number;
}
export interface PlanReceipt { id: string; receipt_number: string; paid_on: string; amount: number; method: string; reference_no: string; invoice_number: string; reversed: boolean; reversal_reason: string }
export interface MyPlan {
  plan: { code: string; name: string; description: string; features: string[]; price: number | null; gst_percent: number; price_with_gst: number | null; cycle: string; cycle_label: string };
  status: string; started_on: string | null; go_live_date: string | null; trial_ends_at: string | null; in_trial: boolean;
  paid_period: { start: string | null; end: string | null } | null;
  next_bill_on: string | null;
  limits: { name: string; used: number | null; limit: number | null }[];
  outstanding: number; overdue: number;
  next_due: (PlanInvoice & { upi_link: string }) | null;
  invoices: PlanInvoice[];
  receipts: PlanReceipt[];
  pay_to: { company_name: string; account_name: string; bank_name: string; account_number: string; ifsc: string; upi_id: string; note: string; email: string; phone: string };
}
export interface PlanNotice { level: "due" | "overdue" | "trial"; amount: number | null; due_date: string; days: number; invoices: number }

const BASE = "/api/v1/tenancy/my-plan/";
export const fetchMyPlan = () => apiRequestWithRefresh<MyPlan>(BASE, { cache: "no-store" });
export const fetchPlanNotice = () => apiRequestWithRefresh<{ notice: PlanNotice | null }>(`${BASE}notice/`, { cache: "no-store", silent401: true }).then((answer) => answer.notice);
export const myInvoicePdf = (id: string) => `${BASE}invoices/${id}/pdf/`;
export const myReceiptPdf = (id: string) => `${BASE}receipts/${id}/pdf/`;

export const rupees = (amount: number) => `₹${Number(amount).toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(Number(amount)) ? 0 : 2, maximumFractionDigits: 2 })}`;
export const longDay = (iso: string | null) => (iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
const days = (count: number) => `${count} day${count === 1 ? "" : "s"}`;

/** The one sentence about money on the home page and at the top of Plan & Billing. */
export function noticeText({ level, amount, due_date, days: count, invoices }: PlanNotice): { lead: string; rest: string } {
  if (level === "trial") return { lead: count === 0 ? "Your free trial ends today." : `Your free trial ends in ${days(count)}.`, rest: `It runs until ${longDay(due_date)}.` };
  const what = `${rupees(amount ?? 0)} for eSkoolia`;
  if (level === "overdue") return { lead: `${what} is overdue.`, rest: `It was due on ${longDay(due_date)}, ${days(count)} ago${invoices > 1 ? ` (${invoices} unpaid invoices)` : ""}.` };
  return { lead: `${what} is due ${count === 0 ? "today" : `in ${days(count)}`}.`, rest: `Please pay by ${longDay(due_date)}.` };
}
