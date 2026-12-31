'use client';

import { toLocalISODate } from "@/lib/local-date";
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { toast } from 'react-toastify';
import { Plus, Trash2, X, FileText, Loader2, AlertTriangle } from 'lucide-react';
import { createInvoice, getInvoiceSuggestion, getPlans, updateInvoice } from '@/lib/api/super-admin/billing';
import { getSchoolChoices } from '@/lib/api/super-admin/schools';
import { ApiError } from '@/lib/api-error';
import type { DeliveredInvoice, Invoice, InvoiceSuggestion, PlansCatalog, SchoolTenant } from '@/types/super-admin';
import { cycleShort, Field, fmtDate, fmtINR, gstLines, gstOf, inputCls, lockedCls, monoInputCls, plural, SectionHead, stateCode } from './ui';

const selectCls = inputCls;
const paise = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** `iso` moved by some days, as YYYY-MM-DD. */
function plusDays(iso: string, days: number) {
  const day = new Date(`${iso}T00:00:00`);
  day.setDate(day.getDate() + days);
  return toLocalISODate(day);
}
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

// ── Drawer ───────────────────────────────────────────────────────────────────
export interface NewInvoiceDrawerProps {
  open: boolean;
  onClose: () => void;
  onCreated: (invoice: DeliveredInvoice) => void;
  /** Opens the form with this school chosen. */
  tenantId?: string;
  /**
   * When provided, the drawer opens in **edit mode**: fields are pre-filled from this invoice.
   * Amounts can be changed while it is a draft; once sent, only the due date, notes and terms.
   */
  invoice?: Invoice | null;
}

type LineDraft = { description: string; sac_code: string; quantity: number; unit_price: number };

const blankLine = (sac = '998313'): LineDraft => ({ description: '', sac_code: sac, quantity: 1, unit_price: 0 });

