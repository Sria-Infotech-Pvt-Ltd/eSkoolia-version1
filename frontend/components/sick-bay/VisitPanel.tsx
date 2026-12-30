"use client";

/** Everything about one visit: the status, what was done and when, the parent, earlier visits and the medical record. */
import { useCallback, useEffect, useState } from "react";
import { Bell, ClipboardPlus, Clock, Footprints, HeartPulse, Phone, Send } from "lucide-react";
import { ProCard, ProfilePanel } from "@/components/common/ProfilePanel";
import { HealthFlags, hasHealth, MedicalCards, PastVisits } from "@/components/students/MedicalInfo";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { Quick, StatusBadge, stepsFor } from "./parts";
import { CARE, clock, day, howLong, problem, send, SICK_BAY, type Note, type Step, type VisitStory } from "./sickBay";

const ICONS = { arrived: Footprints, status: Clock, care: ClipboardPlus, parent: Bell } as const;

type Tab = "visit" | "medical" | "earlier";

export function VisitPanel({ id, canEdit, onClose, onChanged }: { id: number; canEdit: boolean; onClose: () => void; onChanged: () => void }) {
  const [visit, setVisit] = useState<VisitStory | null>(null);
  const [tab, setTab] = useState<Tab>("visit");
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [care, setCare] = useState("");
  const [temperature, setTemperature] = useState("");
  const [message, setMessage] = useState("");
  const [words, setWords] = useState("");

  const load = useCallback(() => {
    setFailed("");
    apiRequestWithRefresh<VisitStory>(`${SICK_BAY}${id}/`, { cache: "no-store", silent401: true }).then(setVisit).catch((e) => setFailed(problem(e)));
  }, [id]);
  useEffect(load, [load]);

  const act = async (path: string, method: string, body: object, after: (now: VisitStory) => string) => {
    setBusy(true);
    setError("");
    setDone("");
    try {
      const now = await send<VisitStory>(`${id}/${path}`, method, body);
      setVisit(now);
      setDone(after(now));
      onChanged();
      return true;
    } catch (failure) {
      setError(problem(failure));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const move = async (step: Step) => {
    const saved = await act("", "PATCH", { ...step, note: words.trim() || undefined }, (now) =>
      now.parent_messaged === true ? "The parent has been sent a message."
        : now.parent_messaged === false ? "This parent has no login, so no message was sent. Please call."
        : `Status: ${now.status_label}.`);
    if (saved) setWords("");
  };
  const addCare = async () => { if (await act("notes/", "POST", { text: care.trim(), temperature: temperature || null }, () => "Added to the notes.")) { setCare(""); setTemperature(""); } };
  const write = async () => { if (await act("message/", "POST", { text: message.trim() }, () => "Message sent to the parent.")) setMessage(""); };

  if (!visit) {
    return (
      <ProfilePanel label="Sick bay visit" name="Sick bay" tabs={[]} tab="" onTab={() => undefined} onClose={onClose}>
        {failed ? <p role="alert" className="pro-note pro-note--bad">{failed} <button type="button" className="erp-btn erp-btn--small" onClick={load}>Try again</button></p> : <p className="pro-note">Loading…</p>}
      </ProfilePanel>
    );
  }

  const first = visit.student_name.split(" ")[0];
  const ready = [
    `${first} is resting and feels better.`,
    `Please come and collect ${first} from the sick bay.`,
    `${first} was given care and has gone back to class.`,
    `Please call the school office about ${first}.`,
  ];
  const editable = canEdit && visit.can_change;
  const earlier = visit.medical.sick_bay.filter((past) => past.id !== visit.id);
  const finished = !!visit.closed_at;

  return (
    <ProfilePanel<Tab> label={`Sick bay: ${visit.student_name}`} name={visit.student_name} onClose={onClose} tab={tab} onTab={setTab}
      badge={<StatusBadge status={visit.status} label={visit.status_label} />}
      sub={<>{visit.class_name} · {visit.admission_no} · {finished ? `was here ${howLong(visit.arrived_at, visit.closed_at)} on ${day(visit.arrived_at)}` : `here for ${howLong(visit.arrived_at)}`}</>}
      tabs={[["visit", "This visit"], ["medical", "Medical information"], ["earlier", `Earlier visits (${earlier.length})`]]}>
      {tab === "medical" && <MedicalCards medical={visit.medical} note="From the student's onboarding form. Only the school admin can change it." />}
      {tab === "earlier" && <ProCard title="Earlier visits" icon={HeartPulse}><PastVisits visits={earlier} /></ProCard>}
      {tab === "visit" && (
        <>
          {hasHealth(visit.health) && <div className="sb-alert sb-alert--wide"><strong>Look out for</strong><HealthFlags health={visit.health} /></div>}
          {(error || done) && <p role={error ? "alert" : "status"} className={error ? "sb-said sb-said--bad" : "sb-said"}>{error || done}</p>}

          {editable ? (
            <ProCard title="Status" icon={Clock}>
              <div className="sb-steps">
                {stepsFor(visit).map(({ key, step, label, hint, icon }) => {
                  const now = step.status === visit.status;
                  return (
                    <button key={key} type="button" className={`sb-step${now ? " sb-step--now" : ""}`} aria-pressed={now} disabled={busy || now} onClick={() => void move(step)}>
                      {icon ?? <span className={`sb-dot sb-dot--${step.status}`} />}<span>{label}{hint && <small>{hint}</small>}</span>
                    </button>
                  );
                })}
              </div>
              <input className="sb-input" aria-label="Note for the next status" value={words} maxLength={300} onChange={(e) => setWords(e.target.value)} placeholder={`Optional note, saved with the next click. For example: going home with ${visit.parent_name || "the father"}`} />
              <p className="pro-note">Picked the wrong one? Click the right one. Every change is kept below with the name and time.</p>
            </ProCard>
          ) : !visit.can_change && <p className="pro-note">This visit was finished on an earlier day, so it can only be read.</p>}

          <div className="pro-grid">
            <ProCard title="What happened" icon={ClipboardPlus}>
              <ol className="sb-story">
                {visit.notes.map((note: Note) => {
                  const Icon = ICONS[note.kind];
                  return (
                    <li key={note.id} className={`sb-story--${note.kind}`}>
                      <span className="sb-story__icon"><Icon size={13} aria-hidden="true" /></span>
                      <div><p>{note.kind === "arrived" ? <>Came in: <strong>{note.text}</strong></> : note.text}{note.temperature && <strong className={Number(note.temperature) >= 100.4 ? "sb-hot" : undefined}> {note.temperature} °F</strong>}</p>
                        <small>{clock(note.at)}{note.by_name && ` · ${note.by_name}`}</small></div>
                    </li>
                  );
                })}
              </ol>
              {editable && (
                <div className="sb-write">
                  <Quick label="Common care" words={CARE} value={care} onChange={(v) => setCare(v.slice(0, 300))} />
                  <div className="sb-row">
                    <input className="sb-input" aria-label="Care given" value={care} maxLength={300} onChange={(e) => setCare(e.target.value)} placeholder="What was done?" />
                    <input className="sb-input sb-temp" aria-label="Temperature in °F" inputMode="decimal" maxLength={5} value={temperature} onChange={(e) => setTemperature(e.target.value.replace(/[^\d.]/g, ""))} placeholder="Temp °F" />
                    <button type="button" className="erp-btn erp-btn--small erp-btn--primary" disabled={busy || (!care.trim() && !temperature)} onClick={() => void addCare()}>Add</button>
                  </div>
                </div>
              )}
            </ProCard>

            <ProCard title="Parent" icon={Phone}>
              <ul className="sb-contacts">
                {visit.contacts.map((contact) => (
                  <li key={contact.phone}><span><strong>{contact.name}</strong><small>{contact.relation}</small></span><a className="erp-btn erp-btn--small" href={`tel:${contact.phone}`}><Phone size={12} aria-hidden="true" /> {contact.phone}</a></li>
                ))}
                {!visit.contacts.length && <li className="pro-note">No phone number on the student&apos;s profile.</li>}
              </ul>
              {editable && (visit.parent_has_login ? (
                <div className="sb-write">
                  <div className="sb-quick" role="group" aria-label="Ready messages">{ready.map((text) => <button key={text} type="button" onClick={() => setMessage(text)}>{text}</button>)}</div>
                  <textarea className="sb-input" aria-label="Message to the parent" rows={3} maxLength={300} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Write to the parent" />
                  <div className="sb-row sb-row--end"><small>{message.length}/300</small><button type="button" className="erp-btn erp-btn--small erp-btn--primary" disabled={busy || !message.trim()} onClick={() => void write()}><Send size={12} aria-hidden="true" /> Send</button></div>
                </div>
              ) : <p className="pro-note">This parent has no login yet, so messages cannot reach them. Please call.</p>)}
            </ProCard>
          </div>
        </>
      )}
    </ProfilePanel>
  );
}
