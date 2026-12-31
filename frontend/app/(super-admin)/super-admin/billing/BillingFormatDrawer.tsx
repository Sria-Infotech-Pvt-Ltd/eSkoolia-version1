'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { Loader2, Palette, Upload, X } from 'lucide-react';
import { AuthImage } from '@/components/shared/AuthImage';
import { getBillingFormat, previewBillingFormat, saveBillingFormat, saveBillingLogo } from '@/lib/api/super-admin/billing';
import { ApiError } from '@/lib/api-error';
import { INDIAN_STATE_OPTIONS } from '@/lib/school-choices';
import type { BillingFormat } from '@/types/super-admin';
import { Field, inputCls, mainBtnCls, monoInputCls, plainBtnCls, SectionHead } from './ui';

const TEMPLATES: { value: BillingFormat['template']; name: string; about: string }[] = [
  { value: 'modern', name: 'Modern', about: 'Coloured heading and total' },
  { value: 'classic', name: 'Classic', about: 'Boxed tables, black and white' },
  { value: 'compact', name: 'Compact', about: 'Small text, room for many lines' },
];
const areaCls = `${inputCls} h-[76px] py-2`;

/** eSkoolia's own details and the look of every invoice and receipt, with a live sample beside the form. */
export default function BillingFormatDrawer({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<BillingFormat | null>(null);
  const [saved, setSaved] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [kind, setKind] = useState<'invoice' | 'receipt'>('invoice');
  const [sample, setSample] = useState('');
  const [sampleNote, setSampleNote] = useState('');
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);

  useEffect(() => {
    if (!open) return;
    setForm(null);
    setErrors({});
    getBillingFormat().then((data) => { setForm(data); setSaved(JSON.stringify(data)); })
      .catch((err) => { toast.error(err instanceof Error ? err.message : 'Could not load the format.'); onClose(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const changed = !!form && JSON.stringify(form) !== saved;
  const close = useCallback(() => {
    if (!changed || window.confirm('Close without saving your changes?')) onClose();
  }, [changed, onClose]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  // The sample follows the typing. Nothing is saved for it.
  useEffect(() => {
    if (!open || !form) return;
    const mine = ++turn.current;
    const timer = setTimeout(() => {
      previewBillingFormat(kind, form)
        .then((file) => { if (mine === turn.current) { setSample(URL.createObjectURL(file)); setSampleNote(''); setErrors({}); } })
        .catch((err) => { if (mine === turn.current) { setSampleNote(err instanceof Error ? err.message : 'The sample could not be made.'); setErrors(reasons(err)); } });
    }, 700);
    return () => clearTimeout(timer);
  }, [open, form, kind]);
  useEffect(() => () => { if (sample) URL.revokeObjectURL(sample); }, [sample]);

  if (!open) return null;

  const set = <K extends keyof BillingFormat>(key: K, value: BillingFormat[K]) => setForm((now) => now && { ...now, [key]: value });
  const text = (key: Exclude<keyof BillingFormat, 'gst_registered' | 'notice_days' | 'missing_details' | 'template'>, label: string, more?: { hint?: string; mono?: boolean; required?: boolean; max?: number; upper?: boolean; placeholder?: string }) => (
    <Field label={label} required={more?.required} hint={more?.hint} error={errors[key]}>
      <input title={label} className={more?.mono ? monoInputCls : inputCls} value={form?.[key] ?? ''} maxLength={more?.max} placeholder={more?.placeholder}
        onChange={(e) => set(key, more?.upper ? e.target.value.toUpperCase() : e.target.value)} />
    </Field>
  );

  const save = async () => {
    if (!form || busy) return;
    setBusy(true);
    try {
      const answer = await saveBillingFormat(form);
      setForm(answer);
      setSaved(JSON.stringify(answer));
      setErrors({});
      onSaved();
      if (answer.missing_details.length) toast.info(`Saved. Still to fill in before you can send an invoice: ${answer.missing_details.join(', ')}.`);
      else { toast.success('Saved. New invoices and receipts use this format.'); onClose(); }
    } catch (err) {
      setErrors(reasons(err));
      toast.error(err instanceof Error ? err.message : 'Not saved.');
    } finally {
      setBusy(false);
    }
  };

  const changeLogo = async (file: File | null) => {
    setBusy(true);
    try {
      const { logo_url } = await saveBillingLogo(file);
      set('logo_url', logo_url);
      setSaved((now) => JSON.stringify({ ...JSON.parse(now), logo_url }));
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'The logo was not saved.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1000] flex">
      <button type="button" aria-label="Close" onClick={close} className="flex-1 bg-black/40 backdrop-blur-[2px] transition" />
      <aside className="relative flex h-full w-full max-w-[1180px] flex-col bg-[var(--bg-1)] shadow-2xl" role="dialog" aria-label="Invoice and receipt format">
        <header className="flex items-start justify-between border-b border-[var(--bd)] px-6 py-4">
          <div className="flex items-start gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-[var(--pu-soft)] text-[var(--pu-deep)]"><Palette className="h-4 w-4" /></span>
            <div>
              <h2 className="text-[18px] font-bold text-[var(--ink-1)]">Invoice &amp; receipt <span className="font-serif italic text-[var(--pu)]">Format</span></h2>
              <p className="mt-0.5 text-[12px] text-[var(--ink-2)]">Your company details and how every invoice and receipt looks, on screen, in print and as PDF.</p>
            </div>
          </div>
          <button type="button" onClick={close} className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--bd)] text-[var(--ink-2)] hover:bg-[var(--bg-3)]" aria-label="Close drawer"><X className="h-4 w-4" /></button>
        </header>

        <div className="grid flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[1fr_460px] lg:overflow-hidden">
          <div className="px-6 py-5 lg:overflow-y-auto">
            {!form ? <p className="flex items-center gap-2 text-[12.5px] text-[var(--ink-2)]"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…</p> : (
              <>
                <section className="mb-6">
                  <SectionHead num="1" title="Look" />
                  <div role="radiogroup" aria-label="Layout" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    {TEMPLATES.map((one) => (
                      <button key={one.value} type="button" role="radio" aria-checked={form.template === one.value} onClick={() => set('template', one.value)}
                        className={`rounded-xl border px-3 py-2.5 text-left ${form.template === one.value ? 'border-[var(--pu)] bg-[var(--pu-tint)]' : 'border-[var(--bd)] hover:bg-[var(--bg-3)]'}`}>
                        <span className="block text-[13px] font-semibold text-[var(--ink-1)]">{one.name}</span>
                        <span className="text-[11px] text-[var(--ink-3)]">{one.about}</span>
                      </button>
                    ))}
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field label="Logo" hint="PNG, JPG or WEBP, up to 2 MB">
                      <span className="flex h-[38px] items-center gap-2">
                        {form.logo_url && <AuthImage src={form.logo_url} alt="Your logo" className="h-[34px] max-w-[110px] rounded object-contain" />}
                        <span className={`${plainBtnCls} cursor-pointer !px-3 !py-1.5`}><Upload className="h-3.5 w-3.5" /> {form.logo_url ? 'Change' : 'Upload'}</span>
                        <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={busy}
                          onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void changeLogo(file); }} />
                        {form.logo_url && <button type="button" disabled={busy} className="text-[12px] font-semibold text-[var(--danger)]" onClick={(e) => { e.preventDefault(); void changeLogo(null); }}>Remove</button>}
                      </span>
                    </Field>
                    <Field label="Colour" hint="Used by the Modern layout" error={errors.accent_color}>
                      <span className="flex gap-2">
                        <input type="color" title="Pick a colour" className="h-[38px] w-12 rounded-lg border border-[var(--bd-2)] bg-[var(--bg-1)] p-1" value={/^#[0-9a-f]{6}$/i.test(form.accent_color) ? form.accent_color : '#000000'} onChange={(e) => set('accent_color', e.target.value.toUpperCase())} />
                        <input title="Colour code" className={monoInputCls} maxLength={7} value={form.accent_color} onChange={(e) => set('accent_color', e.target.value)} />
                      </span>
                    </Field>
                    {text('invoice_prefix', 'Invoice numbers start with', { mono: true, max: 4, upper: true, hint: `Next ones look like ${form.invoice_prefix || 'ESK'}/26-27/0001` })}
                    {text('receipt_prefix', 'Receipt numbers start with', { mono: true, max: 4, upper: true })}
                  </div>
                </section>

                <section className="mb-6">
                  <SectionHead num="2" title="Your company" />
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {text('company_name', 'Company name', { required: true, max: 255 })}
                    <Field label="State" required hint="Decides between IGST and CGST + SGST" error={errors.state}>
                      <select title="State" className={inputCls} value={form.state} onChange={(e) => set('state', e.target.value)}>
                        <option value="">Choose a state…</option>
                        {INDIAN_STATE_OPTIONS.map((one) => <option key={one.code} value={one.code}>{one.name}</option>)}
                      </select>
                    </Field>
                    <div className="sm:col-span-2">
                      <Field label="Address" required error={errors.address}><textarea title="Address" className={areaCls} value={form.address} onChange={(e) => set('address', e.target.value)} /></Field>
                    </div>
                    <Field label="Registered for GST?" hint={form.gst_registered ? 'GST is added to every invoice.' : 'No GST is added and invoices are not called tax invoices.'}>
                      <select title="Registered for GST" className={inputCls} value={form.gst_registered ? 'yes' : 'no'} onChange={(e) => set('gst_registered', e.target.value === 'yes')}>
                        <option value="yes">Yes</option>
                        <option value="no">No</option>
                      </select>
                    </Field>
                    {form.gst_registered && text('gstin', 'GSTIN', { mono: true, required: true, max: 15, upper: true })}
                    {text('pan', 'PAN', { mono: true, max: 10, upper: true })}
                    {text('email', 'Email', { max: 254 })}
                    {text('phone', 'Phone', { max: 20 })}
                    {text('website', 'Website', { max: 255 })}
                  </div>
                </section>

                <section className="mb-6">
                  <SectionHead num="3" title="How schools pay you" />
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {text('account_name', 'Account name', { max: 128 })}
                    {text('bank_name', 'Bank and branch', { max: 128 })}
                    {text('account_number', 'Account number', { mono: true, max: 34 })}
                    {text('ifsc', 'IFSC', { mono: true, max: 11, upper: true })}
                    {text('upi_id', 'UPI ID', { mono: true, max: 128, hint: 'Adds a QR code with the exact amount to the invoice.', placeholder: 'name@bank' })}
                    <Field label="Show a payment as due" hint="Days before its due date" error={errors.notice_days}>
                      <input title="Days before the due date" type="number" min={0} max={60} className={inputCls} value={form.notice_days} onChange={(e) => set('notice_days', Math.max(0, Number(e.target.value) || 0))} />
                    </Field>
                    <div className="sm:col-span-2">
                      <Field label="Note about paying" error={errors.payment_note}><textarea title="Note about paying" className={areaCls} value={form.payment_note} onChange={(e) => set('payment_note', e.target.value)} placeholder="e.g. Please write the invoice number in the transfer." /></Field>
                    </div>
                  </div>
                </section>

                <section className="mb-2">
                  <SectionHead num="4" title="Terms and signature" />
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <Field label="Usual payment terms" hint="Filled in on every new invoice. You can change them there." error={errors.terms}><textarea title="Usual payment terms" className={areaCls} value={form.terms} onChange={(e) => set('terms', e.target.value)} /></Field>
                    </div>
                    {text('signatory_name', 'Signed by', { max: 128 })}
                    {text('signatory_title', 'Position', { max: 128 })}
                    <div className="sm:col-span-2">{text('footer_note', 'Last line on the page', { max: 255 })}</div>
                  </div>
                </section>
              </>
            )}
          </div>

          <aside className="flex min-h-[520px] flex-col border-t border-[var(--bd)] bg-[var(--bg-2)] px-5 py-5 lg:border-l lg:border-t-0">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[11.5px] font-semibold uppercase tracking-wide text-[var(--ink-2)]">Sample</h3>
              <div role="group" aria-label="Sample of" className="flex gap-1.5">
                {(['invoice', 'receipt'] as const).map((one) => (
                  <button key={one} type="button" aria-pressed={kind === one} onClick={() => setKind(one)}
                    className={`rounded-lg px-3 py-1 text-[12px] font-semibold capitalize ${kind === one ? 'bg-[var(--pu)] text-white' : 'border border-[var(--bd)] bg-[var(--bg-1)] text-[var(--ink-1)]'}`}>{one}</button>
                ))}
              </div>
            </div>
            {sampleNote && <p role="alert" className="mb-2 text-[12px] text-[var(--danger)]">{sampleNote}</p>}
            {sample ? <iframe title={`Sample ${kind}`} src={`${sample}#toolbar=0&navpanes=0&view=FitH`} className="w-full flex-1 rounded-lg border border-[var(--bd)] bg-[var(--bg-1)]" />
              : !sampleNote && <p className="text-[12px] text-[var(--ink-3)]">Making the sample…</p>}
          </aside>
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-[var(--bd)] bg-[var(--bg-1)] px-6 py-3">
          <p className="text-[12px] text-[var(--ink-3)]">Invoices already sent keep the company name, address and GSTIN they were sent with.</p>
          <div className="flex gap-2">
            <button type="button" onClick={close} className={plainBtnCls}>Close</button>
            <button type="button" onClick={() => void save()} disabled={!changed || busy} className={mainBtnCls}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save format</button>
          </div>
        </footer>
      </aside>
    </div>
  );
}

/** {field: reason} from a refused save. */
function reasons(err: unknown): Record<string, string> {
  return Object.fromEntries(Object.entries((err instanceof ApiError && err.errors) || {}).map(([key, why]) => [key, String(Array.isArray(why) ? why[0] : why)]));
}
