"use client";

/** Walks staff through everything that has to be settled when a student leaves, ending with the parent's access. */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Said, inputStyle, labelStyle, mainButton, plainButton, quiet, why } from "@/components/hr/staffProfileParts";
import { leavingApi, type Leaving, type LeavingForm, type LeavingKind, type LeavingState, type LeavingStep } from "@/lib/api/leaving";

type Choice = LeavingKind | "pause";
const CHOICES: Array<{ key: Choice; label: string; about: string }> = [
  { key: "passed_out", label: "Passed out", about: "Finished the school's last class, or 10th or 12th." },
  { key: "transfer", label: "Transfer", about: "Is moving to another school." },
  { key: "left", label: "Left", about: "Has stopped coming for another reason." },
  { key: "pause", label: "Only pause", about: "Will come back, for example after a long illness." },
];
const box: React.CSSProperties = { border: "1px solid var(--bd-2)", borderRadius: 12, padding: "12px 14px", background: "var(--bg-1)" };

interface Props {
  studentId: number;
  studentName: string;
  onClose: () => void;
  /** Something about the student changed: show the list again. */
  onChanged: (message: string) => void;
  /** "Only pause" keeps the student in the school; the list page does that with a reason. */
  onPause?: () => void;
}

export function LeavingSteps({ studentId, studentName, onClose, onChanged, onPause }: Props) {
  const [state, setState] = useState<LeavingState | null>(null);
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  const [form, setForm] = useState<LeavingForm & { choice: Choice | "" }>({ choice: "", kind: "transfer", leaving_date: "", reason: "", new_school: "" });
  const [editing, setEditing] = useState(false);
  const [switchOff, setSwitchOff] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);

  const load = useCallback(async () => {
    try {
      const found = await leavingApi.state(studentId);
      const open = found.leaving?.status === "open" ? found.leaving : null;
      setState(found);
      setLeaving(open);
      setForm((f) => open ? { ...f, choice: open.kind, kind: open.kind, leaving_date: open.leaving_date, reason: open.reason, new_school: open.new_school }
        : { ...f, leaving_date: f.leaving_date || found.today, choice: f.choice || (found.can_pass_out ? "passed_out" : "") });
    } catch (e) { setMessage(why(e)); }
  }, [studentId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    // Dues or books settled in another tab show up on return.
    const again = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [load]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try { await work(); } catch (e) { setMessage(why(e)); } finally { setBusy(false); }
  };

  const start = () => run(async () => {
    if (!form.choice) throw new Error("Choose why the student is leaving.");
    if (form.choice === "pause") { onPause?.(); return; }
    const { choice, ...details } = form;
    setLeaving(await leavingApi.save(studentId, { ...details, kind: choice as LeavingKind }));
    setEditing(false);
  });
  const tick = (step: LeavingStep, done: boolean, note = "") => run(async () => setLeaving(await leavingApi.save(studentId, { tick: { key: step.key, done, note } })));
  const finish = () => run(async () => {
    const access = leaving?.parent;
    const off = !!access?.can_switch_off && switchOff;
    const done = await leavingApi.finish(studentId, off);
    onChanged(`${studentName}: ${done.kind_label.toLowerCase()}. ${off ? "The parent's access is switched off." : access?.has_login ? "The parent's login stays on." : ""}`.trim());
  });

  const choosing = !leaving || editing;
  const left = leaving?.steps.filter((s) => !s.done).length ?? 0;

  return (
    <div role="dialog" aria-modal="true" aria-label={`Leaving steps for ${studentName}`} onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 10050, background: "rgba(15,18,34,.45)", display: "grid", placeItems: "center", padding: 14 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: "min(620px, 100%)", maxHeight: "92vh", overflowY: "auto", background: "var(--bg-1)", color: "var(--ink-1)", borderRadius: 16, padding: "20px 22px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "start" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 18 }}>{studentName}</h2>
            <p style={{ ...quiet, margin: "4px 0 14px" }}>{choosing ? "Step 1 of 2: why is the student leaving?" : `Step 2 of 2: ${left ? `${left} thing${left > 1 ? "s" : ""} left to do` : "everything is settled"}`}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" style={{ ...plainButton, padding: "0 12px" }}>×</button>
        </div>

        {!state && !message && <p style={quiet}>Loading…</p>}

        {state && choosing && (
          <form onSubmit={(e) => { e.preventDefault(); void start(); }} style={{ display: "grid", gap: 12 }}>
            <div role="radiogroup" aria-label="Why" style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))" }}>
              {CHOICES.filter((c) => c.key !== "pause" || (onPause && !leaving)).map((c) => {
                const barred = c.key === "passed_out" && !state.can_pass_out;
                const on = form.choice === c.key;
                return (
                  <button key={c.key} type="button" role="radio" aria-checked={on} disabled={barred} onClick={() => { setMessage(null); setForm({ ...form, choice: c.key }); }}
                    style={{ ...box, textAlign: "left", cursor: barred ? "not-allowed" : "pointer", opacity: barred ? 0.55 : 1, color: "inherit", fontFamily: "inherit", ...(on ? { borderColor: "var(--pu)", background: "var(--pu-tint)" } : {}) }}>
                    <span style={{ display: "block", fontWeight: 650, fontSize: 14 }}>{c.label}</span>
                    <span style={quiet}>{barred ? "Only for the last class, 10th or 12th." : c.about}</span>
                  </button>
                );
              })}
            </div>
            {form.choice && form.choice !== "pause" && (
              <>
                <label style={labelStyle}>Last day in school
                  <input type="date" required value={form.leaving_date} onChange={(e) => setForm({ ...form, leaving_date: e.target.value })} style={inputStyle} />
                </label>
                {form.choice === "transfer" && (
                  <label style={labelStyle}>New school (if known)
                    <input value={form.new_school} maxLength={200} onChange={(e) => setForm({ ...form, new_school: e.target.value })} style={inputStyle} />
                  </label>
                )}
                <label style={labelStyle}>{form.choice === "left" ? "Reason" : "Note (optional)"}
                  <input value={form.reason} maxLength={300} required={form.choice === "left"} onChange={(e) => setForm({ ...form, reason: e.target.value })} style={inputStyle} />
                </label>
              </>
            )}
            <Said message={message} />
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              {editing && <button type="button" onClick={() => setEditing(false)} style={plainButton}>Back</button>}
              <button type="submit" disabled={busy || !form.choice} style={{ ...mainButton, opacity: busy || !form.choice ? 0.6 : 1 }}>Next</button>
            </div>
          </form>
        )}

        {leaving && !choosing && (
          <div style={{ display: "grid", gap: 10 }}>
            <div style={{ ...box, display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", fontSize: 13 }}>
              <span><strong>{leaving.kind_label}</strong>{leaving.new_school ? ` (${leaving.new_school})` : ""}, last day {leaving.leaving_date.split("-").reverse().join("/")}</span>
              <button type="button" onClick={() => setEditing(true)} style={{ border: 0, background: "none", color: "var(--pu-deep)", fontWeight: 600, cursor: "pointer" }}>Change</button>
            </div>
            {leaving.steps.map((step) => <StepRow key={step.key} step={step} busy={busy} onTick={(done, note) => void tick(step, done, note)} />)}
            <div style={{ ...box, background: "var(--bg-2)" }}>
              <strong style={{ fontSize: 13.5 }}>Parent&apos;s access</strong>
              <p style={{ ...quiet, margin: "3px 0 0" }}>{leaving.parent.note}</p>
              {leaving.parent.can_switch_off && (
                <label style={{ display: "flex", gap: 9, alignItems: "start", marginTop: 9, fontSize: 13, cursor: "pointer" }}>
                  <input type="checkbox" checked={switchOff} onChange={(e) => setSwitchOff(e.target.checked)} style={{ marginTop: 2 }} />
                  <span>Switch off the login {leaving.parent.username}. {switchOff ? "The parent can no longer sign in." : "The parent can still sign in and see this child's fees, results and records."}</span>
                </label>
              )}
            </div>
            <p style={{ ...quiet, margin: 0 }}>Finishing also frees the bus seat, closes the library card and takes the student out of the class lists. You can bring the student back later.</p>
            <Said message={message} />
            <div style={{ display: "flex", gap: 10, justifyContent: "space-between", flexWrap: "wrap" }}>
              <button type="button" disabled={busy} style={plainButton}
                onClick={() => run(async () => { await leavingApi.giveUp(studentId); onChanged(`${studentName} stays in the school.`); })}>Student stays</button>
              <span style={{ display: "flex", gap: 10 }}>
                <button type="button" onClick={onClose} style={plainButton}>Finish later</button>
                <button type="button" disabled={busy || left > 0} onClick={() => void finish()} style={{ ...mainButton, opacity: busy || left > 0 ? 0.55 : 1 }}>Finish</button>
              </span>
            </div>
          </div>
        )}
        {!state && <Said message={message} />}
      </div>
    </div>
  );
}

