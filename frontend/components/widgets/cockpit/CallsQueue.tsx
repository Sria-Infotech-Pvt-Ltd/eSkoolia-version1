'use client';

/** Calls to make. Whom to call is searched, not typed: the parent and the number come from the student's profile. */
import { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Check, MessageCircle, Phone, Plus, StickyNote, Trash2, X } from 'lucide-react';
import { Quick } from '@/components/sick-bay/parts';
import { StudentSearch, type Contact, type FoundStudent } from '@/components/students/StudentSearch';
import { useMyList } from '@/hooks/useMyList';

const URL = '/api/ai/calls-queue/';
const URGENCY = [['low', 'Low'], ['normal', 'Normal'], ['high', 'High'], ['emergency', 'Emergency']] as const;
const TONE = { low: '', normal: ' erp-badge--info', high: ' erp-badge--warn', emergency: ' erp-badge--bad' };
const REASONS = ['Fee is due', 'Absent today', 'Not well', 'Documents missing', 'Meet the teacher', 'Transport'];
const OTHERS = ['Parent', 'Vendor', 'Staff', 'Visitor', 'Other'];

interface Call {
  id: number;
  name: string;
  role: string;
  reason: string;
  phone: string;
  student: number | null;
  student_name: string;
  urgency: (typeof URGENCY)[number][0];
  isEmergency: boolean;
  notes?: string;
  done?: boolean;
}

/** wa.me needs the country code; a number of ten digits is an Indian one. */
export const whatsApp = (phone: string) => {
  const digits = phone.replace(/\D/g, '').replace(/^0+/, '');
  return `https://wa.me/${digits.length === 10 ? `91${digits}` : digits}`;
};

const EMPTY = { name: '', role: 'Parent', phone: '', reason: '', urgency: 'normal' as Call['urgency'] };

function AddCall({ onAdd, onCancel }: { onAdd: (call: Partial<Call>) => Promise<boolean>; onCancel: () => void }) {
  const [student, setStudent] = useState<FoundStudent | null>(null);
  const [picked, setPicked] = useState(false); // someone from the search, or typed by hand
  const [byHand, setByHand] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const put = (values: Partial<typeof EMPTY>) => { setForm((now) => ({ ...now, ...values })); setError(''); };
  const choose = (contact: Contact) => put({ name: contact.name, role: contact.relation, phone: contact.phone });
  const again = () => { setStudent(null); setPicked(false); setByHand(false); setForm(EMPTY); setError(''); };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.name.trim()) { setError(student?.contacts.length ? 'Choose whom to call.' : 'Write the name of the person to call.'); return; }
    if (!form.reason.trim()) { setError('Choose or write the reason.'); return; }
    setBusy(true);
    const saved = await onAdd({ ...form, name: form.name.trim(), reason: form.reason.trim(), phone: form.phone.trim(), student: student?.id ?? null, isEmergency: form.urgency === 'emergency' });
    if (!saved) setBusy(false);
  };

  return (
    <form className="sb-add" onSubmit={save} aria-label="New call">
      {!picked && !byHand && (
        <>
          <StudentSearch url={`${URL}people/`} label="Whom to call" placeholder="Student, parent, staff or phone" autoFocus onPick={(found) => {
            setPicked(true);
            if (found.kind === 'staff') { put({ name: found.staff.name, role: found.staff.role, phone: found.staff.phone }); return; }
            setStudent(found.student);
            if (found.student.contacts[0]) choose(found.student.contacts[0]);
          }} />
          <button type="button" className="sb-link cq-hand" onClick={() => setByHand(true)}>Someone else, such as a vendor</button>
        </>
      )}
      {picked && (
        <div className="sb-picked">
          <div>
            <strong>{student ? student.name : form.name}</strong> <span>{student ? student.class_name : form.role}</span>
            {!student && <small>{form.phone}</small>}
          </div>
          <button type="button" aria-label="Choose someone else" onClick={again}><X size={14} /></button>
        </div>
      )}
      {student && (student.contacts.length ? (
        <div className="cq-contacts" role="radiogroup" aria-label="Whom to call">
          {student.contacts.map((contact) => (
            <label key={contact.phone}>
              <input type="radio" name="contact" checked={form.phone === contact.phone} onChange={() => choose(contact)} />
              <span><strong>{contact.name}</strong><small>{contact.relation}, {contact.phone}</small></span>
            </label>
          ))}
        </div>
      ) : <p className="sb-error">No phone number on this student&apos;s profile. Write one below.</p>)}
      {(byHand || (student && !student.contacts.length)) && (
        <>
          <div className="sb-row">
            <input aria-label="Name" value={form.name} maxLength={255} onChange={(e) => put({ name: e.target.value })} placeholder="Name *" autoFocus />
            <select aria-label="Who" value={form.role} onChange={(e) => put({ role: e.target.value })}>{OTHERS.map((role) => <option key={role}>{role}</option>)}</select>
          </div>
          <input aria-label="Phone" inputMode="tel" value={form.phone} maxLength={32} onChange={(e) => put({ phone: e.target.value.replace(/[^\d+ -]/g, '') })} placeholder="Phone" />
        </>
      )}
      {(picked || byHand) && (
        <>
          <div className="sb-field"><span>Reason *</span>
            <Quick label="Common reasons" words={REASONS} value={form.reason} onChange={(reason) => put({ reason })} />
            <input aria-label="Reason" value={form.reason} maxLength={300} onChange={(e) => put({ reason: e.target.value })} placeholder="Or write it here" />
          </div>
          <div className="sb-field"><span>How urgent?</span>
            <div className="sb-quick" role="group" aria-label="How urgent">
              {URGENCY.map(([key, label]) => <button key={key} type="button" aria-pressed={form.urgency === key} onClick={() => put({ urgency: key })}>{label}</button>)}
            </div>
          </div>
        </>
      )}
      {error && <p role="alert" className="sb-error">{error}</p>}
      <div className="sb-add__end">
        <button type="button" className="erp-btn erp-btn--small" onClick={byHand ? again : onCancel}>{byHand ? 'Back to search' : 'Cancel'}</button>
        {(picked || byHand) && <button type="submit" className="erp-btn erp-btn--small erp-btn--primary" disabled={busy}>{busy ? 'Saving…' : 'Add to queue'}</button>}
      </div>
    </form>
  );
}

