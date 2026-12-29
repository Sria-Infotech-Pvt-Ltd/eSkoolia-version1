"use client";

/** Tell the school a child will be away. The class teacher and the office see it, and the register is marked. */
import { useCallback, useEffect, useState } from "react";
import { fetchReportedAbsences, reportAbsence, withdrawAbsence, type ReportedAbsence } from "@/lib/api/parent";
import { toLocalISODate } from "@/lib/local-date";

const REASONS = [["sick", "Not well"], ["medical", "Doctor's appointment"], ["family", "Family function"], ["travel", "Travelling"], ["other", "Other"]] as const;
const field: React.CSSProperties = { width: "100%", height: 40, padding: "0 12px", borderRadius: 9, border: "1px solid var(--bd)", fontSize: 13.5, color: "var(--ink-1)", background: "var(--bg-1)" };
const label: React.CSSProperties = { fontSize: 12, fontWeight: 600, color: "var(--ink-3)", display: "grid", gap: 6 };
const day = (iso: string) => iso.split("-").reverse().join("/");

export function ReportAbsence({ childId, childName, onChange }: { childId: number; childName: string; onChange: () => void }) {
  const today = toLocalISODate();
  const empty = { from_date: today, to_date: today, reason: "sick", note: "" };
  const [form, setForm] = useState(empty);
  const [rows, setRows] = useState<ReportedAbsence[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const set = (patch: Partial<typeof empty>) => { setMessage(null); setForm((f) => ({ ...f, ...patch })); };

  const load = useCallback(() => fetchReportedAbsences(childId).then(setRows).catch(() => setRows([])), [childId]);
  useEffect(() => { setMessage(null); void load(); }, [load]);

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await work();
      setMessage({ text: done });
      setForm(empty);
      await load();
      onChange();
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : "Could not save. Please try again.", bad: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Report an absence" style={{ border: "1px solid var(--bd)", borderRadius: 14, padding: "16px 18px", marginBottom: 22 }}>
      <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "var(--ink-1)" }}>Report an absence for {childName}</h2>
      <p style={{ margin: "3px 0 14px", fontSize: 12.5, color: "var(--ink-3)" }}>The class teacher and the school office are told, and attendance is marked for those days.</p>
      <form onSubmit={(e) => { e.preventDefault(); void run(() => reportAbsence(childId, { ...form, note: form.note.trim() }), "Reported. The class teacher has been told."); }}
        style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", alignItems: "end" }}>
        <label style={label}>First day
          <input type="date" required min={today} value={form.from_date} style={field}
            onChange={(e) => set({ from_date: e.target.value, to_date: form.to_date < e.target.value ? e.target.value : form.to_date })} />
        </label>
        <label style={label}>Last day
          <input type="date" required min={form.from_date || today} value={form.to_date} style={field} onChange={(e) => set({ to_date: e.target.value })} />
        </label>
        <label style={label}>Reason
          <select value={form.reason} style={field} onChange={(e) => set({ reason: e.target.value })}>
            {REASONS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </select>
        </label>
        <label style={label}>Note (optional)
          <input value={form.note} maxLength={300} style={field} onChange={(e) => set({ note: e.target.value })} />
        </label>
        <button type="submit" disabled={busy} style={{ height: 40, borderRadius: 9, border: "none", background: "var(--pu)", color: "var(--bg-1)", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
          {busy ? "Sending…" : "Report absence"}
        </button>
      </form>
      {message && <div role="status" style={{ marginTop: 10, fontSize: 13, color: message.bad ? "var(--danger)" : "var(--ok)" }}>{message.text}</div>}
      {rows.map((r) => (
        <div key={r.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", borderTop: "1px solid var(--bd)", marginTop: 10, paddingTop: 10, fontSize: 13, color: "var(--ink-1)" }}>
          <span>{day(r.from_date)}{r.to_date !== r.from_date ? ` to ${day(r.to_date)}` : ""} · {r.reason}{r.note ? `: ${r.note}` : ""}</span>
          {r.can_cancel && (
            <button type="button" disabled={busy} onClick={() => void run(() => withdrawAbsence(r.id), "Withdrawn. The school has been told.")}
              style={{ border: "none", background: "none", color: "var(--danger)", fontSize: 12.5, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" }}>Withdraw</button>
          )}
        </div>
      ))}
    </section>
  );
}