function StepRow({ step, busy, onTick }: { step: LeavingStep; busy: boolean; onTick: (done: boolean, note: string) => void }) {
  const [note, setNote] = useState("");
  const [explaining, setExplaining] = useState(false);
  const excused = step.done && step.automatic && !step.settled;
  return (
    <div style={{ ...box, borderColor: step.done ? "var(--ok)" : "var(--bd-2)" }}>
      <div style={{ display: "flex", gap: 10, alignItems: "start" }}>
        {step.automatic ? <span aria-hidden="true" style={{ width: 18, textAlign: "center", color: step.done ? "var(--ok)" : "var(--warn)", fontWeight: 700 }}>{step.done ? "✓" : "!"}</span>
          : <input type="checkbox" aria-label={step.label} checked={step.done} disabled={busy} onChange={(e) => onTick(e.target.checked, "")} style={{ marginTop: 3, width: 16, height: 16 }} />}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13.5, fontWeight: 600 }}>{step.label}</div>
          {step.detail && <div style={quiet}>{step.detail}</div>}
          {step.tick && <div style={quiet}>{excused ? "Allowed anyway" : "Done"} by {step.tick.by}{step.tick.note ? `: ${step.tick.note}` : ""}</div>}
          {explaining && !step.done && (
            <form onSubmit={(e) => { e.preventDefault(); onTick(true, note); }} style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
              <input aria-label="Why the student may leave anyway" required minLength={5} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why may the student leave anyway?" style={{ ...inputStyle, flex: "1 1 220px", width: "auto" }} />
              <button type="submit" disabled={busy} style={plainButton}>Allow</button>
            </form>
          )}
        </div>
        <span style={{ display: "grid", gap: 4, justifyItems: "end", fontSize: 12.5 }}>
          {!step.done && step.link && <Link href={step.link} target="_blank" style={{ color: "var(--pu-deep)", fontWeight: 600 }}>Open</Link>}
          {step.automatic && !step.done && !explaining && <button type="button" onClick={() => setExplaining(true)} style={{ border: 0, background: "none", padding: 0, color: "var(--ink-2)", cursor: "pointer", fontSize: 12.5 }}>Allow anyway</button>}
          {excused && <button type="button" disabled={busy} onClick={() => onTick(false, "")} style={{ border: 0, background: "none", padding: 0, color: "var(--ink-2)", cursor: "pointer", fontSize: 12.5 }}>Undo</button>}
        </span>
      </div>
    </div>
  );
}
