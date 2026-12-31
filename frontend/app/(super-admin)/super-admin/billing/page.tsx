'use client';

import { toLocalISODate } from "@/lib/local-date";
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import {
  AlertTriangle,
  Ban,
  BellRing,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileText,
  Palette,
  Plus,
  Printer,
  Receipt,
  Search,
  Send,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  cancelInvoice,
  deletePlan,
  downloadFile,
  exportGstr1,
  getInvoice,
  getInvoices,
  getMrr,
  getPaymentsDue,
  getPlans,
  invoicePdfPath,
  receiptPdfPath,
  recordInvoicePayment,
  reverseInvoicePayment,
  sendInvoice,
} from '@/lib/api/super-admin/billing';
import { downloadPdf, printPdf } from '@/lib/pdf';
import type {
  DeliveredInvoice,
  Delivery,
  Invoice,
  InvoiceFilters,
  InvoicePayment,
  InvoicePaymentMethod,
  InvoiceStatus,
  MrrData,
  PaginatedResponse,
  PaymentsDueData,
  PlansCatalog,
  SchoolDue,
  SubscriptionPlan,
} from '@/types/super-admin';
import BillingFormatDrawer from './BillingFormatDrawer';
import NewInvoiceDrawer from './NewInvoiceDrawer';
import NewPlanDrawer from './NewPlanDrawer';
import PaymentsDue from './PaymentsDue';
import RecordPaymentModal, { METHODS } from './RecordPaymentModal';
import { cycleShort, fmtDate, fmtINR, gstLines, gstOf, inputCls, plainBtnCls, plural, stateCode } from './ui';

const words = (err: unknown, otherwise: string) => (err instanceof Error ? err.message : otherwise);
const methodName = (method: string) => METHODS.find((one) => one.value === method)?.label ?? method;
const PAGE_SIZE = 10;

/** Says who was really reached, so a school without an email address is not taken as told. */
function toldWords({ told, emailed, email_error }: Delivery) {
  const bell = told ? `It is on the bell of ${plural(told, 'school admin')}` : 'The school has no admin account to show it to';
  return `${bell}${emailed.length ? ` and was emailed to ${emailed.join(', ')}.` : `. No email was sent${email_error ? `: ${email_error}` : ''}.`}`;
}

