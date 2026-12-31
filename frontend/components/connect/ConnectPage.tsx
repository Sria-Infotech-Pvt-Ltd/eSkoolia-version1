"use client";

/**
 * Connect with eSkoolia: a school's admin and the super user write to each other here. The same page on both sides.
 * ?thread=ID opens a conversation. A new one: ?new=TENANT (super user) or ?invoice=ID&number=NUMBER (school, about a payment).
 */
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, CheckCheck, MessageSquareText, Plus, Search, Send, X } from "lucide-react";
import { ErpPage } from "@/components/common/ErpPage";
import { usePortalNotifications } from "@/hooks/usePortalNotifications";
import { ApiError } from "@/lib/api-error";
import { getSchoolChoices } from "@/lib/api/super-admin/schools";
import {
  answerThread, CONNECT_READ, fetchOne, fetchThreads, markThreadRead, setThreadStatus, startThread,
  type ConnectList, type ConnectMessage, type ConnectSide, type OpenThread,
} from "@/lib/connect-api";
import { dayName, timeOf, whenShort } from "@/lib/messages-api";
import { initials } from "@/lib/transport/format";

const LONGEST = 4000;
const FILTERS = [["all", "All"], ["unread", "Unread"], ["open", "Open"], ["closed", "Closed"]] as const;
type Filter = (typeof FILTERS)[number][0];
const TEXT = {
  school: { title: "Connect with", accent: "eSkoolia", sub: "Ask a question, report a problem or write about a payment. Only your school's admin accounts and the eSkoolia team see this." },
  platform: { title: "Messages", accent: "from schools", sub: "Questions, problems and payment messages from the schools' admin accounts." },
};
const words = (error: unknown, fallback: string) => (error instanceof Error && error.message) || fallback;

