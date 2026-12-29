"use client";

/** A teacher passes a parent's grievance to the principal or an admin, and sees the answer here. */
import { useEffect, useState } from "react";
import { Card, Said, displayDate, inputStyle, labelStyle, mainButton, quiet, why } from "@/components/hr/staffProfileParts";
import { GRIEVANCE_DRAFT, fetchGrievances, fetchMyClasses, fetchStudentList, sendGrievance, type Grievance, type GrievancePerson, type MyClass, type StudentListItem } from "@/lib/api/teacher";

const keyOf = (c: MyClass) => `${c.class_id}-${c.section_id}`;

export default function TeacherGrievancesPage() {
  const [people, setPeople] = useState<GrievancePerson[]>([]);
  const [rows, setRows] = useState<Grievance[]>([]);
  const [classes, setClasses] = useState<MyClass[]>([]);
  const [chosen, setChosen] = useState("");
  const [students, setStudents] = useState<StudentListItem[]>([]);
  const [form, setForm] = useState({ student: "", to: "", text: "" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);

  useEffect(() => {
    fetchGrievances().then((r) => {
      setPeople(r.people);
      setRows(r.results);
      setForm((f) => ({ ...f, to: f.to || String(r.people[0]?.id ?? "") }));
    }).catch((e) => setMessage(why(e)));
    fetchMyClasses().then((all) => {
      const mine = all.filter((c) => c.section_id);
      setClasses(mine);
      const first = mine.find((c) => c.is_class_teacher) ?? mine[0];
      if (first) setChosen(keyOf(first));
    }).catch((e) => setMessage(why(e)));
    // Coming from a parent's message: start with its words.
    const draft = sessionStorage.getItem(GRIEVANCE_DRAFT);
    if (draft) {
      sessionStorage.removeItem(GRIEVANCE_DRAFT);
      setForm((f) => ({ ...f, text: draft }));
    }
  }, []);

  useEffect(() => {
    const target = classes.find((c) => keyOf(c) === chosen);
    if (!target) return;
    let current = true;
    setStudents([]);
    setForm((f) => ({ ...f, student: "" }));
    fetchStudentList(target.class_id, target.section_id).then((s) => { if (current) setStudents(s); }).catch((e) => { if (current) setMessage(why(e)); });
    return () => { current = false; };
  }, [chosen, classes]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const sent = await sendGrievance({ student_id: Number(form.student), assigned_to: Number(form.to), description: form.text.trim() });
      setRows((all) => [sent, ...all]);
      setForm({ ...form, student: "", text: "" });
      setMessage({ text: `Sent to ${sent.sent_to}.` });
    } catch (err) {
      setMessage(why(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ maxWidth: 900 }}>
      <h1 style={{ margin: "0 0 4px", fontSize: 28, fontWeight: 700, color: "var(--ink-1)" }}>Parent Grievances</h1>
      <p style={{ margin: "0 0 18px", fontSize: 13, color: "var(--ink-2)" }}>Pass on what you cannot settle yourself. The parent&rsquo;s name and number go with it.</p>
      <Card title="Escalate a grievance">
        <form onSubmit={(e) => void send(e)} style={{ display: "grid", gap: 14 }}>
          <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))" }}>
            <label style={labelStyle}>Class
              <select value={chosen} onChange={(e) => setChosen(e.target.value)} style={inputStyle}>
                {!classes.length && <option value="">No class assigned</option>}
                {classes.map((c) => <option key={keyOf(c)} value={keyOf(c)}>{c.class_name} - {c.section_name}</option>)}
              </select>
            </label>
            <label style={labelStyle}>Child
              <select required value={form.student} onChange={(e) => setForm({ ...form, student: e.target.value })} style={inputStyle}>
                <option value="">Pick the child</option>
                {students.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
              </select>
            </label>
            <label style={labelStyle}>Send to
              <select required value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} style={inputStyle}>
                {!people.length && <option value="">Nobody set up yet</option>}
                {people.map((p) => <option key={p.id} value={String(p.id)}>{p.name}{p.post ? ` — ${p.post}` : ""}</option>)}
              </select>
            </label>
          </div>
          <label style={labelStyle}>What is the grievance?
            <textarea required minLength={10} maxLength={2000} rows={5} value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} style={inputStyle} />
          </label>
          <button type="submit" disabled={busy} style={{ ...mainButton, justifySelf: "start" }}>{busy ? "Sending…" : "Send"}</button>
        </form>
        <Said message={message} />
      </Card>
      <Card title="Passed on by you" empty={!rows.length && "Nothing yet."}>
        {rows.map((r) => (
          <div key={r.id} style={{ borderTop: "1px solid var(--bd)", padding: "12px 0", fontSize: 13, color: "var(--ink-1)" }}>
            <strong>{r.student_name}</strong> · {r.parent_name}
            <span style={{ ...quiet, float: "right" }}>{displayDate(r.created_at)} · to {r.sent_to || "the office"}</span>
            <p style={{ margin: "6px 0", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{r.description}</p>
            <div style={{ color: r.answer ? "var(--ok)" : "var(--warn)" }}>{r.answer ? `Answer: ${r.answer}` : "Waiting for an answer"}</div>
          </div>
        ))}
      </Card>
    </div>
  );
}
