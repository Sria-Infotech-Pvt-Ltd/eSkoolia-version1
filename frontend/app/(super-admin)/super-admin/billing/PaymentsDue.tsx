'use client';

import { AlertTriangle, CalendarClock } from 'lucide-react';
import type { PaymentsDueData, SchoolDue } from '@/types/super-admin';
import { fmtDate, fmtINR, plural } from './ui';

const LEVEL: Record<SchoolDue['level'], { dot: string; text: string }> = {
  overdue: { dot: 'bg-[var(--danger)]', text: 'text-[var(--danger)]' },
  soon: { dot: 'bg-amber-500', text: 'text-amber-700' },
  later: { dot: 'bg-[var(--ink-3)]', text: 'text-[var(--ink-2)]' },
};

const dueWords = (due: SchoolDue) => (due.level === 'overdue' ? `Overdue by ${plural(due.days_overdue, 'day')}` : `Due by ${fmtDate(due.due_date)}`);

/** Which schools owe money, the longest overdue first, and which schools should get their next invoice. */
export default function PaymentsDue({ data, onOpenSchool, onMakeInvoice }: {
  data: PaymentsDueData;
  onOpenSchool: (due: SchoolDue) => void;
  onMakeInvoice: (tenantId: string) => void;
}) {
  const late = data.owing.filter((due) => due.level === 'overdue');
  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
      <section aria-label="Payments due" className={`rounded-2xl border bg-[var(--bg-1)] px-5 py-4 ${late.length ? 'border-[var(--danger)]' : 'border-[var(--bd)]'}`}>
        <Head icon={<AlertTriangle className="h-4 w-4" />} danger={late.length > 0} title="Payments due"
          sub={late.length ? `${plural(late.length, 'school')} overdue: ${fmtINR(late.reduce((sum, due) => sum + due.overdue_amount, 0))}` : data.owing.length ? 'Nothing is overdue.' : 'Every sent invoice is paid.'} />
        <ul className="max-h-[280px] divide-y divide-[var(--bd)] overflow-y-auto">
          {data.owing.map((due) => (
            <li key={due.tenant_id} className="flex items-center gap-3 py-2.5">
              <span className={`h-2 w-2 shrink-0 rounded-full ${LEVEL[due.level].dot}`} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium text-[var(--ink-1)]">{due.school_name}</p>
                <p className={`text-[11px] ${LEVEL[due.level].text}`}>{dueWords(due)}{due.invoices > 1 ? ` · ${due.invoices} invoices` : ''}{due.status === 'suspended' ? ' · suspended' : ''}</p>
              </div>
              <span className="font-mono text-[12.5px] font-semibold tabular-nums text-[var(--ink-1)]">{fmtINR(due.due_amount)}</span>
              <RowButton label={due.invoices > 1 ? 'Open invoices' : 'Open invoice'} about={due.school_name} onClick={() => onOpenSchool(due)} />
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Next invoices" className="rounded-2xl border border-[var(--bd)] bg-[var(--bg-1)] px-5 py-4">
        <Head icon={<CalendarClock className="h-4 w-4" />} title="Next invoices to make"
          sub={data.renewals.length ? `${plural(data.renewals.length, 'school')} on a paid plan without an invoice for the coming days.` : 'Every school on a paid plan has its invoice.'} />
        <ul className="max-h-[280px] divide-y divide-[var(--bd)] overflow-y-auto">
          {data.renewals.map((next) => (
            <li key={next.tenant_id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium text-[var(--ink-1)]">{next.school_name}</p>
                <p className="text-[11px] text-[var(--ink-2)]">{next.plan} · {next.first ? 'first invoice' : 'next'} from {fmtDate(next.next_bill_on)}</p>
              </div>
              <span className="font-mono text-[12.5px] tabular-nums text-[var(--ink-1)]">{fmtINR(next.amount)}</span>
              <RowButton label="Make invoice" about={next.school_name} onClick={() => onMakeInvoice(next.tenant_id)} />
            </li>
          ))}
        </ul>
        {data.renewals.length > 0 && <p className="mt-2 text-[11px] text-[var(--ink-3)]">Before GST. You see the invoice before anything is sent.</p>}
      </section>
    </div>
  );
}

function Head({ icon, title, sub, danger }: { icon: React.ReactNode; title: string; sub: string; danger?: boolean }) {
  return (
    <div className="mb-2 flex items-center gap-2">
      <span className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${danger ? 'bg-[var(--danger-soft)] text-[var(--danger)]' : 'bg-[var(--pu-tint)] text-[var(--pu)]'}`}>{icon}</span>
      <div>
        <p className="text-[13px] font-semibold text-[var(--ink-1)]">{title}</p>
        <p className={`text-[11px] ${danger ? 'font-semibold text-[var(--danger)]' : 'text-[var(--ink-3)]'}`}>{sub}</p>
      </div>
    </div>
  );
}

function RowButton({ label, about, onClick }: { label: string; about: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={`${label}: ${about}`}
      className="shrink-0 rounded-xl border border-[var(--bd)] bg-[var(--bg-1)] px-3 py-1.5 text-[11.5px] font-semibold text-[var(--ink-1)] hover:bg-[var(--bg-3)]">
      {label}
    </button>
  );
}