export function CallsQueue() {
  const { items, loading, error, load, add, change, remove } = useMyList<Call>(URL);
  const [adding, setAdding] = useState(false);
  const [noteOf, setNoteOf] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [finished, setFinished] = useState<Call | null>(null);
  const calls = items.filter((call) => !call.done);

  const saveNote = async (id: number) => { if (await change(id, { notes: note.trim() })) setNoteOf(null); };

  return (
    <section aria-label="Calls queue" className="sb-widget">
      <header className="sb-widget__head cq-head">
        <h2><Phone size={13} aria-hidden="true" /> Calls Queue{calls.length > 0 && ` (${calls.length})`}</h2>
        {!adding && <button type="button" className="erp-btn erp-btn--small" onClick={() => setAdding(true)}><Plus size={12} /> Add</button>}
      </header>

      {adding && <AddCall onCancel={() => setAdding(false)} onAdd={async (call) => { const saved = await add(call); if (saved) setAdding(false); return saved; }} />}
      {error && <p role="alert" className="sb-said sb-said--bad"><span>{error}</span><button type="button" onClick={() => void load()}>Reload</button></p>}
      {finished && (
        <div role="status" className="sb-said"><Check size={14} aria-hidden="true" /><span>Call to {finished.name} is done.</span>
          <button type="button" onClick={() => { void change(finished.id, { done: false }); setFinished(null); }}>Undo</button>
          <button type="button" aria-label="Close" onClick={() => setFinished(null)}><X size={13} /></button></div>
      )}
      {!calls.length && !loading && !error && !adding && <p className="sb-quiet">No calls to make</p>}

      {calls.map((call) => (
        <article key={call.id} className={call.isEmergency ? 'sb-card cq-emergency' : 'sb-card'}>
          <div className="sb-card__top">
            <div className="sb-card__name cq-name">
              <strong>{call.isEmergency && <AlertTriangle size={12} aria-hidden="true" />}{call.name}</strong>
              <span>{call.role}{call.student_name && <> of {call.student ? <Link href={`/students/list?student=${call.student}`}>{call.student_name}</Link> : call.student_name}</>}</span>
            </div>
            <span className={`erp-badge${TONE[call.urgency]}`}>{URGENCY.find(([key]) => key === call.urgency)?.[1]}</span>
          </div>
          <p className="sb-card__what">{call.reason}</p>
          {noteOf === call.id ? (
            <div className="sb-write cq-write">
              <textarea className="sb-input" aria-label={`Note for ${call.name}`} rows={2} autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="What was said, or when to call again" />
              <div className="sb-row sb-row--end">
                <button type="button" className="erp-btn erp-btn--small" onClick={() => setNoteOf(null)}>Cancel</button>
                <button type="button" className="erp-btn erp-btn--small erp-btn--primary" onClick={() => void saveNote(call.id)}>Save note</button>
              </div>
            </div>
          ) : call.notes && <p className="cq-note">{call.notes}</p>}
          <div className="sb-card__end">
            {call.phone && <a href={`tel:${call.phone}`}><Phone size={12} aria-hidden="true" /> {call.phone}</a>}
            {call.phone && <a href={whatsApp(call.phone)} target="_blank" rel="noreferrer"><MessageCircle size={12} aria-hidden="true" /> WhatsApp</a>}
            {noteOf !== call.id && <button type="button" onClick={() => { setNoteOf(call.id); setNote(call.notes || ''); }}><StickyNote size={12} aria-hidden="true" /> Note</button>}
            <button type="button" className="cq-done" onClick={() => { setFinished(call); void change(call.id, { done: true }).then((saved) => { if (!saved) setFinished(null); }); }}><Check size={12} aria-hidden="true" /> Done</button>
            <button type="button" className="sb-card__bin" aria-label={`Remove the call to ${call.name}`} title="Remove" onClick={() => void remove(call.id)}><Trash2 size={12} /></button>
          </div>
        </article>
      ))}
    </section>
  );
}
