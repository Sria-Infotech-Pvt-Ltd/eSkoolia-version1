"use client";

/** Who approves this person's leave, whom to call, and (for the office) approvers picked for this person alone. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { toLocalISODate } from "@/lib/local-date";
import { Card, Said, displayDate, inputStyle, labelStyle, mainButton, plainButton, quiet, rowStyle, why } from "./staffProfileParts";

interface Contact { id: number | null; name: string; post: string; phone: string; email: string }
export interface Approval {
  source: "own" | "teachers" | "general";
  levels: Array<Contact & { level: number; when: string }>;
  contacts: Contact[];
  own: { l1_approver: number | null; l2_approver: number | null; l2_trigger_days: number; valid_until: string | null; in_use: boolean } | null;
}

function Reach({ who }: { who: Contact }) {
  const link: React.CSSProperties = { color: "var(--pu-deep, #4F35CC)", fontSize: 12.5, fontWeight: 600 };
  if (!who.phone && !who.email) return <span style={quiet}>No phone or email saved</span>;
  return (
    <span style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
      {who.phone && <a href={`tel:${who.phone}`} style={link}>{who.phone}</a>}
      {who.email && <a href={`mailto:${who.email}`} style={link}>{who.email}</a>}
    </span>
  );
}

const SOURCE = {
  own: "These approvers were chosen for this person.", teachers: "From the school's approval rule for teachers.", general: "From the school's general approval rule.",
} as const;

function ChooseApprovers({ staffId, approval, onSaved }: { staffId: number; approval: Approval; onSaved: (next: Approval) => void }) {
  const url = `/api/v1/hr/staff/${staffId}/approvers/`;
  const [people, setPeople] = useState<Contact[]>([]);
  const [form, setForm] = useState({ l1: "", l2: "", days: "1", until: "" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const own = approval.own;

  useEffect(() => { apiRequestWithRefresh<{ people: Contact[] }>(url).then((r) => setPeople(r.people)).catch((e) => setMessage(why(e))); }, [url]);
  useEffect(() => {
    setForm({ l1: String(own?.l1_approver ?? ""), l2: String(own?.l2_approver ?? ""), days: String(own?.l2_trigger_days || 1), until: own?.valid_until ?? "" });
  }, [own]);

  const run = async (init: RequestInit, done: string) => {
    setBusy(true);
    try {
      onSaved(await apiRequestWithRefresh<Approval>(url, init as never));
      setMessage({ text: done });
    } catch (e) {
      setMessage(why(e));
    } finally {
      setBusy(false);
    }
  };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    void run({
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ l1_approver: Number(form.l1), l2_approver: form.l2 ? Number(form.l2) : null, valid_until: form.until || null, ...(form.l2 && { l2_trigger_days: Number(form.days) }) }),
    }, "Saved. New leave requests go to them; school admins can still decide any that are waiting.");
  };
  const options = people.map((p) => <option key={p.id} value={String(p.id)}>{p.name}{p.post ? ` — ${p.post}` : ""}</option>);

  return (
    <Card title="Choose approvers for this person">
      <p style={{ ...quiet, margin: "0 0 12px" }}>Use this when the school&rsquo;s rule does not suit them, or while the usual approver is away.</p>
      <form onSubmit={save}>
        <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))" }}>
          <label style={labelStyle}>Level 1
            <select required value={form.l1} onChange={(e) => setForm({ ...form, l1: e.target.value })} style={inputStyle}><option value="">Pick a person</option>{options}</select>
          </label>
          <label style={labelStyle}>Level 2 (optional)
            <select value={form.l2} onChange={(e) => setForm({ ...form, l2: e.target.value })} style={inputStyle}><option value="">One level is enough</option>{options}</select>
          </label>
          {form.l2 && (
            <label style={labelStyle}>Level 2 needed from (days of leave)
              <input type="number" min={1} max={365} required value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} style={inputStyle} />
            </label>
          )}
          <label style={labelStyle}>Until (empty: no end)
            <input type="date" min={toLocalISODate()} value={form.until} onChange={(e) => setForm({ ...form, until: e.target.value })} style={inputStyle} />
          </label>
        </div>
        {own && !own.in_use && <div style={{ ...quiet, marginTop: 10 }}>Not in use now{own.valid_until ? `: it ended on ${displayDate(own.valid_until)}` : ": the level 1 person can no longer sign in"}.</div>}
        <Said message={message} />
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <button type="submit" disabled={busy} style={mainButton}>{busy ? "Saving…" : "Save"}</button>
          {own && <button type="button" disabled={busy} style={plainButton} onClick={() => void run({ method: "DELETE" }, "Removed. The school's rule applies again.")}>Use the school&rsquo;s rule</button>}
        </div>
      </form>
    </Card>
  );
}

export function StaffApprovers({ staffId, approval, own, isTeacher, mayChoose, onSaved }: {
  staffId: number; approval: Approval; own: boolean; isTeacher: boolean; mayChoose: boolean; onSaved: (next: Approval) => void;
}) {
  return (
    <>
      <Card title={own ? "Who approves your leave" : "Who approves their leave"}>
        <p style={{ ...quiet, margin: "0 0 6px" }}>{SOURCE[approval.source]}</p>
        {approval.levels.map((l) => (
          <div key={l.level} style={rowStyle}>
            <span>
              Level {l.level}: <strong>{l.name}</strong>{l.post && l.post !== l.name ? ` · ${l.post}` : ""}
              <span style={{ ...quiet, display: "block" }}>{l.when}</span>
            </span>
            <Reach who={l} />
          </div>
        ))}
      </Card>
      <Card title="In an emergency, call" empty={!approval.contacts.length && "No principal, HR or admin is set up yet."}>
        {approval.contacts.map((c) => (
          <div key={c.id} style={rowStyle}><span><strong>{c.name}</strong>{c.post ? ` · ${c.post}` : ""}</span><Reach who={c} /></div>
        ))}
      </Card>
      {own && isTeacher && (
        <Card title="A parent has a grievance?">
          <p style={{ ...quiet, margin: "0 0 10px" }}>If you cannot settle it yourself, pass it to the principal or an admin and follow the answer.</p>
          <Link href="/teacher/grievances" style={{ ...mainButton, display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Escalate a grievance</Link>
        </Card>
      )}
      {mayChoose && <ChooseApprovers staffId={staffId} approval={approval} onSaved={onSaved} />}
    </>
  );
}