export default function NewInvoiceDrawer({ open, onClose, onCreated, invoice, tenantId: startWith = '' }: NewInvoiceDrawerProps) {
  const isEditMode = !!invoice;
  /** The amounts of a sent invoice stay as they are. */
  const locked = isEditMode && invoice.status !== 'draft';
  const [schools, setSchools] = useState<SchoolTenant[]>([]);
  const [plans, setPlans] = useState<PlansCatalog | null>(null);
  const [loadingCatalogs, setLoadingCatalogs] = useState(false);

  const [tenantId, setTenantId] = useState('');
  const [planCode, setPlanCode] = useState('');
  const [suggestion, setSuggestion] = useState<InvoiceSuggestion | null>(null);
  const [invoiceDate, setInvoiceDate] = useState(toLocalISODate());
  const [dueDate, setDueDate] = useState(plusDays(toLocalISODate(), 15));
  const [period, setPeriod] = useState<{ start: string; end: string }>({ start: '', end: '' });
  const [reverseCharge, setReverseCharge] = useState(false);
  const [notes, setNotes] = useState('');
  const [terms, setTerms] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([blankLine()]);
  const [submitting, setSubmitting] = useState<'' | 'draft' | 'sent' | 'edit'>('');
  const [duplicate, setDuplicate] = useState('');
  const [forceCreate, setForceCreate] = useState(false);

  // Reset / pre-fill state every time drawer opens.
  useEffect(() => {
    if (!open) return;
    const today = toLocalISODate();
    setTenantId(invoice?.tenant_id || startWith);
    setPlanCode(invoice?.plan_code || '');
    setSuggestion(null);
    setInvoiceDate(invoice?.invoice_date || today);
    setDueDate(invoice?.due_date || plusDays(today, 15));
    setPeriod({ start: invoice?.period_start || '', end: invoice?.period_end || '' });
    setReverseCharge(!!invoice?.reverse_charge);
    setNotes(invoice?.notes || '');
    setTerms(invoice?.terms_conditions || '');
    setLines(invoice?.line_items?.length
      ? invoice.line_items.map((li) => ({ description: String(li.description ?? ''), sac_code: String(li.sac_code ?? '998313'), quantity: Number(li.quantity ?? 1), unit_price: Number(li.unit_price ?? 0) }))
      : [blankLine()]);
    setDuplicate('');
    setForceCreate(false);
  }, [open, invoice, startWith]);

  // Load schools + plans EVERY time the drawer opens so newly created plans appear.
  useEffect(() => {
    if (!open) return;
    setLoadingCatalogs(true);
    Promise.all([invoice ? Promise.resolve([]) : getSchoolChoices(), getPlans()])
      .then(([schoolList, planList]) => { setSchools(schoolList); setPlans(planList); })
      .catch((err) => toast.error(err instanceof Error ? err.message : 'Failed to load schools/plans.'))
      .finally(() => setLoadingCatalogs(false));
  }, [open, invoice]);

  const asked = useRef(''); // the school and plan last asked for: a slow answer about another one is dropped
  // The next invoice of the chosen school: its plan, the days it pays for, the price, the due date and the usual terms.
  const fill = async (school: string, plan?: string) => {
    setDuplicate('');
    setForceCreate(false);
    const mine = asked.current = `${school} ${plan ?? ''}`;
    if (!school) { setSuggestion(null); return; }
    try {
      const next = await getInvoiceSuggestion(school, plan);
      if (asked.current !== mine) return;
      setSuggestion(next);
      setPlanCode(next.plan_code);
      setPeriod({ start: next.period_start ?? '', end: next.period_end ?? '' });
      setDueDate(plusDays(invoiceDate, daysBetween(toLocalISODate(), next.due_date)));
      setTerms(next.terms);
      const { line } = next;
      if (line) setLines((now) => [{ description: line.description, sac_code: line.sac_code, quantity: line.quantity, unit_price: line.unit_price }, ...now.slice(1)]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not load the details of this school.');
    }
  };
  const chooseSchool = (id: string) => { setTenantId(id); setPlanCode(''); void fill(id); };
  const choosePlan = (code: string) => {
    setPlanCode(code);
    if (code) void fill(tenantId, code);
    else { setPeriod({ start: '', end: '' }); setLines((now) => [blankLine(plans?.sac_code), ...now.slice(1)]); }
  };
  useEffect(() => {
    if (open && !invoice && startWith) void fill(startWith);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, invoice, startWith]);

  // Esc to close
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // What the tax will be. The server works it out again when the invoice is saved.
  const subtotal = useMemo(() => paise(lines.reduce((sum, l) => sum + paise((Number(l.quantity) || 0) * (Number(l.unit_price) || 0)), 0)), [lines]);
  const saved = invoice ? gstOf(invoice) : null;
  const buyer = suggestion?.buyer ?? {
    name: invoice?.buyer_name ?? '', gstin: invoice?.buyer_gstin ?? '', state: invoice?.buyer_state ?? '', state_code: stateCode(invoice?.buyer_state), email: '', address: '',
  };
  const sellerState = suggestion?.seller_state ?? invoice?.seller_state ?? '';
  const gstPercent = saved?.rate ?? suggestion?.gst_percent ?? plans?.gst_percent ?? 18;
  const isInterState = saved ? saved.inter : !!suggestion && !suggestion.same_state;
  const igst = isInterState ? paise(subtotal * gstPercent / 100) : 0;
  const half = isInterState ? 0 : paise(subtotal * gstPercent / 200);
  const grandTotal = paise(subtotal + (reverseCharge ? 0 : igst + 2 * half));
  const taxName = !gstPercent ? 'No GST' : isInterState ? 'IGST' : 'CGST + SGST';

  // Line helpers
  const updateLine = (idx: number, patch: Partial<LineDraft>) =>
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  const addLine = () => setLines((prev) => [...prev, blankLine(plans?.sac_code || '998313')]);
  const removeLine = (idx: number) =>
    setLines((prev) => (prev.length === 1 ? prev : prev.filter((_, i) => i !== idx)));

  // Why it cannot be saved yet, or cannot be sent yet: said next to the buttons.
  const done = invoice?.status === 'paid' || invoice?.status === 'cancelled';
  const blocked = done ? `This invoice is ${invoice?.status}, so it can no longer be changed.`
    : !isEditMode && !tenantId ? 'Choose a school.'
    : !invoiceDate || !dueDate ? 'Enter both dates.'
    : dueDate < invoiceDate ? 'The due date cannot be before the invoice date.'
    : !!period.start !== !!period.end || period.end < period.start ? 'Enter the first and the last day this invoice pays for.'
    : lines.some((l) => !l.description.trim() || !(Number(l.quantity) > 0)) ? 'Every line needs a description and a quantity.'
    : subtotal <= 0 ? 'Enter the price.'
    : duplicate && !forceCreate ? 'Confirm the second invoice above, or cancel the first one.'
    : '';
  const notReady = suggestion?.missing_details.length ? `Fill in your ${suggestion.missing_details.join(', ')} in "Invoice & receipt format" before sending. A draft can be saved now.`
    : suggestion?.gst_registered && !buyer.state ? `Fill in the state of ${buyer.name} before sending: it decides which GST applies. A draft can be saved now.`
    : '';

  const handleSubmit = async (status: 'draft' | 'sent') => {
    if (blocked || submitting || (status === 'sent' && notReady)) return;
    setSubmitting(isEditMode ? 'edit' : status);
    const line_items = lines.map((l) => ({ description: l.description.trim(), sac_code: l.sac_code || plans?.sac_code || '998313', quantity: Number(l.quantity), unit_price: Number(l.unit_price) }));
    const days = { period_start: period.start || null, period_end: period.end || null };
    try {
      if (invoice) {
        const updated = await updateInvoice(String(invoice.id), {
          due_date: dueDate, notes: notes.trim(), terms_conditions: terms.trim(), ...(locked ? {} : { line_items, reverse_charge: reverseCharge, ...days }),
        });
        toast.success(`Invoice ${updated.invoice_number} updated.`);
        onCreated(updated);
      } else {
        const created = await createInvoice({
          tenant_id: tenantId, invoice_date: invoiceDate, due_date: dueDate, status, line_items, plan_code: planCode, ...days,
          notes: notes.trim(), terms_conditions: terms.trim(), reverse_charge: reverseCharge, force: forceCreate,
        });
        if (status === 'draft') toast.success(`Invoice ${created.invoice_number} saved as draft. The school does not see it yet.`);
        onCreated(created);
      }
      onClose();
    } catch (err) {
      const answer = err instanceof ApiError ? (err.details as { code?: string; detail?: string } | undefined) : undefined;
      if (answer?.code === 'duplicate_invoice') setDuplicate(answer.detail ?? 'There is already an invoice for these dates.');
      else toast.error(err instanceof Error ? err.message : 'The invoice was not saved.');
    } finally {
      setSubmitting('');
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[1000] flex">
      {/* Overlay */}
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="flex-1 bg-black/40 backdrop-blur-[2px] transition"
      />

      {/* Drawer */}
      <aside
        className="relative flex h-full w-full max-w-[1080px] flex-col bg-[var(--bg-1)] shadow-2xl"
        role="dialog"
        aria-label={isEditMode ? 'Edit invoice' : 'Create new invoice'}
      >
        {/* Header */}
        <header className="flex items-start justify-between border-b border-[var(--bd)] px-6 py-4">
          <div className="flex items-start gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-[var(--pu-soft)] text-[var(--pu-deep)]">
              <FileText className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-[18px] font-bold text-[var(--ink-1)]">
                {isEditMode ? (
                  <>Edit <span className="font-serif italic text-[var(--pu)]">Invoice</span></>
                ) : (
                  <>New <span className="font-serif italic text-[var(--pu)]">Invoice</span></>
                )}
              </h2>
              <p className="mt-0.5 text-[12px] text-[var(--ink-2)]">
                {isEditMode && invoice ? (
                  <>Invoice <span className="font-mono">{invoice.invoice_number}</span> · SAC {plans?.sac_code || '998313'} · GST {gstPercent}%</>
                ) : (
                  <>GST-compliant tax invoice · SAC {plans?.sac_code || '998313'} · GST {gstPercent}%</>
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--bd)] text-[var(--ink-2)] hover:bg-[var(--bg-3)]"
            aria-label="Close drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Body — 2-col */}
        <div className="grid flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[1fr_360px]">
          {/* Form */}
          <div className="overflow-y-auto px-6 py-5">
            {loadingCatalogs && (
              <div className="mb-4 flex items-center gap-2 rounded-lg border border-[var(--bd)] bg-[var(--bg-2)] px-3 py-2 text-[12.5px] text-[var(--ink-2)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading schools and plans…
              </div>
            )}

            {locked && (
              <div className="mb-5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 dark:border-amber-700 dark:bg-amber-950/40">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div className="flex-1 text-[12.5px] text-amber-800 dark:text-amber-300">
                    <p className="font-semibold">This invoice was sent, so its amounts stay as they are</p>
                    <p className="mt-1 text-[12px]">
                      You can change the <strong>due date</strong>, <strong>notes</strong> and <strong>payment terms</strong>. To correct an amount,
                      cancel this invoice and make a new one.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* 1. Billed to */}
            <section className="mb-6">
              <SectionHead num="1" title="Billed to" />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="School" required hint={suggestion?.unpaid ? `${plural(suggestion.unpaid, 'invoice')} of this school still to be paid.` : undefined}>
                  <select
                    title="School"
                    className={selectCls}
                    value={tenantId}
                    onChange={(e) => chooseSchool(e.target.value)}
                    disabled={isEditMode}
                  >
                    <option value="">{isEditMode ? (invoice?.school_name || invoice?.buyer_name || 'School') : 'Select a school…'}</option>
                    {schools.map((s) => (
                      <option key={s.tenant_id} value={s.tenant_id}>
                        {s.name}{s.city ? ` · ${s.city}` : ''}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field
                  label="Subscription plan"
                  hint={suggestion ? `Billed ${suggestion.cycle_label.toLowerCase()}. The days and the price below are filled in from it.` : 'Choose a school first to fill in its plan'}
                >
                  <select
                    title="Subscription plan"
                    className={selectCls}
                    value={planCode}
                    onChange={(e) => choosePlan(e.target.value)}
                    disabled={isEditMode || !tenantId}
                  >
                    <option value="">— No plan —</option>
                    {plans?.plans.map((p) => (
                      <option key={p.code} value={p.code}>{p.name} · ₹{p.price_inr.toLocaleString('en-IN')}/{cycleShort(p.billing_cycle)}</option>
                    ))}
                  </select>
                </Field>
                <Field label="GSTIN">
                  <input
                    title="GSTIN"
                    className={monoInputCls}
                    value={buyer.gstin}
                    readOnly
                    placeholder={tenantId ? 'Not registered' : 'Auto from school'}
                  />
                </Field>
                <Field label="State" hint={buyer.state_code ? `State code ${buyer.state_code}` : undefined}>
                  <input
                    title="State"
                    className={inputCls}
                    value={buyer.state}
                    readOnly
                    placeholder="Auto from school"
                  />
                </Field>
              </div>
            </section>

            {/* The server found an invoice for the same days */}
            {duplicate && (
              <div role="alert" className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-[12.5px] text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                <p className="min-w-[240px] flex-1">{duplicate}</p>
                {forceCreate ? <strong>Confirmed. You can save it now.</strong> : (
                  <button type="button" onClick={() => setForceCreate(true)} className="rounded-lg border border-amber-400 bg-amber-100 px-3 py-1.5 text-[12px] font-semibold hover:bg-amber-200 dark:border-amber-600 dark:bg-amber-900/50">
                    Make one more anyway
                  </button>
                )}
              </div>
            )}

            {/* 2. Invoice details */}
            <section className="mb-6">
              <SectionHead num="2" title="Invoice details" />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Field label="Invoice no.">
                  <input title="Invoice no." className={`${monoInputCls} ${lockedCls}`} value={invoice?.invoice_number ?? ''} readOnly tabIndex={-1} placeholder="Given when saved" />
                </Field>
                <Field label="Invoice date" required>
                  <input
                    title="Invoice date"
                    type="date"
                    className={`${inputCls} ${isEditMode ? lockedCls : ''}`}
                    value={invoiceDate}
                    onChange={(e) => {
                      const day = e.target.value;
                      if (day && invoiceDate && dueDate) setDueDate(plusDays(day, Math.max(daysBetween(invoiceDate, dueDate), 0))); // the same number of days to pay
                      setInvoiceDate(day);
                    }}
                    readOnly={isEditMode}
                  />
                </Field>
                <Field label="Due date" required>
                  <input
                    title="Due date"
                    type="date"
                    className={inputCls}
                    value={dueDate}
                    min={invoiceDate}
                    onChange={(e) => setDueDate(e.target.value)}
                  />
                </Field>
                <Field label="Pays for: first day" hint="Empty for a one-time charge">
                  <input title="First day paid for" type="date" className={`${inputCls} ${locked ? lockedCls : ''}`} value={period.start} readOnly={locked} onChange={(e) => setPeriod((now) => ({ ...now, start: e.target.value }))} />
                </Field>
                <Field label="Pays for: last day" hint={period.start && period.end ? `${fmtDate(period.start)} to ${fmtDate(period.end)}` : undefined}>
                  <input title="Last day paid for" type="date" className={`${inputCls} ${locked ? lockedCls : ''}`} value={period.end} min={period.start} readOnly={locked} onChange={(e) => setPeriod((now) => ({ ...now, end: e.target.value }))} />
                </Field>
                <Field label="Reverse charge">
                  <select
                    title="Reverse charge"
                    className={selectCls}
                    value={reverseCharge ? 'yes' : 'no'}
                    disabled={locked}
                    onChange={(e) => setReverseCharge(e.target.value === 'yes')}
                  >
                    <option value="no">No</option>
                    <option value="yes">Yes</option>
                  </select>
                </Field>
              </div>
            </section>

            {/* 3. Line items */}
            <section className="mb-6">
              <div className="mb-3 flex items-center justify-between">
                <SectionHead num="3" title="Line items" />
                {!locked && (
                  <button
                    type="button"
                    onClick={addLine}
                    className="-mt-2 inline-flex items-center gap-1.5 rounded-lg border border-[var(--bd)] bg-[var(--bg-1)] px-2.5 py-1.5 text-[12px] font-semibold text-[var(--ink-1)] hover:bg-[var(--bg-3)]"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add line
                  </button>
                )}
              </div>

              <div className="overflow-hidden rounded-xl border border-[var(--bd)]">
                <table className="w-full text-[12.5px]">
                  <thead className="bg-[var(--bg-2)] text-[11px] uppercase tracking-wide text-[var(--ink-2)]">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold">Description</th>
                      <th className="w-[104px] px-3 py-2 text-left font-semibold">SAC</th>
                      <th className="w-[92px] px-3 py-2 text-right font-semibold">Qty</th>
                      <th className="w-[120px] px-3 py-2 text-right font-semibold">Rate (₹)</th>
                      <th className="w-[116px] px-3 py-2 text-right font-semibold">Amount (₹)</th>
                      <th className="w-[40px] px-2 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line, idx) => {
                      const amount = (Number(line.quantity) || 0) * (Number(line.unit_price) || 0);
                      return (
                        <tr key={idx} className="border-t border-[var(--bd)]">
                          <td className="px-3 py-2">
                            <input
                              className={`${inputCls} h-9 ${locked ? lockedCls : ''}`}
                              value={line.description}
                              onChange={(e) => updateLine(idx, { description: e.target.value })}
                              placeholder="e.g. eSkoolia ERP, Premium plan"
                              readOnly={locked}
                            />
                          </td>
                          <td className="px-3 py-2">
                            <input
                              title="SAC code"
                              className={`${monoInputCls} h-9 ${locked ? lockedCls : ''}`}
                              value={line.sac_code}
                              inputMode="numeric"
                              maxLength={8}
                              onChange={(e) => updateLine(idx, { sac_code: e.target.value.replace(/\D/g, '') })}
                              readOnly={locked}
                            />
                          </td>
                          <td className="px-3 py-2">
                            <input
                              title="Quantity"
                              type="number"
                              min={0}
                              className={`${inputCls} h-9 text-right ${locked ? lockedCls : ''}`}
                              value={line.quantity}
                              onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) })}
                              readOnly={locked}
                            />
                          </td>
                          <td className="px-3 py-2">
                            <input
                              title="Rate"
                              type="number"
                              min={0}
                              step={0.01}
                              className={`${inputCls} h-9 text-right ${locked ? lockedCls : ''}`}
                              value={line.unit_price}
                              onChange={(e) => updateLine(idx, { unit_price: Number(e.target.value) })}
                              readOnly={locked}
                            />
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-[12.5px] text-[var(--ink-1)]">
                            {amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                          <td className="px-1 py-2 text-center">
                            <button
                              type="button"
                              onClick={() => removeLine(idx)}
                              disabled={lines.length === 1 || locked}
                              className="grid h-7 w-7 place-items-center rounded-md text-[var(--ink-3)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] disabled:cursor-not-allowed disabled:opacity-30"
                              aria-label="Remove line"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* 4. Notes & terms */}
            <section className="mb-6">
              <SectionHead num="4" title="Notes & terms" />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Notes" hint="Printed on the invoice">
                  <textarea
                    title="Notes"
                    className={`${inputCls} h-[88px] py-2`}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Any additional notes…"
                  />
                </Field>
                <Field label="Payment terms">
                  <textarea
                    title="Payment terms"
                    className={`${inputCls} h-[88px] py-2`}
                    value={terms}
                    onChange={(e) => setTerms(e.target.value)}
                  />
                </Field>
              </div>
            </section>
          </div>

          {/* Live preview / tax-logic panel */}
          <aside className="border-l border-[var(--bd)] bg-[var(--bg-2)] px-5 py-5 overflow-y-auto">
            <h4 className="mb-3 text-[11.5px] font-semibold uppercase tracking-wide text-[var(--ink-2)]">
              Tax summary
            </h4>
            <div className="space-y-2 rounded-xl border border-[var(--bd)] bg-[var(--bg-1)] px-4 py-3 text-[12.5px]">
              <Row label="Taxable value" value={fmtINR(subtotal)} />
              {gstLines(isInterState, gstPercent, igst, half, half).map(([name, amount]) => <Row key={name} label={name} value={fmtINR(amount)} accent />)}
              <div className="mt-2 border-t border-dashed border-[var(--bd)] pt-2">
                <Row label="Total payable" value={fmtINR(grandTotal)} bold />
              </div>
              {reverseCharge && <p className="mt-1 text-[11px] text-[var(--ink-3)]">Reverse charge: the school pays the GST to the government itself.</p>}
            </div>

            <h4 className="mb-3 mt-5 text-[11.5px] font-semibold uppercase tracking-wide text-[var(--ink-2)]">
              Tax logic applied
            </h4>
            <div className="space-y-2 rounded-xl border border-[var(--bd)] bg-[var(--bg-1)] px-4 py-3 text-[12.5px]">
              <Row
                label="Seller state"
                value={
                  <span className="rounded-md bg-[var(--bg-2)] px-1.5 py-0.5 font-mono text-[11.5px]">
                    {stateCode(sellerState) || '—'} {sellerState}
                  </span>
                }
              />
              <Row
                label="Buyer state"
                value={
                  <span className="rounded-md bg-[var(--bg-2)] px-1.5 py-0.5 font-mono text-[11.5px]">
                    {buyer.state_code || '—'} {buyer.state || '—'}
                  </span>
                }
              />
              <Row label="Supply type" value={isInterState ? 'Inter-state' : 'Intra-state'} />
              <Row label="Applied" value={taxName} accent />
              <Row label="Reverse charge" value={reverseCharge ? 'Yes' : 'No'} />
              <Row
                label="SAC"
                value={
                  <span className="rounded-md bg-[var(--bg-2)] px-1.5 py-0.5 font-mono text-[11.5px]">
                    {plans?.sac_code || '998313'} — {plans?.sac_description || 'Education software'}
                  </span>
                }
              />
            </div>
          </aside>
        </div>

        {/* Footer */}
        <footer className="flex items-center justify-between gap-3 border-t border-[var(--bd)] bg-[var(--bg-1)] px-6 py-3">
          <div className="text-[12.5px] text-[var(--ink-2)]">
            Total payable{' '}
            <span className="ml-1 font-serif text-[18px] font-semibold text-[var(--ink-1)]">{fmtINR(grandTotal)}</span>
            {(blocked || (!isEditMode && notReady)) && (
              <p className="text-[11.5px] text-[var(--warn)]">
                {blocked || notReady}{' '}
                {!blocked && !suggestion?.missing_details.length && <Link className="font-semibold underline" href={`/super-admin/schools/${tenantId}/edit`}>Open the school</Link>}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[var(--bd)] bg-[var(--bg-1)] px-4 py-2 text-[12.5px] font-semibold text-[var(--ink-1)] hover:bg-[var(--bg-3)]"
            >
              Cancel
            </button>
            {isEditMode ? (
              <button
                type="button"
                onClick={() => void handleSubmit('draft')}
                disabled={!!blocked || !!submitting}
                className="inline-flex items-center gap-2 rounded-xl bg-[var(--pu)] px-4 py-2 text-[12.5px] font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save changes
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void handleSubmit('draft')}
                  disabled={!!blocked || !!submitting}
                  className="rounded-xl border border-[var(--bd)] bg-[var(--bg-1)] px-4 py-2 text-[12.5px] font-semibold text-[var(--ink-1)] hover:bg-[var(--bg-3)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submitting === 'draft' ? 'Saving…' : 'Save as draft'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleSubmit('sent')}
                  disabled={!!blocked || !!submitting || !!notReady}
                  className="inline-flex items-center gap-2 rounded-xl bg-[var(--pu)] px-4 py-2 text-[12.5px] font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submitting === 'sent' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Save &amp; send to school
                </button>
              </>
            )}
          </div>
        </footer>
      </aside>
    </div>
  );
}

function Row({
  label,
  value,
  bold,
  accent,
}: {
  label: string;
  value: React.ReactNode;
  bold?: boolean;
  accent?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className={`text-[12px] text-[var(--ink-2)]`}>{label}</span>
      <span
        className={[
          bold ? 'font-serif text-[15px] font-semibold text-[var(--ink-1)]' : 'font-mono text-[12.5px] text-[var(--ink-1)]',
          accent ? 'text-[var(--pu-deep)]' : '',
        ].join(' ')}
      >
        {value}
      </span>
    </div>
  );
}
