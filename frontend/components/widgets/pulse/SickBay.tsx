'use client';

/** Students in the sick bay now. Everything is saved on the server, so the whole office sees the same list. */
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ChevronRight, Phone, Plus, Thermometer, Trash2, X } from 'lucide-react';
import { usePermissions } from '@/hooks/usePermissions';
import { apiRequestWithRefresh } from '@/lib/api-auth';

const URL = '/api/v1/students/sick-bay/';

type Status = 'in_care' | 'contacted' | 'en_route' | 'sent_home' | 'recovered';

interface Visit {
  id: number;
  student_name: string;
  class_name: string;
  parent_phone: string;
  complaint: string;
  care_given: string;
  status: Status;
  status_label: string;
  arrived_at: string;
}

interface Found { id: number; name: string; class_name: string; admission_no: string }

/** What staff can do next from each step. The first one is the usual one. */
const NEXT: Record<Status, { to: Status; label: string }[]> = {
  in_care: [{ to: 'contacted', label: 'Tell parent' }, { to: 'recovered', label: 'Back in class' }],
  contacted: [{ to: 'en_route', label: 'Parent on the way' }, { to: 'sent_home', label: 'Sent home' }, { to: 'recovered', label: 'Back in class' }],
  en_route: [{ to: 'sent_home', label: 'Sent home' }, { to: 'recovered', label: 'Back in class' }],
  sent_home: [],
  recovered: [],
};

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
const input: React.CSSProperties = { width: '100%', fontSize: 12, padding: '7px 9px', border: '1px solid var(--bd)', borderRadius: 7, color: 'var(--ink-1)', background: 'var(--bg-1)' };
const small: React.CSSProperties = { fontSize: 11, fontWeight: 600, padding: '4px 9px', borderRadius: 7, border: '1px solid var(--bd)', background: 'var(--bg-1)', color: 'var(--ink-2)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 3 };

function AddVisit({ onDone }: { onDone: () => void }) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<Found[]>([]);
  const [student, setStudent] = useState<Found | null>(null);
  const [complaint, setComplaint] = useState('');
  const [care, setCare] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (student || text.trim().length < 2) { setFound([]); return; }
    let current = true;
    const wait = setTimeout(() => {
      apiRequestWithRefresh<{ results: Found[] }>(`${URL}students/?q=${encodeURIComponent(text.trim())}`, { silent401: true })
        .then((r) => { if (current) setFound(r.results); })
        .catch(() => { if (current) setFound([]); });
    }, 250);
    return () => { current = false; clearTimeout(wait); };
  }, [text, student]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!student) { setError('Choose the student from the list.'); return; }
    if (!complaint.trim()) { setError('Write what is wrong.'); return; }
    setBusy(true);
    try {
      await apiRequestWithRefresh(URL, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ student: student.id, complaint: complaint.trim(), care_given: care.trim() }),
      });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Please try again.');
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} style={{ display: 'grid', gap: 6, background: 'var(--bg-0)', border: '1px solid var(--bd)', borderRadius: 10, padding: 10, marginBottom: 10 }}>
      {student ? (
        <div style={{ ...input, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span><strong>{student.name}</strong> · {student.class_name}</span>
          <button type="button" aria-label="Choose another student" onClick={() => { setStudent(null); setText(''); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex' }}><X size={12} /></button>
        </div>
      ) : (
        <div>
          <input aria-label="Student" value={text} onChange={(e) => { setText(e.target.value); setError(''); }} placeholder="Student name or admission no. *" autoFocus style={input} />
          {found.map((s) => (
            <button key={s.id} type="button" onClick={() => setStudent(s)}
              style={{ display: 'block', width: '100%', textAlign: 'left', fontSize: 12, padding: '6px 9px', border: 'none', borderBottom: '1px solid var(--bd)', background: 'var(--bg-1)', color: 'var(--ink-1)', cursor: 'pointer' }}>
              {s.name} <span style={{ color: 'var(--ink-3)' }}>· {s.class_name} · {s.admission_no}</span>
            </button>
          ))}
        </div>
      )}
      <input aria-label="What is wrong" value={complaint} maxLength={200} onChange={(e) => { setComplaint(e.target.value); setError(''); }} placeholder="What is wrong? *" style={input} />
      <input aria-label="Care given" value={care} maxLength={300} onChange={(e) => setCare(e.target.value)} placeholder="Care given (optional)" style={input} />
      {error && <div role="alert" style={{ fontSize: 11.5, color: 'var(--danger)' }}>{error}</div>}
      <button type="submit" disabled={busy} style={{ ...small, justifySelf: 'end', background: 'var(--pu)', color: 'var(--bg-1)', borderColor: 'var(--pu)' }}>{busy ? 'Saving…' : 'Add to sick bay'}</button>
    </form>
  );
}

export function SickBay() {
  const { can } = usePermissions();
  const [visits, setVisits] = useState<Visit[]>([]);
  const [finished, setFinished] = useState<Visit[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [adding, setAdding] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);

  const load = useCallback(() => apiRequestWithRefresh<{ results: Visit[]; finished_today: Visit[] }>(URL, { cache: 'no-store', silent401: true })
    .then((r) => { setVisits(r.results); setFinished(r.finished_today); setState('ready'); })
    .catch(() => setState('failed')), []);
  useEffect(() => { void load(); }, [load]);

  const change = async (visit: Visit, options: RequestInit, done: (answer: { parent_messaged?: boolean } | undefined) => string) => {
    setBusy(visit.id);
    setMessage(null);
    try {
      const answer = await apiRequestWithRefresh<{ parent_messaged?: boolean } | undefined>(`${URL}${visit.id}/`, options);
      setMessage({ text: done(answer) });
      await load();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : 'Could not save. Please try again.', bad: true });
    } finally {
      setBusy(null);
    }
  };

  const move = (visit: Visit, to: Status, label: string) => change(
    visit,
    { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: to }) },
    (answer) => {
      if (answer?.parent_messaged === true) return `The parent of ${visit.student_name} has been sent a message.`;
      if (answer?.parent_messaged === false) return `This parent has no login, so no message was sent. Please call ${visit.parent_phone || 'the parent'}.`;
      return `${visit.student_name}: ${label}.`;
    });

  const shown = showAll ? visits : visits.slice(0, 4);
  return (
    <section aria-label="Sick bay" style={{ background: 'var(--bg-1)', border: '1px solid var(--bd)', borderRadius: 16, padding: 14, boxShadow: 'var(--sh-1)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10, fontWeight: 700, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          <Thermometer size={13} color="var(--danger)" /> Sick Bay{visits.length ? ` (${visits.length})` : ''}
        </span>
        {can('student_info.sick_bay.add') && (
          <button type="button" onClick={() => { setAdding((v) => !v); setMessage(null); }} style={small}>
            {adding ? <X size={11} /> : <Plus size={11} />}{adding ? 'Cancel' : 'Add'}
          </button>
        )}
      </div>

      {adding && <AddVisit onDone={() => { setAdding(false); setMessage({ text: 'Added to the sick bay.' }); void load(); }} />}
      {message && <div role="status" style={{ fontSize: 11.5, marginBottom: 8, color: message.bad ? 'var(--danger)' : 'var(--ok)' }}>{message.text}</div>}
      {state === 'loading' && <div style={{ fontSize: 12, color: 'var(--ink-3)', textAlign: 'center', padding: '12px 0' }}>Loading…</div>}
      {state === 'failed' && <div role="alert" style={{ fontSize: 12, color: 'var(--ink-2)' }}>Could not load the sick bay. <button type="button" onClick={() => void load()} style={small}>Try again</button></div>}
      {state === 'ready' && visits.length === 0 && (
        <div style={{ textAlign: 'center', padding: '10px 0', fontSize: 11.5, color: 'var(--ink-2)' }}>
          <CheckCircle2 size={20} color="var(--ok)" strokeWidth={1.5} style={{ display: 'block', margin: '0 auto 5px' }} />No students in care now
        </div>
      )}

      {shown.map((v) => (
        <div key={v.id} style={{ padding: '8px 10px', background: 'var(--bg-0)', border: '1px solid var(--bd)', borderRadius: 10, marginBottom: 6 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, color: 'var(--ink-1)' }}>
            <span><strong>{v.student_name}</strong> <span style={{ color: 'var(--ink-3)' }}>{v.class_name}</span></span>
            <span style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--ink-2)', whiteSpace: 'nowrap' }}>{v.status_label}</span>
          </div>
          <div style={{ fontSize: 11, color: 'var(--ink-3)', margin: '2px 0 6px', overflowWrap: 'anywhere' }}>
            {v.complaint}{v.care_given ? ` · ${v.care_given}` : ''} · since {time(v.arrived_at)}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {can('student_info.sick_bay.edit') && NEXT[v.status].map((step, n) => (
              <button key={step.to} type="button" disabled={busy === v.id} onClick={() => void move(v, step.to, step.label)}
                style={n ? small : { ...small, color: 'var(--pu)', borderColor: 'var(--pu)' }}>{step.label}{n === 0 && <ChevronRight size={10} />}</button>
            ))}
            {v.parent_phone && <a href={`tel:${v.parent_phone}`} aria-label={`Call the parent of ${v.student_name}`} style={{ ...small, textDecoration: 'none' }}><Phone size={10} /> {v.parent_phone}</a>}
            {v.status === 'in_care' && can('student_info.sick_bay.delete') && (
              <button type="button" aria-label={`Remove ${v.student_name}, added by mistake`} title="Added by mistake" disabled={busy === v.id} style={small}
                onClick={() => { if (window.confirm(`Remove ${v.student_name} from the sick bay? Do this only if it was added by mistake.`)) void change(v, { method: 'DELETE' }, () => 'Removed.'); }}>
                <Trash2 size={10} />
              </button>
            )}
          </div>
        </div>
      ))}
      {visits.length > 4 && <button type="button" onClick={() => setShowAll((v) => !v)} style={{ ...small, border: 'none', color: 'var(--pu)' }}>{showAll ? 'Show less' : `${visits.length - 4} more`}</button>}
      {finished.length > 0 && (
        <details style={{ fontSize: 11.5, color: 'var(--ink-2)', marginTop: 4 }}>
          <summary style={{ cursor: 'pointer' }}>Finished today ({finished.length})</summary>
          {finished.map((v) => <div key={v.id} style={{ padding: '4px 0', color: 'var(--ink-3)' }}>{v.student_name} ({v.class_name}): {v.complaint}. {v.status_label}.</div>)}
        </details>
      )}
    </section>
  );
}
