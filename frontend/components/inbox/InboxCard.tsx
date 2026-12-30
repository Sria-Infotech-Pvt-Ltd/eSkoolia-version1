"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Paperclip } from "lucide-react";
import { settle, takeBack, type InboxAction, type InboxItem } from "@/lib/api/inbox";
import { openUploadedFile } from "@/lib/open-uploaded-file";
import s from "./inbox.module.css";

const STYLE = { main: "erp-btn erp-btn--primary", danger: "erp-btn", plain: "erp-btn" };

function since(iso: string | null) {
  if (!iso) return "";
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : `${days} days ago`;
}

/** One request with everything needed to decide it. The buttons and what each needs come from the server. */
export function InboxCard({ item, onDone }: { item: InboxItem; onDone: (said: string) => void }) {
  const [open, setOpen] = useState<InboxAction | null>(null);
  const [note, setNote] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const run = async (work: () => Promise<void>, said: string) => {
    setBusy(true);
    setProblem("");
    try {
      await work();
      setOpen(null); // the card can stay: a request may need a second person's yes
      setNote("");
      onDone(said);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "This could not be done. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  const press = (action: InboxAction) => {
    setProblem("");
    if (action.needs_note || action.people.length) { setOpen(open === action ? null : action); return; }
    void run(() => settle(action, note.trim()), `Done. ${item.title}`);
  };
  const ready = open && (!open.needs_note || note.trim()) && (!open.people.length || to);

  return (
    <article className={s.card} aria-label={item.title}>
      <div className={s.head}>
        <div><h3>{item.title}</h3><p className={s.muted}>{[item.who, since(item.since)].filter(Boolean).join(" · ")}</p></div>
        {item.link && !item.actions.length && !item.since
          ? <Link href={item.link} className="erp-btn">{item.state}<ArrowRight size={13} /></Link>
          : <span className={`${s.state} ${item.tone === "wait" ? "" : s[item.tone]}`}>{item.state}</span>}
      </div>
      {item.detail && <p className={s.text}>{item.detail}</p>}
      {item.changes.length > 0 && (
        <dl className={s.changes}>{item.changes.map((one) => <div key={one.label}><dt>{one.label}</dt><dd>{one.before && <s>{one.before}</s>}{one.after || "Empty"}</dd></div>)}</dl>
      )}
      {item.answer && <p className={s.text}><b>Answer:</b> {item.answer}</p>}
      {(item.file_url || item.actions.length > 0 || item.take_back || (item.link && item.since)) && (
        <div className={s.row}>
          {item.actions.map((action) => <button key={action.label} type="button" className={STYLE[action.tone]} disabled={busy} aria-expanded={action.needs_note || action.people.length ? open === action : undefined} onClick={() => press(action)}>{action.label}</button>)}
          {item.file_url && <button type="button" className="erp-btn" onClick={() => void openUploadedFile(item.file_url).then((ok) => { if (!ok) setProblem("The file could not be opened."); })}><Paperclip size={13} />Open the file</button>}
          {item.link && item.since && <Link href={item.link} className="erp-btn">Details</Link>}
          {item.take_back && <button type="button" className="erp-btn" disabled={busy} onClick={() => void run(() => takeBack(item.take_back), `Taken back. ${item.title}`)}>Take it back</button>}
        </div>
      )}
      {open && (
        <div className={s.stack}>
          {open.people.length > 0 && (
            <label className={s.field}>To
              <select value={to} onChange={(e) => setTo(e.target.value)}><option value="">Pick a person</option>{open.people.map((one) => <option key={one.id} value={one.id}>{one.name}{one.role ? `, ${one.role}` : ""}</option>)}</select>
            </label>
          )}
          <label className={s.field}>{open.needs_note ? "Your answer" : "Note (if you like)"}<textarea autoFocus rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <div className={s.row}>
            <button type="button" className="erp-btn erp-btn--primary" disabled={busy || !ready} onClick={() => void run(() => settle(open, note.trim(), to ? Number(to) : undefined), `Done. ${item.title}`)}>{busy ? "Sending…" : open.label}</button>
            <button type="button" className="erp-btn" onClick={() => setOpen(null)}>Cancel</button>
          </div>
        </div>
      )}
      {problem && <p className={`${s.said} ${s.bad}`} role="alert">{problem}</p>}
    </article>
  );
}