export function ConnectPage({ side }: { side: ConnectSide }) {
  const params = useSearchParams();
  const openId = Number(params.get("thread")) || null;
  const newSchool = params.get("new") ?? "", newInvoice = params.get("invoice") ?? "";

  const [list, setList] = useState<ConnectList | null>(null);
  const [failed, setFailed] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [wanted, setWanted] = useState("");
  const [writing, setWriting] = useState(false);
  const [thread, setThread] = useState<OpenThread | null>(null);
  const [threadError, setThreadError] = useState("");
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [sendError, setSendError] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const opened = useRef(openId);
  opened.current = openId;
  const asked = useRef("");

  // The open conversation is in the address, so Back returns to the list on a phone and the bell can point at it.
  const open = useCallback((id: number | null) => {
    window.history.pushState(null, "", id ? `?thread=${id}` : window.location.pathname);
    setWriting(false);
  }, []);

  const loadList = useCallback(async (search: string) => {
    asked.current = search;
    try {
      const answer = await fetchThreads(side, search);
      if (asked.current !== search) return;
      setList(answer);
      setFailed("");
    } catch (error) {
      if (asked.current === search) setFailed(words(error, "Could not load the messages."));
    }
  }, [side]);

  useEffect(() => {
    const timer = setTimeout(() => void loadList(wanted.trim()), wanted ? 300 : 0);
    return () => clearTimeout(timer);
  }, [wanted, loadList]);

  const toEnd = () => requestAnimationFrame(() => { const el = scroller.current; if (el) el.scrollTop = el.scrollHeight; });

  const look = useCallback(async (id: number) => {
    const fresh = await fetchOne(side, id);
    if (opened.current !== id) return;
    const el = scroller.current;
    const follow = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    setThread(fresh);
    if (follow) toEnd();
    if (document.visibilityState !== "visible" || !fresh.messages.some((message) => !message.from_me && !message.is_read)) return;
    try {
      await markThreadRead(side, id);
      setList((now) => now && { ...now, results: now.results.map((line) => (line.id === id ? { ...line, unread: 0 } : line)) });
      window.dispatchEvent(new Event(CONNECT_READ));
    } catch { /* it stays unread until the next look */ }
  }, [side]);

  const load = useCallback((id: number) => {
    setThread(null);
    setThreadError("");
    look(id).then(() => { if (window.matchMedia("(min-width: 821px)").matches) box.current?.focus(); })
      .catch((error) => { if (opened.current === id) setThreadError(words(error, "Could not open this conversation.")); });
  }, [look]);

  useEffect(() => {
    setSendError("");
    if (openId) load(openId); else setThread(null);
  }, [openId, load]);

  useEffect(() => { if (newSchool || newInvoice) setWriting(true); }, [newSchool, newInvoice]);

  const again = useCallback(() => {
    if (document.visibilityState !== "visible") return;
    void loadList(asked.current);
    if (opened.current) look(opened.current).catch(() => {}); // the next look tries again
  }, [loadList, look]);
  usePortalNotifications(again);
  useEffect(() => {
    const timer = setInterval(again, 30_000);
    window.addEventListener("focus", again);
    return () => { clearInterval(timer); window.removeEventListener("focus", again); };
  }, [again]);

  const draft = (openId && drafts[openId]) || "";
  useEffect(() => { // the box grows with the text
    const el = box.current;
    if (el) { el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight + 2, 150)}px`; }
  }, [draft, openId, thread]);

  const send = async () => {
    const body = draft.trim(), id = openId;
    if (!id || !body || busy) return;
    setBusy(true);
    setSendError("");
    try {
      const sent = await answerThread(side, id, body);
      setDrafts((now) => ({ ...now, [id]: "" }));
      if (opened.current === id) { setThread((now) => now && { ...now, status: "open", messages: [...now.messages.filter((one) => one.id !== sent.id), sent] }); toEnd(); }
      void loadList(asked.current);
    } catch (error) {
      setSendError(words(error, "Not sent. Please try again."));
    } finally {
      setBusy(false);
      box.current?.focus();
    }
  };

  const changeStatus = async () => {
    if (!thread || busy) return;
    setBusy(true);
    setSendError("");
    try {
      const { status } = await setThreadStatus(side, thread.id, thread.status === "open" ? "closed" : "open");
      setThread((now) => now && { ...now, status });
      void loadList(asked.current);
    } catch (error) {
      setSendError(words(error, "Not saved. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  const lines = list?.results ?? [];
  const count = { all: 0, unread: lines.filter((line) => line.unread > 0).length, open: lines.filter((line) => line.status === "open").length, closed: 0 };
  const shown = lines.filter((line) => filter === "all" || (filter === "unread" ? line.unread > 0 : line.status === filter));
  const who = (one: { school_name?: string; subject: string }) => (side === "platform" ? one.school_name || "School" : one.subject);
  const about = (one: { subject: string; category_label: string }) => (side === "platform" ? `${one.subject} · ${one.category_label}` : one.category_label);

  return (
    <ErpPage title={TEXT[side].title} accent={TEXT[side].accent} sub={TEXT[side].sub}
      actions={<button type="button" className="erp-btn erp-btn--primary" onClick={() => { open(null); setWriting(true); }}><Plus size={14} /> New message</button>}>
      <div className={openId || writing ? "msg msg--open" : "msg"}>
        <aside className="msg-side" aria-label="Conversations">
          <div className="msg-side__top">
            <label className="find__box"><Search size={14} aria-hidden="true" /><input type="search" aria-label="Search messages" value={wanted} onChange={(e) => setWanted(e.target.value)} placeholder={side === "platform" ? "School or words" : "Search"} /></label>
            <div className="msg-filters" role="group" aria-label="Show">
              {FILTERS.map(([key, label]) => <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}{count[key] > 0 && <span>{count[key]}</span>}</button>)}
            </div>
          </div>
          <div className="msg-list">
            {failed && <p role="alert" className="msg-quiet">{failed} <button type="button" className="erp-btn erp-btn--small" onClick={() => void loadList(wanted.trim())}>Try again</button></p>}
            {!list && !failed && <p className="msg-quiet">Loading…</p>}
            {list && !shown.length && <p className="msg-quiet">{lines.length || wanted ? "Nothing here." : "No messages yet. Start with \"New message\"."}</p>}
            {shown.map((line) => (
              <button key={line.id} type="button" className="msg-line" aria-current={line.id === openId || undefined} data-unread={line.unread > 0 || undefined} onClick={() => open(line.id)}>
                <span className="msg-face" aria-hidden="true">{initials(who(line))}</span>
                <span className="msg-line__text">
                  <span className="msg-line__top"><strong>{who(line)}</strong><time dateTime={line.last_at}>{whenShort(line.last_at)}</time></span>
                  <small>{about(line)}{line.status === "closed" && " · Closed"}</small>
                  <span className="msg-line__last"><span>{line.last.from_me && "You: "}{line.last.body}</span>{line.unread > 0 && <b aria-label={`${line.unread} unread`}>{line.unread}</b>}</span>
                </span>
              </button>
            ))}
          </div>
        </aside>

        <section className="msg-main" aria-label="Conversation">
          {writing ? (
            <NewMessage key={newSchool + newInvoice} side={side} categories={list?.categories ?? []} school={newSchool} invoice={newInvoice && { id: newInvoice, number: params.get("number") ?? "" }}
              onClose={() => open(null)} onSent={(id) => { open(id); void loadList(asked.current); }} />
          ) : !openId ? (
            <div className="msg-none"><MessageSquareText size={34} strokeWidth={1.4} aria-hidden="true" /><strong>Choose a conversation</strong><span>Or start one with &quot;New message&quot;.</span></div>
          ) : !thread ? (
            <div className="msg-none">{threadError ? <><span role="alert">{threadError}</span><span className="sb-row"><button type="button" className="erp-btn" onClick={() => open(null)}>Back</button><button type="button" className="erp-btn" onClick={() => load(openId)}>Try again</button></span></> : "Loading…"}</div>
          ) : (
            <>
              <header className="msg-head">
                <button type="button" className="msg-back" aria-label="Back to conversations" onClick={() => open(null)}><ArrowLeft size={18} /></button>
                <span className="msg-face" aria-hidden="true">{initials(who(thread))}</span>
                <div className="msg-head__who">
                  <h2>{side === "platform" && thread.tenant_id ? <Link href={`/super-admin/schools/${thread.tenant_id}`}>{who(thread)}</Link> : who(thread)}</h2>
                  <p>{about(thread)}{thread.invoice && <> · <Link href={side === "platform" ? `/super-admin/billing?invoice=${thread.invoice.id}` : "/settings/plan"}>Invoice {thread.invoice.number}</Link></>}</p>
                </div>
                <button type="button" className="erp-btn erp-btn--small" disabled={busy} onClick={() => void changeStatus()}>{thread.status === "open" ? "Close" : "Open again"}</button>
              </header>
              <div className="msg-scroll" ref={scroller} tabIndex={0} role="log" aria-label={`Messages: ${thread.subject}`}>
                {thread.messages.map((message, n) => <Bubble key={message.id} message={message} before={thread.messages[n - 1]} />)}
              </div>
              <form className="msg-write" onSubmit={(event) => { event.preventDefault(); void send(); }}>
                {thread.status === "closed" && <p className="msg-hint" role="status">This conversation is closed. A new message opens it again.</p>}
                {sendError && <p role="alert" className="sb-error">{sendError}</p>}
                <div className="msg-box">
                  <textarea ref={box} rows={1} value={draft} maxLength={LONGEST} aria-label="Your message" placeholder={side === "platform" ? `Write to ${who(thread)}` : "Write to eSkoolia"}
                    onChange={(e) => { setDrafts((now) => ({ ...now, [thread.id]: e.target.value })); setSendError(""); }}
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
                  <button type="submit" className="msg-send" disabled={busy || !draft.trim()} aria-label="Send"><Send size={16} aria-hidden="true" /></button>
                </div>
                <small className="msg-hint">{draft.length > LONGEST - 200 ? `${LONGEST - draft.length} letters left` : "Enter sends, Shift + Enter starts a new line"}</small>
              </form>
            </>
          )}
        </section>
      </div>
    </ErpPage>
  );
}

function NewMessage({ side, categories, school, invoice, onClose, onSent }: {
  side: ConnectSide; categories: ConnectList["categories"]; school: string; invoice: "" | { id: string; number: string }; onClose: () => void; onSent: (id: number) => void;
}) {
  const [form, setForm] = useState({ tenant_id: school, category: invoice || school ? "billing" : "question", subject: invoice ? `Payment for invoice ${invoice.number}`.trim() : "", body: "" });
  const [schools, setSchools] = useState<{ tenant_id: string; name: string }[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (side === "platform") getSchoolChoices().then(setSchools).catch((error) => setErrors({ form: words(error, "Could not load the schools.") }));
  }, [side]);
  const set = (key: keyof typeof form, value: string) => { setForm((now) => ({ ...now, [key]: value })); setErrors((now) => ({ ...now, [key]: "", form: "" })); };

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const missing: Record<string, string> = {
      ...(side === "platform" && !form.tenant_id ? { tenant_id: "Choose a school." } : {}),
      ...(form.subject.trim() ? {} : { subject: "Write a subject first." }),
      ...(form.body.trim() ? {} : { body: "Write a message first." }),
    };
    setErrors(missing);
    if (Object.keys(missing).length) return;
    setBusy(true);
    try {
      const { tenant_id, ...rest } = form;
      onSent((await startThread(side, { ...rest, ...(side === "platform" ? { tenant_id } : {}), ...(invoice ? { invoice_id: invoice.id } : {}) })).id);
    } catch (error) {
      const fields = error instanceof ApiError ? Object.entries(error.errors ?? {}).map(([key, value]) => [key, String([value].flat()[0])]) : [];
      const known = Object.fromEntries(fields.filter(([key]) => key in form));
      setErrors(Object.keys(known).length ? known : { form: words(error, "Not sent. Please try again.") });
      setBusy(false);
    }
  };
  const wrong = (key: string) => errors[key] && <span role="alert" className="sb-error">{errors[key]}</span>;

  return (
    <>
      <header className="msg-head">
        <div className="msg-head__who"><h2>New message</h2><p>{side === "school" ? "To the eSkoolia team" : "To the admin accounts of one school"}</p></div>
        <button type="button" className="erp-btn erp-btn--small" aria-label="Close" onClick={onClose}><X size={14} /></button>
      </header>
      <form className="connect-new" onSubmit={(event) => void send(event)} noValidate>
        {side === "platform" && (
          <label className="erp-field erp-field--wide"><span>School</span>
            <select value={form.tenant_id} onChange={(e) => set("tenant_id", e.target.value)}>
              <option value="">Choose a school</option>
              {schools.map((one) => <option key={one.tenant_id} value={one.tenant_id}>{one.name}</option>)}
            </select>{wrong("tenant_id")}
          </label>
        )}
        <label className="erp-field erp-field--wide"><span>About</span>
          <select value={form.category} onChange={(e) => set("category", e.target.value)}>{categories.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}</select>{wrong("category")}
        </label>
        <label className="erp-field erp-field--wide"><span>Subject</span>
          <input value={form.subject} maxLength={160} onChange={(e) => set("subject", e.target.value)} placeholder={side === "school" ? "For example: Report cards do not print" : "For example: Your renewal"} />{wrong("subject")}
        </label>
        <label className="erp-field erp-field--wide"><span>Message</span>
          <textarea rows={6} value={form.body} maxLength={LONGEST} autoFocus={!!invoice} onChange={(e) => set("body", e.target.value)}
            placeholder={invoice ? "When and how you paid, and the UTR or cheque number" : side === "school" ? "What happened, on which page, and since when" : "Your message"} />{wrong("body")}
        </label>
        {errors.form && <p role="alert" className="sb-error">{errors.form}</p>}
        <div><button type="submit" className="erp-btn erp-btn--primary" disabled={busy}><Send size={14} aria-hidden="true" /> {busy ? "Sending…" : "Send"}</button></div>
      </form>
    </>
  );
}

function Bubble({ message, before }: { message: ConnectMessage; before?: ConnectMessage }) {
  const day = dayName(message.created_at);
  const newDay = !before || dayName(before.created_at) !== day;
  const sameWriter = !newDay && before?.from_me === message.from_me && before.name === message.name;
  return (
    <>
      {newDay && <div className="msg-day"><span>{day}</span></div>}
      <div className={`msg-bubble${message.from_me ? " msg-bubble--mine" : ""}${sameWriter ? " msg-bubble--next" : ""}`}>
        {!sameWriter && <strong>{message.name}</strong>}
        <p>{message.body}</p>
        <small><time dateTime={message.created_at}>{timeOf(message.created_at)}</time>
          {message.from_me && (message.is_read
            ? <span className="msg-seen" title={message.read_at ? `Read ${dayName(message.read_at)}, ${timeOf(message.read_at)}` : undefined}><CheckCheck size={13} aria-hidden="true" /> Seen</span>
            : <span><Check size={13} aria-hidden="true" /> Sent</span>)}</small>
      </div>
    </>
  );
}
