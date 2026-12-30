'use client';

/** Students in the sick bay now, on the home page. The whole story of a visit opens beside it. */
import { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Plus, Thermometer } from 'lucide-react';
import { AddVisit } from '@/components/sick-bay/AddVisit';
import { SaidLine, StatusMenu } from '@/components/sick-bay/parts';
import { useSickBay } from '@/components/sick-bay/sickBay';
import { VisitCard } from '@/components/sick-bay/VisitCard';
import { VisitPanel } from '@/components/sick-bay/VisitPanel';
import { usePermissions } from '@/hooks/usePermissions';

const FIRST = 4;

export function SickBay() {
  const { can } = usePermissions();
  const { visits, finished, state, busy, said, setSaid, load, move, remove } = useSickBay();
  const [adding, setAdding] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const edit = can('student_info.sick_bay.edit'), bin = can('student_info.sick_bay.delete');

  return (
    <section aria-label="Sick bay" className="sb-widget">
      <header className="sb-widget__head">
        <h2><Thermometer size={13} aria-hidden="true" /> Sick Bay{visits.length > 0 && ` (${visits.length})`}</h2>
        <Link href="/students/sick-bay">Open</Link>
        {can('student_info.sick_bay.add') && !adding && <button type="button" className="erp-btn erp-btn--small" onClick={() => { setAdding(true); setSaid(null); }}><Plus size={12} /> Add</button>}
      </header>

      {adding && <AddVisit onCancel={() => setAdding(false)} onDone={(visit) => { setAdding(false); setSaid({ text: `${visit.student_name} is in the sick bay.` }); void load(); }} />}
      <SaidLine said={said} onClose={() => setSaid(null)} />
      {state === 'loading' && <p className="sb-quiet">Loading…</p>}
      {state === 'failed' && <p role="alert" className="sb-quiet">Could not load the sick bay. <button type="button" className="erp-btn erp-btn--small" onClick={() => void load()}>Try again</button></p>}
      {state === 'ready' && !visits.length && !adding && <p className="sb-quiet"><CheckCircle2 size={20} strokeWidth={1.5} aria-hidden="true" />No students in care now</p>}

      {(showAll ? visits : visits.slice(0, FIRST)).map((visit) => (
        <VisitCard key={visit.id} visit={visit} busy={busy === visit.id} onOpen={() => setOpen(visit.id)}
          onMove={edit ? (step) => void move(visit, step) : undefined} onRemove={bin ? () => void remove(visit) : undefined} />
      ))}
      {visits.length > FIRST && <button type="button" className="sb-link" onClick={() => setShowAll((was) => !was)}>{showAll ? 'Show less' : `${visits.length - FIRST} more`}</button>}

      {finished.length > 0 && (
        <details className="sb-finished">
          <summary>Finished today ({finished.length})</summary>
          {finished.map((visit) => (
            <div key={visit.id}>
              <button type="button" onClick={() => setOpen(visit.id)}><strong>{visit.student_name}</strong> {visit.class_name}<small>{visit.complaint}</small></button>
              <StatusMenu visit={visit} disabled={busy === visit.id} onPick={edit ? (step) => void move(visit, step) : undefined} />
            </div>
          ))}
        </details>
      )}
      {open !== null && <VisitPanel id={open} canEdit={edit} onClose={() => setOpen(null)} onChanged={() => void load()} />}
    </section>
  );
}