// -- Sparkline -----------------------------------------------------------------
function Spark({ data, color = 'var(--pu)' }: { data: number[]; color?: string }) {
  if (!data || data.length < 2) {
    return <svg width={68} height={22} />;
  }
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const W = 68;
  const H = 22;
  const pts = data
    .map((v, i) => {
      const x = (i / (data.length - 1)) * W;
      const y = H - ((v - min) / range) * (H - 2) - 1;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={W} height={H} className="overflow-visible">
      <polyline
        points={pts}
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

// -- KPI Card ------------------------------------------------------------------
function KpiCard({
  label,
  value,
  trend,
  trendTone = 'up',
  footnote,
  spark,
  sparkColor,
}: {
  label: string;
  value: string;
  trend?: string;
  trendTone?: 'up' | 'down' | 'neutral';
  footnote?: string;
  spark?: number[];
  sparkColor?: string;
}) {
  const trendColor =
    trendTone === 'down' ? 'text-[var(--danger)]' : trendTone === 'neutral' ? 'text-[var(--ink-3)]' : 'text-emerald-600';
  return (
    <div className="rounded-2xl border border-[var(--bd)] bg-[var(--bg-1)] px-4 py-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">{label}</span>
        {spark && <Spark data={spark} color={sparkColor} />}
      </div>
      <div className="mt-1 flex items-baseline gap-1.5">
        <span className="sa-kpi-value text-[28px] leading-none text-[var(--ink-1)]">{value}</span>
        {trend && <span className={`text-xs font-semibold ${trendColor}`}>{trend}</span>}
      </div>
      {footnote && <div className="mt-2 text-[11.5px] text-[var(--ink-3)]">{footnote}</div>}
    </div>
  );
}

// -- Plan Card -----------------------------------------------------------------
function PlanCard({
  plan,
  onEdit,
  onDelete,
}: {
  plan: SubscriptionPlan;
  onEdit: (p: SubscriptionPlan) => void;
  onDelete: (p: SubscriptionPlan) => void;
}) {
  return (
    <div
      className={`group relative rounded-2xl border p-4 ${
        plan.popular
          ? 'border-[var(--pu)] bg-[var(--pu-tint)]'
          : 'border-[var(--bd)] bg-[var(--bg-1)]'
      }`}
    >
      <div className="absolute right-2 top-2 flex gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
        <button
          type="button"
          title="Edit plan"
          aria-label="Edit plan"
          onClick={() => onEdit(plan)}
          className="grid h-7 w-7 place-items-center rounded-md border border-[var(--bd)] bg-[var(--bg-1)] text-[var(--ink-2)] shadow-sm hover:bg-[var(--bg-3)]"
        >
          <Edit3 className="h-3 w-3" />
        </button>
        <button
          type="button"
          title="Delete plan"
          aria-label="Delete plan"
          onClick={() => onDelete(plan)}
          className="grid h-7 w-7 place-items-center rounded-md border border-[var(--bd)] bg-[var(--bg-1)] text-[var(--danger)] shadow-sm hover:bg-red-50"
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </div>
      <div className="flex items-start justify-between pr-16">
        <p className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-[var(--ink-2)]">
          {plan.name}
        </p>
        {plan.popular && (
          <span className="rounded-full bg-[var(--pu)] px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white">
            Popular
          </span>
        )}
      </div>
      <p className="mt-2 sa-kpi-value text-[26px] leading-none text-[var(--ink-1)]">
        {fmtINR(plan.price_inr, { fraction: 0 })}
        <span className="sa-kpi-value text-[12px] font-medium text-[var(--ink-3)]">/{cycleShort(plan.billing_cycle)}</span>
      </p>
      <p className="mt-2 text-[11.5px] leading-snug text-[var(--ink-2)]">{plan.description}</p>
    </div>
  );
}

// -- Status Chip ---------------------------------------------------------------
const STATUS_META: Record<InvoiceStatus, { label: string; dot: string; text: string }> = {
  draft: { label: 'Draft', dot: 'bg-[var(--ink-3)]', text: 'text-[var(--ink-2)]' },
  sent: { label: 'Sent', dot: 'bg-amber-500', text: 'text-amber-700' },
  partially_paid: { label: 'Partially Paid', dot: 'bg-sky-500', text: 'text-sky-700' },
  paid: { label: 'Paid', dot: 'bg-emerald-500', text: 'text-emerald-700' },
  overdue: { label: 'Overdue', dot: 'bg-[var(--danger)]', text: 'text-[var(--danger)]' },
  cancelled: { label: 'Cancelled', dot: 'bg-[var(--ink-3)]', text: 'text-[var(--ink-3)]' },
};

function StatusChip({ status, daysOverdue }: { status: InvoiceStatus; daysOverdue?: number }) {
  const m = STATUS_META[status] ?? STATUS_META.draft;
  const label = status === 'overdue' && daysOverdue ? `${m.label} · ${daysOverdue}d` : m.label;
  return (
    <span className={`inline-flex items-center gap-1.5 text-[12px] font-medium ${m.text}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${m.dot}`} />
      {label}
    </span>
  );
}

// -- Tax Logic Pill ------------------------------------------------------------
function Pill({ children, tone = 'default' }: { children: React.ReactNode; tone?: 'default' | 'purple' }) {
  const cls =
    tone === 'purple'
      ? 'bg-[var(--pu-tint)] text-[var(--pu-deep)]'
      : 'bg-[var(--bg-3)] text-[var(--ink-2)]';
  return (
    <span className={`inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-[10.5px] font-semibold ${cls}`}>
      {children}
    </span>
  );
}

// -- Tax Invoice Card ----------------------------------------------------------
function TaxInvoiceCard({
  invoice,
  onPay,
  onDownload,
  onPrint,
  onSend,
  onRemind,
  onEdit,
  onCancel,
  onReverse,
  actionBusy,
}: {
  invoice: Invoice | null;
  onPay: () => void;
  onDownload: (payment?: InvoicePayment) => void;
  onPrint: (payment?: InvoicePayment) => void;
  onSend: () => void;
  onRemind: () => void;
  onEdit: () => void;
  onCancel: () => void;
  onReverse: (payment: InvoicePayment) => void;
  actionBusy: boolean;
}) {
  if (!invoice) {
    return (
      <div className="rounded-2xl border border-dashed border-[var(--bd)] bg-[var(--bg-1)] p-10 text-center text-sm text-[var(--ink-3)]">
        No invoice selected. Click a row in &ldquo;Invoices&rdquo; to see it here.
      </div>
    );
  }
  const tax = invoice.tax_breakdown || ({} as Invoice['tax_breakdown']);
  const gst = gstOf(invoice);
  const taxRows = gstLines(gst.inter, gst.rate, Number(tax.igst || 0), Number(tax.cgst || 0), Number(tax.sgst || 0));
  const sellerCode = stateCode(invoice.seller_state);
  const buyerCode = stateCode(invoice.buyer_state);
  const due = Number(invoice.due_amount ?? 0);
  const payments = invoice.payments ?? [];
  const closed = invoice.status === 'paid' || invoice.status === 'cancelled';
  const hasMoney = payments.some((payment) => !payment.reversed_at);

  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
      {/* LEFT: Invoice body (2/3) */}
      <div
        id="invoice-shown"
        className={`relative overflow-hidden rounded-2xl border bg-[var(--bg-1)] px-6 pb-5 pt-5 xl:col-span-2 ${
          invoice.status === 'cancelled' ? 'border-rose-300' : 'border-[var(--bd)]'
        }`}
      >
        {invoice.status === 'cancelled' && (
          <>
            {/* Diagonal CANCELLED watermark */}
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
              <span className="-rotate-12 select-none rounded-md border-4 border-rose-300/80 px-6 py-2 font-serif text-[64px] font-black uppercase tracking-widest text-rose-400/40">
                Cancelled
              </span>
            </div>
            <div className="mb-3 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] text-rose-700">
              <Ban className="h-3.5 w-3.5" />
              <span>
                This invoice has been <span className="font-semibold">cancelled</span>{invoice.cancel_reason ? `: ${invoice.cancel_reason}` : ''}. Its number stays in the series. Make a new invoice to bill again.
              </span>
            </div>
          </>
        )}
        {/* Header */}
        <div className="flex items-start justify-between">
          <div>
            <h3 className="font-serif text-[28px] leading-tight text-[var(--ink-1)]">{gst.rate || invoice.seller_gstin ? 'Tax Invoice' : 'Invoice'}</h3>
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">
              <StatusChip status={invoice.status} daysOverdue={invoice.days_overdue} />
            </p>
          </div>
          <div className="flex items-start gap-2">
            <span className="mt-1 inline-flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-[#7C5BFF] to-[#5836E0] text-[12px] font-bold text-white">
              e
            </span>
            <div className="text-right">
              <p className="text-[13px] font-semibold text-[var(--ink-1)]">{invoice.seller_name || 'Your company name is not filled in'}</p>
              <p className="text-[10.5px] leading-snug text-[var(--ink-3)]">
                {invoice.seller_address && <>{invoice.seller_address}<br /></>}
                {invoice.seller_state}
              </p>
              {invoice.seller_gstin && (
                <p className="mt-1 text-[10.5px] text-[var(--ink-3)]">
                  GSTIN <span className="font-mono text-[var(--ink-2)]">{invoice.seller_gstin}</span>
                </p>
              )}
            </div>
          </div>
        </div>

        <hr className="my-4 border-[var(--bd)]" />

        {/* Billed to / Invoice details / Place of supply */}
        <div className="grid grid-cols-3 gap-5 text-[12px]">
          <div>
            <p className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-[var(--ink-3)]">Billed to</p>
            <p className="mt-1 text-[13px] font-semibold text-[var(--ink-1)]">{invoice.buyer_name || invoice.school_name}</p>
            <p className="text-[11px] leading-snug text-[var(--ink-3)]">{[invoice.buyer_address, invoice.buyer_state].filter(Boolean).join(', ')}</p>
            <p className="mt-1 text-[10.5px] text-[var(--ink-3)]">
              GSTIN <span className="font-mono text-[var(--ink-2)]">{invoice.buyer_gstin || 'Unregistered'}</span>
            </p>
            {invoice.tenant_id && (
              <p className="text-[10.5px] text-[var(--ink-3)]">
                School ID <span className="font-mono text-[var(--ink-2)]">{invoice.tenant_id}</span>
              </p>
            )}
          </div>
          <div>
            <p className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-[var(--ink-3)]">Invoice details</p>
            <p className="mt-1 text-[10.5px] text-[var(--ink-3)]">Invoice no.</p>
            <p className="font-mono text-[12px] font-semibold text-[var(--ink-1)]">{invoice.invoice_number}</p>
            <p className="mt-1 text-[10.5px] text-[var(--ink-3)]">Invoice date</p>
            <p className="text-[12px] font-semibold text-[var(--ink-1)]">{fmtDate(invoice.invoice_date)}</p>
            <p className="mt-1 text-[10.5px] text-[var(--ink-3)]">
              Due date <span className="ml-1 text-[var(--ink-1)]">{fmtDate(invoice.due_date)}</span>
            </p>
            {invoice.period_start && (
              <p className="mt-1 text-[10.5px] text-[var(--ink-3)]">
                Pays for <span className="ml-1 text-[var(--ink-1)]">{fmtDate(invoice.period_start)} to {fmtDate(invoice.period_end)}</span>
              </p>
            )}
          </div>
          <div>
            <p className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-[var(--ink-3)]">Place of supply</p>
            <p className="mt-1 text-[12px] font-semibold text-[var(--ink-1)]">
              {buyerCode && <span className="font-mono text-[var(--ink-3)]">{buyerCode} · </span>}
              {invoice.buyer_state}
            </p>
            <p className="text-[11px] text-[var(--ink-3)]">{gst.supply} supply</p>
            <p className="mt-1 text-[10.5px] text-[var(--ink-3)]">
              Reverse charge <span className="text-[var(--ink-1)]">— {invoice.reverse_charge ? 'Yes' : 'No'}</span>
            </p>
            <p className="text-[10.5px] text-[var(--ink-3)]">
              Currency <span className="text-[var(--ink-1)]">₹ INR</span>
            </p>
          </div>
        </div>

        {/* Line items */}
        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="border-b border-[var(--bd)] text-[9.5px] font-bold uppercase tracking-[0.1em] text-[var(--ink-3)]">
                <th className="pb-2 text-left">Description</th>
                <th className="pb-2 text-right">SAC</th>
                <th className="pb-2 text-right">Qty</th>
                <th className="pb-2 text-right">Rate (₹)</th>
                <th className="pb-2 text-right">Amount (₹)</th>
              </tr>
            </thead>
            <tbody>
              {invoice.line_items?.map((item, i) => (
                <tr key={i} className="align-top">
                  <td className="py-2.5">
                    <p className="text-[13px] font-medium text-[var(--ink-1)]">{item.description}</p>
                  </td>
                  <td className="py-2.5 text-right font-mono text-[var(--ink-2)]">{item.sac_code}</td>
                  <td className="py-2.5 text-right text-[var(--ink-2)]">{item.quantity}</td>
                  <td className="py-2.5 text-right text-[var(--ink-2)]">{fmtINR(Number(item.unit_price), { symbol: false })}</td>
                  <td className="py-2.5 text-right font-medium text-[var(--ink-1)]">{fmtINR(Number(item.amount), { symbol: false })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Totals */}
        <div className="mt-3 grid grid-cols-2">
          <div />
          <div className="space-y-1 text-[12px]">
            <Row label="Taxable value" value={fmtINR(Number(tax.subtotal || 0))} />
            {taxRows.map(([label, amount]) => <Row key={label} label={label} value={fmtINR(amount)} />)}
            <div className="flex items-center justify-between border-t border-[var(--bd)] pt-2 text-[13px] font-bold text-[var(--ink-1)]">
              <span>Total payable</span>
              <span>{fmtINR(Number(tax.grand_total || 0))}</span>
            </div>
            {hasMoney && <Row label="Received" value={fmtINR(Number(invoice.paid_amount ?? 0))} />}
            {hasMoney && due > 0 && <Row label="Still due" value={fmtINR(due)} />}
          </div>
        </div>

        {/* Amount in words */}
        {tax.amount_in_words && (
          <div className="mt-4 rounded-lg bg-[var(--bg-3)] px-3 py-2 text-[11.5px] text-[var(--ink-2)]">
            <span className="italic">Amount in words: </span>
            <span className="font-semibold text-[var(--ink-1)]">{tax.amount_in_words}</span>
          </div>
        )}

        {/* Payment terms + Notes */}
        <div className="mt-4 grid grid-cols-2 gap-5 text-[11px] text-[var(--ink-3)]">
          <div>
            <p className="text-[9.5px] font-bold uppercase tracking-[0.1em]">Payment terms</p>
            <p className="mt-1 leading-snug">
              Payable by {fmtDate(invoice.due_date)}. Please quote <Pill>{invoice.invoice_number}</Pill> with the payment.
              {invoice.terms_conditions && <> {invoice.terms_conditions}</>}
            </p>
          </div>
          <div className="text-right">
            <p className="text-[9.5px] font-bold uppercase tracking-[0.1em]">Notes</p>
            <p className="mt-1 leading-snug">{invoice.notes || '—'}</p>
          </div>
        </div>

        <Payments payments={payments} busy={actionBusy} onDownload={onDownload} onPrint={onPrint} onReverse={onReverse} />
      </div>

      {/* RIGHT: GST breakdown + Tax logic + Actions */}
      <div className="space-y-3 xl:col-span-1">
        {/* GST Breakdown */}
        <div className="rounded-2xl border border-[var(--bd)] bg-[var(--bg-1)] p-4">
          <p className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-[var(--ink-3)]">GST breakdown</p>
          <div className="mt-3 space-y-2 text-[12px]">
            <Row label="Taxable value" value={fmtINR(Number(tax.subtotal || 0))} />
            {taxRows.map(([label, amount]) => <Row key={label} label={label} value={fmtINR(amount)} />)}
            <div className="flex items-center justify-between border-t border-[var(--bd)] pt-2">
              <span className="font-semibold text-[var(--ink-1)]">Total invoice</span>
              <span className="font-bold text-emerald-600">{fmtINR(Number(tax.grand_total || 0))}</span>
            </div>
          </div>
        </div>

        {/* Tax Logic Applied */}
        <div className="rounded-2xl border border-[var(--bd)] bg-[var(--bg-1)] p-4">
          <p className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-[var(--ink-3)]">Tax logic applied</p>
          <div className="mt-3 space-y-1.5 text-[11.5px]">
            <LogicRow label="Seller state" right={<><Pill>{sellerCode || '—'}</Pill> <span className="ml-1 text-[var(--ink-2)]">{invoice.seller_state}</span></>} />
            <LogicRow label="Buyer state" right={<><Pill>{buyerCode || '—'}</Pill> <span className="ml-1 text-[var(--ink-2)]">{invoice.buyer_state}</span></>} />
            <LogicRow label="Supply type" right={<span className="font-semibold text-[var(--ink-1)]">{gst.supply}</span>} />
            <LogicRow label="Applied" right={<span className="font-semibold text-[var(--ink-1)]">{gst.name}</span>} />
            <LogicRow label="SAC" right={<><Pill>{invoice.line_items?.[0]?.sac_code || '998313'}</Pill></>} />
          </div>
        </div>

        {/* Actions */}
        <div className="rounded-2xl border border-[var(--bd)] bg-[var(--bg-1)] p-4">
          <p className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-[var(--ink-3)]">Invoice actions</p>
          <div className="mt-3 grid grid-cols-1 gap-1.5">
            <ActionRow icon={<Download className="h-3.5 w-3.5" />} label="Download PDF" disabled={actionBusy} onClick={() => onDownload()} />
            <ActionRow icon={<Printer className="h-3.5 w-3.5" />} label="Print" disabled={actionBusy} onClick={() => onPrint()} />
            <ActionRow
              icon={<Send className="h-3.5 w-3.5" />}
              label={invoice.status === 'draft' ? 'Send to school' : 'Send again'}
              disabled={actionBusy || invoice.status === 'cancelled'}
              onClick={onSend}
            />
            {invoice.status !== 'draft' && due > 0 && !closed && (
              <ActionRow icon={<BellRing className="h-3.5 w-3.5" />} label="Remind the school to pay" disabled={actionBusy} onClick={onRemind} />
            )}
            <ActionRow icon={<CheckCircle2 className="h-3.5 w-3.5" />} label="Record payment" disabled={actionBusy || closed} onClick={onPay} />
            <ActionRow icon={<Edit3 className="h-3.5 w-3.5" />} label="Edit invoice" disabled={actionBusy || closed} onClick={onEdit} />
            <ActionRow
              icon={<Ban className="h-3.5 w-3.5" />}
              label="Cancel invoice"
              disabled={actionBusy || closed || hasMoney}
              onClick={onCancel}
              variant="danger"
            />
          </div>
          {hasMoney && (
            <p className="mt-2 text-[10.5px] leading-snug text-[var(--ink-3)]">
              Money was received on this invoice. If a payment was entered by mistake, reverse it under Payments; then the invoice can be cancelled.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/** Every payment of the invoice with its receipt. A reversed one stays in the list. */
function Payments({ payments, busy, onDownload, onPrint, onReverse }: {
  payments: InvoicePayment[];
  busy: boolean;
  onDownload: (payment: InvoicePayment) => void;
  onPrint: (payment: InvoicePayment) => void;
  onReverse: (payment: InvoicePayment) => void;
}) {
  if (!payments.length) return null;
  const iconCls = 'grid h-7 w-7 place-items-center rounded-md border border-[var(--bd)] bg-[var(--bg-1)] text-[var(--ink-2)] hover:bg-[var(--bg-3)] disabled:opacity-40';
  return (
    <section aria-label="Payments" className="mt-5 border-t border-[var(--bd)] pt-4">
      <p className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-[var(--ink-3)]">Payments</p>
      <ul className="divide-y divide-[var(--bd)]">
        {payments.map((payment) => (
          <li key={payment.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-[12px]">
            <div className="min-w-[200px] flex-1">
              <p className={payment.reversed_at ? 'text-[var(--ink-3)] line-through' : 'font-semibold text-[var(--ink-1)]'}>{payment.receipt_number || 'Payment'} · {fmtDate(payment.paid_on)}</p>
              <p className="text-[11px] text-[var(--ink-3)]">{[methodName(payment.method), payment.reference_no, payment.received_by_username && `entered by ${payment.received_by_username}`].filter(Boolean).join(' · ')}</p>
              {payment.reversed_at && <p className="text-[11px] font-semibold text-[var(--danger)]">Reversed{payment.reversed_by_username ? ` by ${payment.reversed_by_username}` : ''}: {payment.reversal_reason}</p>}
            </div>
            <span className={`font-mono tabular-nums ${payment.reversed_at ? 'text-[var(--ink-3)] line-through' : 'font-semibold text-emerald-700'}`}>{fmtINR(Number(payment.amount))}</span>
            <span className="flex gap-1">
              <button type="button" className={iconCls} disabled={busy} title="Download receipt" aria-label={`Download receipt ${payment.receipt_number}`} onClick={() => onDownload(payment)}><Download className="h-3 w-3" /></button>
              <button type="button" className={iconCls} disabled={busy} title="Print receipt" aria-label={`Print receipt ${payment.receipt_number}`} onClick={() => onPrint(payment)}><Printer className="h-3 w-3" /></button>
              {!payment.reversed_at && <button type="button" className={iconCls} disabled={busy} title="Reverse this payment" aria-label={`Reverse payment ${payment.receipt_number}`} onClick={() => onReverse(payment)}><Undo2 className="h-3 w-3" /></button>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-[var(--ink-3)]">{label}</span>
      <span className="font-mono text-[12px] text-[var(--ink-1)]">{value}</span>
    </div>
  );
}

function LogicRow({ label, right }: { label: string; right: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-[var(--ink-3)]">{label}</span>
      <span className="flex items-center">{right}</span>
    </div>
  );
}

function ActionRow({
  icon,
  label,
  onClick,
  disabled,
  variant = 'default',
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  variant?: 'default' | 'danger';
}) {
  const isDanger = variant === 'danger';
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-[12px] font-medium transition-colors disabled:opacity-40 ${
        isDanger
          ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:hover:bg-rose-50'
          : 'border-[var(--bd)] bg-[var(--bg-1)] text-[var(--ink-1)] hover:bg-[var(--bg-3)]'
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

// -- ConfirmDialog ------------------------------------------------------------
interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  variant?: 'danger' | 'default';
  /** Asks why. The answer is kept with the change. */
  reason?: string;
  onConfirm: (reason: string) => void;
}

function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  variant = 'default',
  reason,
  onConfirm,
  onCancel,
}: ConfirmOptions & { open: boolean; onCancel: () => void }) {
  const [why, setWhy] = useState('');
  useEffect(() => { if (open) setWhy(''); }, [open]);
  if (!open) return null;
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[200] flex items-center justify-center p-4">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
        onClick={onCancel}
        aria-hidden
      />
      {/* Card */}
      <div className="relative w-full max-w-sm rounded-2xl border border-[var(--bd)] bg-[var(--bg-1)] p-6 shadow-2xl">
        <h2 className="text-[15px] font-semibold text-[var(--ink-1)]">{title}</h2>
        <p className="mt-2 text-[13px] leading-relaxed text-[var(--ink-2)]">{message}</p>
        {reason && (
          <label className="mt-3 block text-[12px] font-medium text-[var(--ink-2)]">
            Reason
            <input autoFocus className={`${inputCls} mt-1`} maxLength={255} value={why} placeholder={reason} onChange={(e) => setWhy(e.target.value)} />
          </label>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-[var(--bd)] bg-[var(--bg-1)] px-4 py-2 text-[13px] font-medium text-[var(--ink-2)] hover:bg-[var(--bg-3)]"
          >
            Go back
          </button>
          <button
            type="button"
            disabled={!!reason && !why.trim()}
            onClick={() => { onConfirm(why.trim()); onCancel(); }}
            className={`rounded-lg px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-50 ${
              variant === 'danger'
                ? 'bg-rose-600 hover:bg-rose-700'
                : 'bg-[var(--pu)] hover:bg-[var(--pu-dark)]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// -- Page ----------------------------------------------------------------------
export default function SuperAdminBillingPage() {
  const [mrr, setMrr] = useState<MrrData | null>(null);
  const [plans, setPlans] = useState<PlansCatalog | null>(null);
  const [due, setDue] = useState<PaymentsDueData | null>(null);
  const [invoices, setInvoices] = useState<PaginatedResponse<Invoice> | null>(null);
  const [failed, setFailed] = useState('');
  const [filters, setFilters] = useState<InvoiceFilters | null>(null);
  const [typed, setTyped] = useState('');
  const [schoolShown, setSchoolShown] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Invoice | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [payInvoice, setPayInvoice] = useState<Invoice | null>(null);
  const [newInvoice, setNewInvoice] = useState<{ tenantId: string } | null>(null);
  const [formatOpen, setFormatOpen] = useState(false);
  const [newPlanOpen, setNewPlanOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<SubscriptionPlan | null>(null);
  const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<(ConfirmOptions & { open: boolean }) | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const turn = useRef(0);

  const openConfirm = (opts: ConfirmOptions) =>
    setConfirmDialog({ ...opts, open: true });
  const closeConfirm = () =>
    setConfirmDialog((d) => (d ? { ...d, open: false } : null));

  const loadFigures = useCallback(async () => {
    try {
      const [figures, catalog, owing] = await Promise.all([getMrr(), getPlans(), getPaymentsDue()]);
      setMrr(figures);
      setPlans(catalog);
      setDue(owing);
    } catch (err) {
      toast.error(words(err, 'Failed to load billing data.'));
    }
  }, []);

  const loadInvoices = useCallback(async () => {
    if (!filters) return;
    const mine = ++turn.current;
    try {
      const answer = await getInvoices({ ...filters, page, page_size: PAGE_SIZE });
      if (mine !== turn.current) return; // a newer search is on its way
      setInvoices(answer);
      setFailed('');
      setSelected((now) => (now && answer.results.find((inv) => inv.id === now.id)) ?? now ?? answer.results[0] ?? null);
    } catch (err) {
      if (mine === turn.current) setFailed(words(err, 'Failed to load the invoices.'));
    }
  }, [filters, page]);

  useEffect(() => { void loadFigures(); }, [loadFigures]);
  useEffect(() => { void loadInvoices(); }, [loadInvoices]);

  // Links from the dashboard, a school or a message: ?status=overdue, ?tenant=…&school=…, ?invoice=ID, ?new=TENANT, ?format=1
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search);
    setSchoolShown(asked.get('school') ?? '');
    setFilters({ status: (asked.get('status') || undefined) as InvoiceFilters['status'], tenant_id: asked.get('tenant') || undefined });
    const invoiceId = asked.get('invoice');
    if (invoiceId) getInvoice(invoiceId).then((inv) => open(inv)).catch(() => toast.error('This invoice was not found.'));
    if (asked.get('new')) setNewInvoice({ tenantId: asked.get('new')! });
    if (asked.get('format')) setFormatOpen(true);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => show({ search: typed.trim() || undefined }), 350);
    return () => clearTimeout(timer);
  }, [typed]);

  function show(more: InvoiceFilters) {
    setFilters((now) => {
      if (!now || Object.entries(more).every(([key, value]) => now[key as keyof InvoiceFilters] === value)) return now;
      setPage(1);
      return { ...now, ...more };
    });
  }

  function open(inv: Invoice) {
    setSelected(inv);
    setTimeout(() => card.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }

  /** After every change: the invoice on the page, the list and the figures. */
  const changed = (inv: Invoice) => {
    setSelected(inv);
    void loadInvoices();
    void loadFigures();
  };

  const act = async (work: () => Promise<void>, otherwise: string) => {
    setActionBusy(true);
    try {
      await work();
    } catch (err) {
      toast.error(words(err, otherwise));
    } finally {
      setActionBusy(false);
    }
  };

  const openDue = async (owing: SchoolDue) => {
    setTyped('');
    setSchoolShown(owing.school_name);
    setFilters({ status: 'due', tenant_id: owing.tenant_id });
    setPage(1);
    await act(async () => {
      const { results } = await getInvoices({ status: 'due', tenant_id: owing.tenant_id, page_size: 100 });
      const first = [...results].sort((a, b) => a.due_date.localeCompare(b.due_date))[0];
      if (first) open(first);
    }, 'Could not open the invoices of this school.');
  };

  const handleExport = () => act(async () => {
    downloadFile(await exportGstr1({ date_from: filters?.date_from, date_to: filters?.date_to }), `gstr1-${toLocalISODate()}.xlsx`);
    toast.success(filters?.date_from || filters?.date_to ? 'Exported the invoices of the chosen dates.' : 'Exported all invoices. Choose dates in the list for one month only.');
  }, 'GSTR export failed.');

  /** The invoice, or the receipt of one payment. The paper is made by the server, so print and PDF are the same. */
  const paper = (inv: Invoice, how: 'download' | 'print', payment?: InvoicePayment) => act(async () => {
    const path = payment ? receiptPdfPath(String(inv.id), String(payment.id)) : invoicePdfPath(String(inv.id));
    await (how === 'print' ? printPdf(path) : downloadPdf(path, payment ? payment.receipt_number || 'receipt' : inv.invoice_number));
  }, 'The PDF could not be made.');

  const recordPayment = async (payload: { amount: number; paid_on: string; method: InvoicePaymentMethod; reference_no?: string; notes?: string }) => {
    if (!payInvoice) return;
    await act(async () => {
      const { invoice, payment } = await recordInvoicePayment(String(payInvoice.id), payload);
      const rest = Number(invoice.due_amount ?? 0);
      toast.success(`Receipt ${payment.receipt_number} made for ${fmtINR(Number(payment.amount))}. ${rest > 0 ? `${fmtINR(rest)} still due.` : 'The invoice is fully paid.'}`);
      setPayInvoice(null);
      changed(invoice);
      open(invoice);
    }, 'The payment was not recorded.');
  };

  const send = (inv: Invoice, reminder = false) => {
    const go = () => act(async () => {
      const answer: DeliveredInvoice = await sendInvoice(String(inv.id), reminder);
      toast.success(`${reminder ? 'Reminder' : `Invoice ${answer.invoice_number}`} sent. ${answer.delivery ? toldWords(answer.delivery) : ''}`);
      changed(answer);
    }, 'It was not sent.');
    openConfirm({
      title: reminder ? `Remind ${inv.buyer_name || inv.school_name} to pay?` : `Send invoice ${inv.invoice_number}?`,
      message: reminder
        ? `${fmtINR(Number(inv.due_amount ?? 0))} is due since or by ${fmtDate(inv.due_date)}. The school's admins see it on their bell and get an email with the invoice.`
        : `The admins of ${inv.buyer_name || inv.school_name} see it on their bell and get an email with the PDF.${inv.status === 'draft' ? ' After that its amounts can no longer be changed.' : ''}`,
      confirmLabel: reminder ? 'Send reminder' : 'Send invoice',
      onConfirm: () => void go(),
    });
  };

  const askCancel = (inv: Invoice) => openConfirm({
    title: `Cancel invoice ${inv.invoice_number}?`,
    message: 'It cannot be undone. The invoice stays in the list as cancelled, and the school no longer has to pay it.',
    confirmLabel: 'Cancel invoice',
    variant: 'danger',
    reason: 'e.g. wrong plan',
    onConfirm: (reason) => void act(async () => {
      const answer = await cancelInvoice(String(inv.id), reason);
      toast.success(`Invoice ${answer.invoice_number} cancelled.`);
      changed(answer);
    }, 'The invoice was not cancelled.'),
  });

  const askReverse = (inv: Invoice, payment: InvoicePayment) => openConfirm({
    title: `Reverse ${fmtINR(Number(payment.amount))}?`,
    message: `For a wrong entry or money that went back. Receipt ${payment.receipt_number ?? ''} stays in the list as reversed, and the amount is due again on ${inv.invoice_number}.`,
    confirmLabel: 'Reverse payment',
    variant: 'danger',
    reason: 'e.g. cheque bounced',
    onConfirm: (reason) => void act(async () => {
      const answer = await reverseInvoicePayment(String(inv.id), String(payment.id), reason);
      toast.success(`Payment reversed. ${fmtINR(Number(answer.due_amount ?? 0))} is due again.`);
      changed(answer);
    }, 'The payment was not reversed.'),
  });

  const loading = !mrr;
  const filtered = !!filters && Object.values(filters).some(Boolean);
  const monthLabel = mrr?.gst_month_label ?? '';

  return (
    <div className="space-y-5">
      {/* Header */}
      <header className="rounded-2xl border border-[var(--bd)] bg-[var(--bg-1)] px-6 py-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-[32px] font-bold leading-tight text-[var(--ink-1)]">
              Tenants &amp; <span className="font-serif italic text-[var(--pu)]">Billing</span>
            </h1>
            <p className="mt-1 max-w-3xl text-[12.5px] leading-snug text-[var(--ink-2)]">
              GST-compliant invoicing across all schools.{' '}
              {mrr?.seller_gstin && (
                <>
                  · Seller GSTIN <span className="font-mono text-[var(--ink-1)]">{mrr.seller_gstin}</span>{' '}
                </>
              )}
              {mrr?.seller_state && <> · {mrr.seller_state}.</>} Place of supply auto-detected from buyer state code · IGST for inter-state, CGST + SGST for intra-state.
            </p>
          </div>
          <div className="flex flex-shrink-0 flex-wrap items-center gap-2">
            <button type="button" onClick={() => setFormatOpen(true)} className={plainBtnCls}>
              <Palette className="h-3.5 w-3.5" />
              Invoice &amp; receipt format
            </button>
            <button
              type="button"
              onClick={() => void handleExport()}
              className="inline-flex items-center gap-2 rounded-xl border border-[var(--bd)] bg-[var(--bg-1)] px-3.5 py-2 text-[12.5px] font-semibold text-[var(--ink-1)] hover:bg-[var(--bg-3)]"
            >
              <Download className="h-3.5 w-3.5" />
              Export GSTR-1
            </button>
            <button
              type="button"
              onClick={() => setNewInvoice({ tenantId: '' })}
              className="inline-flex items-center gap-2 rounded-xl bg-[var(--pu)] px-3.5 py-2 text-[12.5px] font-semibold text-white hover:opacity-90"
            >
              <Plus className="h-3.5 w-3.5" />
              New invoice
            </button>
          </div>
        </div>
      </header>

      {!!mrr?.missing_details?.length && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-5 py-3 text-[12.5px] text-amber-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <p className="min-w-[240px] flex-1">Fill in your {mrr.missing_details.join(', ')} before you send an invoice. They are printed on every invoice.</p>
          <button type="button" onClick={() => setFormatOpen(true)} className={plainBtnCls}>Fill in now</button>
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="MRR"
          value={loading || !mrr ? '—' : fmtINR(mrr.current_mrr, { compact: true })}
          trend={
            !loading && mrr && mrr.trend_percent
              ? `${mrr.trend_percent > 0 ? '+' : ''}${mrr.trend_percent}%`
              : undefined
          }
          trendTone={(mrr?.trend_percent ?? 0) >= 0 ? 'up' : 'down'}
          footnote="Recurring · pre-GST"
          spark={mrr?.mrr_series}
          sparkColor="var(--pu)"
        />
        <KpiCard
          label={`GST Collected (${monthLabel})`}
          value={loading || !mrr ? '—' : fmtINR(mrr.gst_collected, { compact: true })}
          trend={
            !loading && mrr && (mrr.gst_trend_percent ?? 0)
              ? `${(mrr.gst_trend_percent ?? 0) > 0 ? '+' : ''}${mrr.gst_trend_percent}%`
              : undefined
          }
          trendTone={(mrr?.gst_trend_percent ?? 0) >= 0 ? 'up' : 'down'}
          footnote={
            mrr
              ? `IGST ${fmtINR(mrr.gst_igst ?? 0, { compact: true })} · CGST+SGST ${fmtINR(
                  mrr.gst_cgst_sgst ?? 0,
                  { compact: true },
                )}`
              : 'Tax collected this cycle'
          }
          spark={mrr?.gst_series}
          sparkColor="#16a34a"
        />
        <KpiCard
          label="Outstanding"
          value={loading || !mrr ? '—' : fmtINR(mrr.outstanding_amount, { compact: true })}
          trend={
            mrr?.outstanding_count
              ? `${mrr.outstanding_count} invoice${mrr.outstanding_count === 1 ? '' : 's'}`
              : undefined
          }
          trendTone="down"
          footnote={
            mrr?.overdue_count
              ? `${fmtINR(mrr.at_risk_amount, { compact: true })} overdue · ${mrr.overdue_count} invoice${mrr.overdue_count === 1 ? '' : 's'}, ${mrr.outstanding_avg_overdue_days} days on average`
              : 'Nothing overdue'
          }
          spark={mrr?.outstanding_series}
          sparkColor="var(--danger)"
        />
        <KpiCard
          label="Invoices YTD"
          value={loading || !mrr ? '—' : String(mrr.invoices_ytd ?? 0)}
          trend={mrr?.invoices_paid ? `${mrr.invoices_paid} paid` : undefined}
          trendTone="up"
          footnote={mrr?.fiscal_year_label}
          spark={mrr?.invoices_series}
          sparkColor="var(--pu)"
        />
      </div>

      {due && <PaymentsDue data={due} onOpenSchool={openDue} onMakeInvoice={(tenantId) => setNewInvoice({ tenantId })} />}

      {/* Subscription Plans */}
      <section className="rounded-2xl border border-[var(--bd)] bg-[var(--bg-1)] px-5 py-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--pu-tint)] text-[var(--pu)]">
              <Receipt className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[13px] font-semibold text-[var(--ink-1)]">Subscription plans</p>
              <p className="text-[11px] text-[var(--ink-3)]">
                India-priced · GST {plans?.gst_percent ?? 18}% under SAC{' '}
                <span className="font-mono">{plans?.sac_code ?? '998313'}</span> ({plans?.sac_description ?? 'Education software'})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setNewPlanOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--pu)] px-3 py-1.5 text-[11.5px] font-semibold text-white shadow-sm transition hover:bg-[var(--pu-deep)]"
          >
            <Plus className="h-3 w-3" /> Add plan
          </button>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {(plans?.plans ?? []).map((p) => (
            <PlanCard
              key={p.code}
              plan={p}
              onEdit={(plan) => {
                setEditingPlan(plan);
                setNewPlanOpen(true);
              }}
              onDelete={(plan) => {
                openConfirm({
                  title: `Delete plan "${plan.name}"?`,
                  message: 'It can no longer be chosen. Schools already on it keep it, and their invoices stay as they are.',
                  confirmLabel: 'Delete plan',
                  variant: 'danger',
                  onConfirm: async () => {
                    try {
                      await deletePlan(plan.code);
                      toast.success(`Plan "${plan.name}" deleted.`);
                      await loadFigures();
                    } catch (err) {
                      toast.error(words(err, 'Failed to delete plan.'));
                    }
                  },
                });
              }}
            />
          ))}
          {(!plans || plans.plans.length === 0) && (
            <div className="col-span-full py-6 text-center text-[12px] text-[var(--ink-3)]">
              {loading ? 'Loading plans…' : 'No plans configured.'}
            </div>
          )}
        </div>
      </section>

      {/* Tax Invoice + Recent Invoices */}
      <div ref={card} className="scroll-mt-4">
        <TaxInvoiceCard
          invoice={selected}
          onPay={() => setPayInvoice(selected)}
          onDownload={(payment) => selected && void paper(selected, 'download', payment)}
          onPrint={(payment) => selected && void paper(selected, 'print', payment)}
          onSend={() => selected && send(selected)}
          onRemind={() => selected && send(selected, true)}
          onEdit={() => setEditingInvoice(selected)}
          onCancel={() => selected && askCancel(selected)}
          onReverse={(payment) => selected && askReverse(selected, payment)}
          actionBusy={actionBusy}
        />
      </div>

      {/* Invoices */}
      <section className="rounded-2xl border border-[var(--bd)] bg-[var(--bg-1)] px-5 py-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--pu-tint)] text-[var(--pu)]">
              <FileText className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[13px] font-semibold text-[var(--ink-1)]">Invoices</p>
              <p className="text-[11px] text-[var(--ink-3)]">
                {invoices ? plural(invoices.count, 'invoice') : ''}{filtered ? ' found' : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleExport()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--bd)] bg-[var(--bg-1)] px-3 py-1.5 text-[11.5px] font-semibold text-[var(--ink-1)] hover:bg-[var(--bg-3)]"
          >
            <Download className="h-3 w-3" />
            Export for GSTR-1
          </button>
        </div>

        <div className="mb-3 flex flex-wrap items-center gap-2">
          <label className="relative min-w-[220px] flex-1 sm:max-w-[320px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-3)]" />
            <input type="search" aria-label="Search invoices" className={`${inputCls} !pl-9`} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Invoice, receipt or reference no., school" />
          </label>
          <select aria-label="Status" className={`${inputCls} !w-auto`} value={filters?.status ?? ''} onChange={(e) => show({ status: (e.target.value || undefined) as InvoiceFilters['status'] })}>
            <option value="">All invoices</option>
            <option value="due">To be paid</option>
            {(Object.keys(STATUS_META) as InvoiceStatus[]).map((status) => <option key={status} value={status}>{STATUS_META[status].label}</option>)}
          </select>
          <label className="flex items-center gap-1.5 text-[12px] text-[var(--ink-2)]">From <input type="date" className={`${inputCls} !w-auto`} value={filters?.date_from ?? ''} max={filters?.date_to} onChange={(e) => show({ date_from: e.target.value || undefined })} /></label>
          <label className="flex items-center gap-1.5 text-[12px] text-[var(--ink-2)]">to <input type="date" className={`${inputCls} !w-auto`} value={filters?.date_to ?? ''} min={filters?.date_from} onChange={(e) => show({ date_to: e.target.value || undefined })} /></label>
          {filtered && (
            <button type="button" onClick={() => { setTyped(''); setSchoolShown(''); setFilters({}); setPage(1); }} className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--pu)]">
              <X className="h-3 w-3" /> {schoolShown ? `Only ${schoolShown}. Show all` : 'Clear'}
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="border-b border-[var(--bd)] text-[9.5px] font-bold uppercase tracking-[0.1em] text-[var(--ink-3)]">
                <th className="py-2.5 pr-3 text-left">Invoice</th>
                <th className="py-2.5 pr-3 text-left">School · GSTIN</th>
                <th className="py-2.5 pr-3 text-left">Place of supply</th>
                <th className="py-2.5 pr-3 text-left">Issued / Due</th>
                <th className="py-2.5 pr-3 text-left">Tax</th>
                <th className="py-2.5 pr-3 text-left">Status</th>
                <th className="py-2.5 pr-3 text-right">Total</th>
                <th className="py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {!invoices && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-[12px] text-[var(--ink-3)]">{failed || 'Loading…'}</td>
                </tr>
              )}
              {invoices && invoices.results.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-[12px] text-[var(--ink-3)]">{filtered ? 'No invoice matches.' : 'No invoices yet.'}</td>
                </tr>
              )}
              {invoices?.results.map((inv) => {
                  const gst = gstOf(inv);
                  const isSel = selected?.id === inv.id;
                  const buyerCode = stateCode(inv.buyer_state);
                  const closed = inv.status === 'paid' || inv.status === 'cancelled';
                  return (
                    <tr
                      key={inv.id}
                      onClick={() => setSelected(inv)}
                      title="Click to see it above"
                      className={`cursor-pointer border-b border-[var(--bd)] align-top transition-colors hover:bg-[var(--bg-3)] ${
                        isSel ? 'bg-[var(--pu-tint)] shadow-[inset_3px_0_0_0_var(--pu)]' : inv.status === 'overdue' ? 'bg-[var(--danger-soft)]' : ''
                      }`}
                    >
                      <td className="py-3 pr-3">
                        <div className="flex items-center gap-1.5">
                          <p className="font-mono text-[12px] font-semibold text-[var(--ink-1)]">{inv.invoice_number}</p>
                        </div>
                        {inv.period_start && <p className="text-[10.5px] text-[var(--ink-3)]">{fmtDate(inv.period_start)} to {fmtDate(inv.period_end)}</p>}
                      </td>
                      <td className="py-3 pr-3">
                        <p className="text-[13px] font-medium text-[var(--ink-1)]">{inv.school_name}</p>
                        <p className="font-mono text-[10.5px] text-[var(--ink-3)]">{inv.buyer_gstin || 'Unregistered'}</p>
                      </td>
                      <td className="py-3 pr-3">
                        <p className="text-[12px] text-[var(--ink-1)]">
                          {buyerCode && <span className="font-mono text-[var(--ink-3)]">{buyerCode} · </span>}
                          {inv.buyer_state}
                        </p>
                        <p className="text-[10.5px] text-[var(--ink-3)]">{gst.supply}</p>
                      </td>
                      <td className="py-3 pr-3">
                        <p className="text-[12px] text-[var(--ink-1)]">{fmtDate(inv.invoice_date)}</p>
                        <p className="text-[10.5px] text-[var(--ink-3)]">Due {fmtDate(inv.due_date)}</p>
                      </td>
                      <td className="py-3 pr-3">
                        <Pill tone="purple">{gst.name}{gst.rate ? ` ${gst.rate}%` : ''}</Pill>
                      </td>
                      <td className="py-3 pr-3">
                        <StatusChip status={inv.status} daysOverdue={inv.days_overdue} />
                      </td>
                      <td className="py-3 pr-3 text-right">
                        <p className="sa-kpi-value font-mono tabular-nums text-[13.5px] text-[var(--ink-1)]">
                          {fmtINR(Number(inv.tax_breakdown?.grand_total || 0))}
                        </p>
                        {Number(inv.due_amount ?? 0) > 0 && inv.status !== 'cancelled' && (
                          <p className="font-mono tabular-nums text-[10.5px] text-amber-700">
                            Due {fmtINR(Number(inv.due_amount ?? 0), { symbol: false })}
                          </p>
                        )}
                      </td>
                      <td className="py-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            title="See the invoice"
                            aria-label={`See invoice ${inv.invoice_number}`}
                            onClick={() => open(inv)}
                            className="grid h-7 w-7 place-items-center rounded-md border border-[var(--bd)] bg-[var(--bg-1)] text-[var(--pu)] hover:bg-[var(--pu-tint)]"
                          >
                            <Eye className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="Download PDF"
                            aria-label={`Download invoice ${inv.invoice_number}`}
                            onClick={() => void paper(inv, 'download')}
                            className="grid h-7 w-7 place-items-center rounded-md border border-[var(--bd)] bg-[var(--bg-1)] text-[var(--ink-2)] hover:bg-[var(--bg-3)]"
                          >
                            <Download className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title={inv.status === 'paid' ? 'Already paid' : inv.status === 'cancelled' ? 'Cancelled invoice' : 'Record payment'}
                            aria-label={`Record payment on ${inv.invoice_number}`}
                            disabled={actionBusy || closed}
                            onClick={() => setPayInvoice(inv)}
                            className="grid h-7 w-7 place-items-center rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-40 disabled:hover:bg-emerald-50"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title={inv.status === 'cancelled' ? 'Already cancelled' : Number(inv.paid_amount) > 0 ? 'Money was received on it. Reverse the payment first.' : 'Cancel invoice'}
                            aria-label={`Cancel invoice ${inv.invoice_number}`}
                            disabled={actionBusy || closed || Number(inv.paid_amount) > 0}
                            onClick={() => askCancel(inv)}
                            className="grid h-7 w-7 place-items-center rounded-md border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:opacity-40 disabled:hover:bg-rose-50"
                          >
                            <Ban className="h-3 w-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
        {invoices && invoices.count > PAGE_SIZE && (
          <div className="mt-3 flex items-center justify-end gap-2 text-[12px] text-[var(--ink-2)]">
            Page {page} of {Math.ceil(invoices.count / PAGE_SIZE)}
            <button type="button" className={plainBtnCls} disabled={page === 1} onClick={() => setPage(page - 1)}>Newer</button>
            <button type="button" className={plainBtnCls} disabled={page * PAGE_SIZE >= invoices.count} onClick={() => setPage(page + 1)}>Older</button>
          </div>
        )}
      </section>

      <NewInvoiceDrawer
        open={!!newInvoice || !!editingInvoice}
        invoice={editingInvoice}
        tenantId={newInvoice?.tenantId}
        onClose={() => {
          setNewInvoice(null);
          setEditingInvoice(null);
        }}
        onCreated={(inv) => {
          if (inv.delivery) toast.success(`Invoice ${inv.invoice_number} sent. ${toldWords(inv.delivery)}`);
          changed(inv);
        }}
      />

      <BillingFormatDrawer open={formatOpen} onClose={() => setFormatOpen(false)} onSaved={() => void loadFigures()} />

      <NewPlanDrawer
        open={newPlanOpen}
        existing={editingPlan}
        gstPercent={plans?.gst_percent}
        onClose={() => {
          setNewPlanOpen(false);
          setEditingPlan(null);
        }}
        onCreated={() => {
          setEditingPlan(null);
          void loadFigures();
        }}
      />

      {confirmDialog && (
        <ConfirmDialog
          open={confirmDialog.open}
          title={confirmDialog.title}
          message={confirmDialog.message}
          confirmLabel={confirmDialog.confirmLabel}
          variant={confirmDialog.variant}
          reason={confirmDialog.reason}
          onConfirm={confirmDialog.onConfirm}
          onCancel={closeConfirm}
        />
      )}

      {payInvoice && (
        <RecordPaymentModal
          invoice={payInvoice}
          busy={actionBusy}
          onClose={() => setPayInvoice(null)}
          onSubmit={recordPayment}
        />
      )}
    </div>
  );
}
