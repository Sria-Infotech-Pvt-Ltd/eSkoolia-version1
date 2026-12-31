/** What the billing page and its forms share. */
import { matchStateNameToCode } from '@/lib/school-choices';
import type { Invoice } from '@/types/super-admin';

export const inputCls =
  'h-[38px] w-full rounded-lg border border-[var(--bd-2)] bg-[var(--bg-1)] px-3 text-[13px] text-[var(--ink-1)] outline-none transition focus:border-[var(--pu)] focus:shadow-[0_0_0_3px_rgba(109,74,255,.12)]';
export const monoInputCls = `${inputCls} font-mono text-[12px]`;
export const lockedCls = 'cursor-not-allowed bg-[var(--bg-3)] text-[var(--ink-2)]';
export const plainBtnCls =
  'inline-flex items-center gap-2 rounded-xl border border-[var(--bd)] bg-[var(--bg-1)] px-4 py-2 text-[12.5px] font-semibold text-[var(--ink-1)] hover:bg-[var(--bg-3)] disabled:cursor-not-allowed disabled:opacity-50';
export const mainBtnCls =
  'inline-flex items-center gap-2 rounded-xl bg-[var(--pu)] px-4 py-2 text-[12.5px] font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50';

export function Field({ label, required, hint, error, children }: {
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[11.5px] font-semibold uppercase tracking-wide text-[var(--ink-2)]">
        {label} {required && <span className="text-[var(--danger)]">*</span>}
      </span>
      {children}
      {error
        ? <span className="text-[11px] font-medium text-[var(--danger)]">{error}</span>
        : hint && <span className="text-[11px] text-[var(--ink-3)]">{hint}</span>}
    </label>
  );
}

export function SectionHead({ num, title }: { num: string; title: string }) {
  return (
    <div className="mb-3 flex items-center gap-2">
      <span className="grid h-6 w-6 place-items-center rounded-md bg-[var(--pu-soft)] text-[11px] font-bold text-[var(--pu-deep)]">
        {num}
      </span>
      <h3 className="text-[14px] font-semibold text-[var(--ink-1)]">{title}</h3>
    </div>
  );
}

export function fmtINR(n: number, opts?: { compact?: boolean; symbol?: boolean; fraction?: number }) {
  const symbol = opts?.symbol !== false;
  if (opts?.compact) {
    // Indian style L / Cr abbreviations
    const abs = Math.abs(n);
    if (abs >= 1_00_00_000) return `${symbol ? '₹' : ''}${(n / 1_00_00_000).toFixed(2)}Cr`;
    if (abs >= 1_00_000) return `${symbol ? '₹' : ''}${(n / 1_00_000).toFixed(2)}L`;
    if (abs >= 1_000) return `${symbol ? '₹' : ''}${(n / 1_000).toFixed(0)}K`;
    return `${symbol ? '₹' : ''}${n.toFixed(0)}`;
  }
  const fraction = opts?.fraction ?? 2;
  return `${symbol ? '₹ ' : ''}${new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: fraction,
    maximumFractionDigits: fraction,
  }).format(Number.isFinite(n) ? n : 0)}`;
}

export function fmtDate(iso?: string | null) {
  if (!iso) return '—';
  const day = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return Number.isNaN(day.getTime()) ? iso : new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(day);
}

export const stateCode = (name?: string) => matchStateNameToCode(name) ?? '';
export const cycleShort = (cycle?: string) => (cycle === 'yearly' ? 'yr' : 'mo');
export const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

/** The tax that is on this invoice, as the server worked it out. */
export function gstOf(invoice: Invoice) {
  const tax = invoice.tax_breakdown ?? ({} as Invoice['tax_breakdown']);
  const inter = Number(tax.igst || 0) > 0;
  const total = inter ? Number(tax.igst) : Number(tax.cgst || 0) + Number(tax.sgst || 0);
  const rate = total ? Number(tax.gst_percent ?? invoice.line_items?.[0]?.gst_percent ?? Math.round((total / Number(tax.subtotal || 1)) * 100)) : 0;
  return { inter, rate, name: !total ? 'No GST' : inter ? 'IGST' : 'CGST + SGST', supply: inter ? 'Inter-state' : 'Intra-state' };
}

/** The GST lines of a summary: [name, amount]. */
export function gstLines(inter: boolean, rate: number, igst: number, cgst: number, sgst: number): [string, number][] {
  if (!rate) return [];
  return inter ? [[`IGST @ ${rate}%`, igst]] : [[`CGST @ ${rate / 2}%`, cgst], [`SGST @ ${rate / 2}%`, sgst]];
}
