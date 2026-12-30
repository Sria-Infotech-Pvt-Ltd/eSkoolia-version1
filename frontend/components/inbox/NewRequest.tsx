"use client";

import { useEffect, useMemo, useState } from "react";
import { getInboxForm, sendConcern, sendRequest, type InboxForm } from "@/lib/api/inbox";
import s from "./inbox.module.css";

const CONCERN = "concern";
const today = () => new Date().toLocaleDateString("en-CA");
const daysAgo = (days: number) => { const day = new Date(); day.setDate(day.getDate() - days); return day.toLocaleDateString("en-CA"); };

/** Ask the school for something. It shows only what this person may ask, and what the school has now. */
export function NewRequest({ onSent, onClose }: { onSent: () => void; onClose: () => void }) {
  const [form, setForm] = useState<InboxForm | null>(null);
  const [kind, setKind] = useState("");
  const [student, setStudent] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    getInboxForm().then((answer) => { setForm(answer); if (answer.students.length === 1) setStudent(String(answer.students[0].id)); })
      .catch(() => setProblem("This could not be opened. Please try again."));
  }, []);

  const ofStudent = kind === CONCERN || (kind !== "" && !kind.startsWith("staff_"));
  const chosen = form?.students.find((one) => String(one.id) === student);
  const labels = useMemo(() => (kind === "staff_details" ? form?.staff_details : kind === "student_details" ? form?.student_details : undefined) ?? {}, [form, kind]);
  const now = useMemo(() => (kind === "staff_details" ? form?.now : chosen?.now) ?? {}, [form, kind, chosen]);
  const pick = (value: string) => { setKind(value); setValues({}); setFile(null); setProblem(""); };
  const set = (name: string) => (e: { target: { value: string } }) => setValues((old) => ({ ...old, [name]: e.target.value }));
  const value = (name: string) => values[name] ?? "";

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem("");
    const data = new FormData();
    if (ofStudent) data.set("student", student);
    if (file) data.set("file", file);
    try {
      if (kind === CONCERN) {
        data.set("description", value("reason"));
        data.set("to", value("to") || "class_teacher");
        await sendConcern(data);
      } else {
        const changes = kind.endsWith("_attendance") ? { attendance: value("attendance") } : kind === "student_document" ? { document_type: value("document_type") }
          : Object.fromEntries(Object.keys(labels).filter((name) => values[name] !== undefined && values[name].trim() !== (now[name] ?? "")).map((name) => [name, values[name]]));
        data.set("kind", kind);
        data.set("changes", JSON.stringify(changes));
        for (const name of ["for_date", "subject", "reason"]) if (value(name)) data.set(name, value(name));
        await sendRequest(data);
      }
      onSent();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "This was not sent. Please try again.");
      setBusy(false);
    }
  };

  if (!form) return <section className={s.card}><p className={s.muted}>{problem || "Opening…"}</p></section>;
  const kinds = [...form.kinds, ...(form.concern ? [{ value: CONCERN, label: "Raise a concern" }] : [])];
  const takesFile = kind === "student_document" || kind === CONCERN || kind.endsWith("_other") || kind.endsWith("_details");
  return (
    <form className={s.card} onSubmit={(e) => void submit(e)} style={{ marginBottom: 14, gap: 14 }}>
      <div className={s.head}><h3>What do you need?</h3><button type="button" className="erp-btn erp-btn--small" onClick={onClose}>Close</button></div>
      {!kinds.length && <p className={s.muted}>There is nothing this login can ask for.</p>}
      <div className={s.kinds}>{kinds.map((one) => <button key={one.value} type="button" className={s.kind} aria-pressed={kind === one.value} onClick={() => pick(one.value)}>{one.label}</button>)}</div>
      {kind && (
        <>
          <div className={s.fields}>
            {ofStudent && (
              <label className={s.field}>{form.concern ? "Child" : "Student"}
                <select required value={student} onChange={(e) => { setStudent(e.target.value); setValues({}); }}><option value="">Pick one</option>{form.students.map((one) => <option key={one.id} value={one.id}>{one.name}, {one.class_name}</option>)}</select>
              </label>
            )}
            {kind.endsWith("_attendance") && (
              <>
                <label className={s.field}>Day<input type="date" required min={daysAgo(form.days_back)} max={today()} value={value("for_date")} onChange={set("for_date")} /></label>
                <label className={s.field}>It should be<select required value={value("attendance")} onChange={set("attendance")}><option value="">Pick one</option>{Object.entries(form.marks[kind] ?? {}).map(([key, words]) => <option key={key} value={key}>{words}</option>)}</select></label>
              </>
            )}
            {(kind === "staff_details" || chosen) && Object.entries(labels).map(([name, label]) => (
              <label key={name} className={s.field}>{label}<input value={values[name] ?? now[name] ?? ""} maxLength={500} onChange={set(name)} /></label>
            ))}
            {kind === "student_document" && (
              <label className={s.field}>Document<select required value={value("document_type")} onChange={set("document_type")}><option value="">Pick one</option>{Object.entries(form.documents).map(([key, words]) => <option key={key} value={key}>{words}</option>)}</select></label>
            )}
            {kind === "certificate" && (
              <label className={s.field}>Certificate<select required value={value("subject")} onChange={set("subject")}><option value="">Pick one</option>{form.certificates.map((one) => <option key={one}>{one}</option>)}</select></label>
            )}
            {(kind.endsWith("_other") || (kind === "student_document" && value("document_type") === "other")) && (
              <label className={s.field}>{kind === "student_document" ? "Name of the document" : "What is it about?"}<input required maxLength={120} value={value("subject")} onChange={set("subject")} /></label>
            )}
            {kind === CONCERN && (
              <label className={s.field}>Send it to<select value={value("to") || "class_teacher"} onChange={set("to")}><option value="class_teacher">The class teacher</option><option value="principal">The principal</option></select></label>
            )}
            {takesFile && <label className={s.field}>{kind === "student_document" ? "File" : "File (if you have one)"}<input type="file" required={kind === "student_document"} accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>}
            <label className={`${s.field} ${s.wide}`}>{kind === CONCERN ? "What happened?" : kind === "student_document" ? "Note (if you like)" : "Reason"}
              <textarea rows={3} required={kind !== "student_document"} minLength={kind === CONCERN ? 10 : undefined} maxLength={kind === CONCERN ? 2000 : 1000} value={value("reason")} onChange={set("reason")} />
            </label>
          </div>
          {problem && <p className={`${s.said} ${s.bad}`} role="alert">{problem}</p>}
          <div className={s.row}><button type="submit" className="erp-btn erp-btn--primary" disabled={busy}>{busy ? "Sending…" : "Send"}</button></div>
        </>
      )}
    </form>
  );
}
