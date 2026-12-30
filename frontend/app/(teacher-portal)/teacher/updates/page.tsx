"use client";

/** A teacher shares day-to-day updates, announcements and reminders with the parents of a class they teach. */
import { useEffect, useState } from "react";
import { ClassUpdateCard } from "@/components/ClassUpdateCard";
import { UPDATE_IDEAS, blanksIn } from "@/lib/update-ideas";
import { deleteClassUpdate, fetchClassUpdates, fetchMyClasses, postClassUpdate, type ClassUpdateItem, type ClassUpdateKind, type MyClass } from "@/lib/api/teacher";

const field: React.CSSProperties = { width: "100%", minHeight: 40, padding: "9px 12px", borderRadius: 9, border: "1px solid var(--bd)", fontSize: 13.5, color: "var(--ink-1)", background: "var(--bg-1)", fontFamily: "inherit" };
const label: React.CSSProperties = { fontSize: 12, fontWeight: 600, color: "var(--ink-3)", display: "grid", gap: 6 };
const EMPTY = { kind: "update" as ClassUpdateKind, title: "", message: "" };
const keyOf = (c: MyClass) => `${c.class_id}-${c.section_id}`;

export default function TeacherUpdatesPage() {
  const [classes, setClasses] = useState<MyClass[] | null>(null);
  const [items, setItems] = useState<ClassUpdateItem[]>([]);
  const [chosen, setChosen] = useState("");
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const failed = (e: unknown) => setMessage({ text: e instanceof Error ? e.message : "Something went wrong. Please try again.", bad: true });

  useEffect(() => {
    fetchMyClasses().then((all) => {
      const mine = all.filter((c) => c.section_id);
      setClasses(mine);
      const first = mine.find((c) => c.is_class_teacher) ?? mine[0];
      if (first) setChosen(keyOf(first));
    }).catch((e) => { setClasses([]); failed(e); });
    fetchClassUpdates().then(setItems).catch(failed);
  }, []);

  const share = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = classes?.find((c) => keyOf(c) === chosen);
    if (!target) return;
    const blanks = blanksIn(`${form.title} ${form.message}`);
    if (blanks.length && !window.confirm(`Still to fill in: ${blanks.join(", ")}. Share it like this?`)) return;
    setBusy(true);
    try {
      const sent = await postClassUpdate({ class_id: target.class_id, section_id: target.section_id, kind: form.kind, title: form.title.trim(), message: form.message.trim() });
      setItems((all) => [sent, ...all]);
      setForm(EMPTY);
      setMessage({ text: "Shared. The parents have been told." });
    } catch (err) {
      failed(err);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (item: ClassUpdateItem) => {
    if (!window.confirm(`Delete “${item.title}”? Parents will no longer see it.`)) return;
    try {
      await deleteClassUpdate(item.id);
      setItems((all) => all.filter((x) => x.id !== item.id));
    } catch (err) {
      failed(err);
    }
  };

  return (
    <div style={{ maxWidth: 900 }}>
      <h1 style={{ margin: "0 0 4px", fontSize: 28, fontWeight: 700, color: "var(--ink-1)" }}>Class Updates</h1>
      <p style={{ margin: "0 0 18px", fontSize: 13, color: "var(--ink-2)" }}>Share news with the parents of your class. For homework with a due date, use Homework: parents see it there.</p>
      {classes?.length === 0 && <div style={{ fontSize: 13.5, color: "var(--ink-3)", marginBottom: 16 }}>No class is assigned to you yet.</div>}
      {!!classes?.length && (
        <form onSubmit={share} style={{ background: "var(--bg-1)", border: "1px solid var(--bd)", borderRadius: 14, padding: 18, marginBottom: 20, display: "grid", gap: 14 }}>
          <div style={{ display: "grid", gap: 14, gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
            <label style={label}>Class
              <select value={chosen} onChange={(e) => setChosen(e.target.value)} style={field}>
                {classes.map((c) => <option key={keyOf(c)} value={keyOf(c)}>{c.class_name} - {c.section_name}{c.is_class_teacher ? " (your class)" : ""}</option>)}
              </select>
            </label>
            <label style={label}>Type
              <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as ClassUpdateKind })} style={field}>
                <option value="update">Class update</option>
                <option value="announcement">Announcement</option>
                <option value="reminder">Reminder</option>
              </select>
            </label>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-3)" }}>Start from</span>
            {UPDATE_IDEAS.map((idea) => (
              <button key={idea.name} type="button"
                onClick={() => {
                  const own = form.message.trim() && !UPDATE_IDEAS.some((i) => i.message === form.message);
                  if (own && !window.confirm("Replace what you have written?")) return;
                  setForm({ kind: idea.kind, title: idea.title, message: idea.message });
                }}
                style={{ height: 28, padding: "0 11px", borderRadius: 20, border: "1px solid var(--bd)", background: "var(--pu-soft)", color: "var(--pu)", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                {idea.name}
              </button>
            ))}
          </div>
          <label style={label}>Title
            <input required maxLength={150} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} style={field} />
          </label>
          <label style={label}>Message
            <textarea required maxLength={2000} rows={4} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} style={field} />
          </label>
          <button type="submit" disabled={busy} style={{ justifySelf: "start", height: 40, padding: "0 20px", borderRadius: 9, border: "none", background: "var(--pu)", color: "var(--bg-1)", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
            {busy ? "Sharing…" : "Share with parents"}
          </button>
        </form>
      )}
      {message && <div role="status" style={{ marginBottom: 14, fontSize: 13, color: message.bad ? "var(--danger)" : "var(--ok)" }}>{message.text}</div>}
      {items.map((u) => (
        <ClassUpdateCard key={u.id} update={u} by={`${u.class_name} · ${u.is_mine ? "You" : u.teacher}`}
          action={u.is_mine && <button type="button" onClick={() => void remove(u)} style={{ border: "none", background: "none", color: "var(--danger)", fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}>Delete</button>} />
      ))}
    </div>
  );
}
