"use client";

/**
 * Messages between teachers and parents: people on the left, the conversation with one of them on the right and
 * the answer box always under it. ?with=ID opens a person, ?student=ID the parent of that student.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Check, CheckCheck, Flag, MessageSquareText, Phone, Plus, Search, Send, X } from "lucide-react";
import { ErpPage } from "@/components/common/ErpPage";
import { usePermissions } from "@/hooks/usePermissions";
import { usePortalNotifications } from "@/hooks/usePortalNotifications";
import { fetchTeacherMe, GRIEVANCE_DRAFT } from "@/lib/api/teacher";
import {
  dayName, fetchConversations, fetchPeople, fetchThread, markRead, mergeMessages, sendMessage, timeOf, whenShort,
  type ChatMessage, type ConversationLine, type MessagePerson, type Portal, type Thread,
} from "@/lib/messages-api";
import { initials } from "@/lib/transport/format";

const LONGEST = 2000;
const QUICK: Record<Portal, string[]> = {
  teacher: ["Thank you for letting me know.", "I will look into it.", "Please send a leave note.", "Please meet me at school.", "Your child did well today."],
  parent: ["Thank you.", "Noted, I will take care of it.", "My child will be absent today.", "When can I meet you?", "Please call me when you are free."],
};
const FILTERS = [["all", "All"], ["unread", "Unread"], ["answer", "To answer"]] as const;
type Filter = (typeof FILTERS)[number][0];

const studentsLine = (students: { name: string; class_name: string }[]) => students.map((s) => [s.name, s.class_name].filter(Boolean).join(", ")).join(" and ");
const words = (error: unknown, fallback: string) => (error instanceof Error && error.message) || fallback;
const matches = (text: string, wanted: string) => wanted.toLowerCase().split(/\s+/).every((word) => text.toLowerCase().includes(word));

export function MessagesPage({ portal }: { portal: Portal }) {
  const { me } = usePermissions();
  const router = useRouter();
  const params = useSearchParams();
  const openId = Number(params.get("with")) || null;
  const wantedStudent = Number(params.get("student")) || null;

  const [list, setList] = useState<ConversationLine[] | null>(null);
  const [people, setPeople] = useState<MessagePerson[] | null>(null);
  const [failed, setFailed] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [wanted, setWanted] = useState("");
  const [picking, setPicking] = useState(false);
  const [thread, setThread] = useState<Thread | null>(null);
  const [threadError, setThreadError] = useState("");
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [about, setAbout] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [older, setOlder] = useState(false);
  const [note, setNote] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const opened = useRef(openId);
  opened.current = openId;

  // The open person is in the address, so Back returns to the list on a phone and a link can point at a conversation.
  const open = useCallback((id: number | null) => {
    window.history.pushState(null, "", id ? `?with=${id}` : window.location.pathname);
    setPicking(false);
    setNote("");
  }, []);

  const loadList = useCallback(() => fetchConversations(portal).then((answer) => { setList(answer.results); setFailed(""); })
    .catch((error) => setFailed(words(error, "Could not load your messages."))), [portal]);

  const read = useCallback(async (id: number) => {
    if (document.visibilityState !== "visible") return;
    try {
      const { read: count } = await markRead(portal, id);
      if (!count) return;
      setList((now) => now && now.map((line) => (line.id === id ? { ...line, unread: 0 } : line)));
      if (portal === "teacher") void fetchTeacherMe({ force: true }); // the number on the teacher's home page
    } catch { /* they stay unread until the next look */ }
  }, [portal]);

  const nearEnd = () => { const el = scroller.current; return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120; };
  const toEnd = () => requestAnimationFrame(() => { const el = scroller.current; if (el) el.scrollTop = el.scrollHeight; });

  // The quick replies come and go and the box grows: whoever was reading the last message still sees it.
  const shownWith = thread?.person.id;
  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let height = el.clientHeight;
    const watch = new ResizeObserver(() => {
      const wasAtEnd = el.scrollHeight - el.scrollTop - height < 60;
      height = el.clientHeight;
      if (wasAtEnd) el.scrollTop = el.scrollHeight;
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [shownWith]);

  const refresh = useCallback(async (id: number) => {
    try {
      const fresh = await fetchThread(portal, id);
      if (opened.current !== id) return;
      const follow = nearEnd();
      setThread((now) => (now && now.person.id === id ? { ...fresh, has_more: now.has_more, messages: mergeMessages(now.messages, fresh.messages) } : fresh));
      if (follow) toEnd();
      if (fresh.messages.some((message) => !message.from_me && !message.is_read)) void read(id);
    } catch { /* the next look tries again */ }
  }, [portal, read]);

  useEffect(() => { void loadList(); }, [loadList]);

  const load = useCallback((id: number) => {
    setThread(null);
    setThreadError("");
    fetchThread(portal, id).then((answer) => {
      if (opened.current !== id) return;
      setThread(answer);
      toEnd();
      if (answer.messages.some((message) => !message.from_me && !message.is_read)) void read(id);
      if (window.matchMedia("(min-width: 821px)").matches) box.current?.focus();
    }).catch((error) => { if (opened.current === id) setThreadError(words(error, "Could not open this conversation.")); });
  }, [portal, read]);

  useEffect(() => {
    setAbout(null);
    setSendError("");
    if (openId) load(openId); else setThread(null);
  }, [openId, load]);

  const needPeople = picking || !!wantedStudent;
  useEffect(() => {
    if (needPeople && !people) fetchPeople(portal).then(setPeople).catch((error) => setFailed(words(error, "Could not load the people you can write to.")));
  }, [needPeople, people, portal]);

  // A link from a student's profile opens the parent of that student.
  useEffect(() => {
    if (!wantedStudent || !people) return;
    const person = people.find((one) => one.student.id === wantedStudent);
    window.history.replaceState(null, "", person?.user_id ? `?with=${person.user_id}` : window.location.pathname);
    if (!person?.user_id) setNote(person ? `The parent of ${person.student.name} has no login yet.${person.phone ? ` Please call ${person.phone}.` : ""}` : "This student is not in one of your classes.");
  }, [wantedStudent, people]);

  usePortalNotifications(useCallback((event) => {
    const id = opened.current;
    if (event.kind === "message") {
      void loadList();
      if (id && event.sender_id === id) void refresh(id);
    } else if (event.kind === "message_read" && event.reader_id === id) {
      setThread((now) => now && { ...now, messages: now.messages.map((message) => (message.from_me && !message.is_read ? { ...message, is_read: true, read_at: event.read_at } : message)) });
    }
  }, [loadList, refresh]));

  // Without a live connection the page still keeps up.
  useEffect(() => {
    const look = () => { if (document.visibilityState !== "visible") return; void loadList(); if (opened.current) void refresh(opened.current); };
    const timer = setInterval(look, 30_000);
    window.addEventListener("focus", look);
    return () => { clearInterval(timer); window.removeEventListener("focus", look); };
  }, [loadList, refresh]);

  const showOlder = async () => {
    if (!thread?.messages.length || !openId) return;
    setOlder(true);
    try {
      const page = await fetchThread(portal, openId, thread.messages[0].id);
      const el = scroller.current, fromEnd = el ? el.scrollHeight - el.scrollTop : 0;
      setThread((now) => now && { ...now, has_more: page.has_more, messages: mergeMessages(page.messages, now.messages) });
      requestAnimationFrame(() => { if (el) el.scrollTop = el.scrollHeight - fromEnd; });
    } catch (error) {
      setSendError(words(error, "Could not load the earlier messages."));
    } finally {
      setOlder(false);
    }
  };

  const draft = (openId && drafts[openId]) || "";
  const write = (text: string) => { if (openId) setDrafts((now) => ({ ...now, [openId]: text.slice(0, LONGEST) })); setSendError(""); };
  useEffect(() => { // the box grows with the text
    const el = box.current;
    if (el) { el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight + 2, 150)}px`; }
  }, [draft, openId, thread]);

  const send = async () => {
    const body = draft.trim();
    if (!openId || !thread || !body || sending) return;
    const id = openId, students = thread.person.students;
    setSending(true);
    setSendError("");
    try {
      const sent = await sendMessage(portal, id, body, about ?? (students.length === 1 ? students[0].id : undefined));
      setDrafts((now) => ({ ...now, [id]: "" }));
      if (opened.current === id) { setThread((now) => now && { ...now, messages: mergeMessages(now.messages, [sent]) }); toEnd(); }
      void loadList();
    } catch (error) {
      setSendError(words(error, "Not sent. Please try again."));
    } finally {
      setSending(false);
      box.current?.focus();
    }
  };

  const unread = list?.filter((line) => line.unread > 0).length ?? 0;
  const toAnswer = list?.filter((line) => !line.last.from_me).length ?? 0;
  const shown = useMemo(() => (list ?? []).filter((line) =>
    (filter === "all" || (filter === "unread" ? line.unread > 0 : !line.last.from_me))
    && (!wanted.trim() || matches(`${line.name} ${line.role} ${studentsLine(line.students)} ${line.last.body}`, wanted.trim()))), [list, filter, wanted]);
  const candidates = useMemo(() => (people ?? []).filter((one) => !wanted.trim() || matches(`${one.name} ${one.role} ${one.student.name} ${one.student.class_name} ${one.phone}`, wanted.trim())), [people, wanted]);
  const other = portal === "teacher" ? "parent" : "teacher";
  const mayTakeFurther = portal === "teacher" && thread?.messages.some((message) => !message.from_me);

  const takeFurther = () => {
    const last = thread && [...thread.messages].reverse().find((message) => !message.from_me);
    if (!thread || !last) return;
    sessionStorage.setItem(GRIEVANCE_DRAFT, `${thread.person.name} wrote: ${last.body}`);
    router.push("/teacher/grievances");
  };

  return (
    <ErpPage title="Messages" accent={portal === "teacher" ? "with parents" : "with teachers"}
      sub={portal === "teacher" ? "Write to the parents of your classes and see when they have read it." : `Write to ${me?.first_name ? "your child's" : "the"} teachers and see when they have read it.`}
      actions={<button type="button" className="erp-btn erp-btn--primary" onClick={() => { open(null); setWanted(""); setPicking(true); }}><Plus size={14} /> New message</button>}>
      {note && <p role="status" className="sb-said"><span>{note}</span><button type="button" aria-label="Close" onClick={() => setNote("")}><X size={13} /></button></p>}
      <div className={openId ? "msg msg--open" : "msg"}>
        <aside className="msg-side" aria-label={picking ? "Write to" : "Conversations"}>
          <div className="msg-side__top">
            {picking && <div className="msg-side__pick"><strong>Write to</strong><button type="button" aria-label="Back to conversations" onClick={() => { setPicking(false); setWanted(""); }}><X size={15} /></button></div>}
            <label className="find__box"><Search size={14} aria-hidden="true" /><input type="search" aria-label={picking ? `Find a ${other}` : "Search messages"} value={wanted} onChange={(e) => setWanted(e.target.value)} placeholder={picking && portal === "teacher" ? "Student, parent or class" : "Search"} /></label>
            {!picking && (
              <div className="msg-filters" role="group" aria-label="Show">
                {FILTERS.map(([key, label]) => {
                  const count = key === "unread" ? unread : key === "answer" ? toAnswer : 0;
                  return <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}{count > 0 && <span>{count}</span>}</button>;
                })}
              </div>
            )}
          </div>
          <div className="msg-list">
            {failed && <p role="alert" className="msg-quiet">{failed} <button type="button" className="erp-btn erp-btn--small" onClick={() => { setFailed(""); void loadList(); }}>Try again</button></p>}
            {picking ? (
              <>
                {!people && !failed && <p className="msg-quiet">Loading…</p>}
                {people && !candidates.length && <p className="msg-quiet">{people.length ? "Nobody found." : portal === "teacher" ? "No students in your classes yet." : "No teachers are set for your child's class yet."}</p>}
                {candidates.map((one) => one.user_id ? (
                  <button key={`${one.user_id}-${one.student.id}`} type="button" className="msg-line" onClick={() => { open(one.user_id); setWanted(""); }}>
                    <span className="msg-face" aria-hidden="true">{initials(portal === "teacher" ? one.student.name : one.name)}</span>
                    <span className="msg-line__text"><strong>{portal === "teacher" ? one.student.name : one.name}</strong><small>{portal === "teacher" ? `${one.name}, ${one.role} · ${one.student.class_name}` : `${one.role} · ${one.student.name}`}</small></span>
                  </button>
                ) : (
                  <div key={`none-${one.student.id}`} className="msg-line msg-line--off">
                    <span className="msg-face" aria-hidden="true">{initials(one.student.name)}</span>
                    <span className="msg-line__text"><strong>{one.student.name}</strong><small>{one.name ? `${one.name} has no login yet` : "No parent on the profile"}{one.phone && <> · <a href={`tel:${one.phone}`}>Call {one.phone}</a></>}</small></span>
                  </div>
                ))}
              </>
            ) : (
              <>
                {!list && !failed && <p className="msg-quiet">Loading…</p>}
                {list && !shown.length && <p className="msg-quiet">{list.length ? "Nothing here." : `No messages yet. Start with "New message".`}</p>}
                {shown.map((line) => (
                  <button key={line.id} type="button" className="msg-line" aria-current={line.id === openId || undefined} data-unread={line.unread > 0 || undefined} onClick={() => open(line.id)}>
                    <span className="msg-face" aria-hidden="true">{initials(line.name)}</span>
                    <span className="msg-line__text">
                      <span className="msg-line__top"><strong>{line.name}</strong><time dateTime={line.last.created_at}>{whenShort(line.last.created_at)}</time></span>
                      <small>{portal === "teacher" ? studentsLine(line.students) || line.role : [line.role, line.students.map((s) => s.name).join(", ")].filter(Boolean).join(" · ")}</small>
                      <span className="msg-line__last"><span>{line.last.from_me && (line.last.is_read ? <CheckCheck size={13} className="msg-seen" aria-label="Read" /> : <Check size={13} aria-label="Sent" />)}{line.last.body}</span>{line.unread > 0 && <b aria-label={`${line.unread} unread`}>{line.unread}</b>}</span>
                    </span>
                  </button>
                ))}
              </>
            )}
          </div>
        </aside>

        <section className="msg-main" aria-label="Conversation">
          {!openId ? (
            <div className="msg-none"><MessageSquareText size={34} strokeWidth={1.4} aria-hidden="true" /><strong>Choose a conversation</strong><span>Or write to a {other} with &quot;New message&quot;.</span></div>
          ) : !thread ? (
            <div className="msg-none">{threadError ? <><span role="alert">{threadError}</span><span className="sb-row"><button type="button" className="erp-btn" onClick={() => open(null)}>Back</button><button type="button" className="erp-btn" onClick={() => load(openId)}>Try again</button></span></> : <span>Loading…</span>}</div>
          ) : (
            <>
              <header className="msg-head">
                <button type="button" className="msg-back" aria-label="Back to conversations" onClick={() => open(null)}><ArrowLeft size={18} /></button>
                <span className="msg-face" aria-hidden="true">{initials(thread.person.name)}</span>
                <div className="msg-head__who"><h2>{thread.person.name}</h2><p>{[thread.person.role, studentsLine(thread.person.students)].filter(Boolean).join(" · ")}</p></div>
                {mayTakeFurther && <button type="button" className="erp-btn erp-btn--small" title="Open a grievance with the last message" onClick={takeFurther}><Flag size={12} aria-hidden="true" /> <span>Take further</span></button>}
                {thread.person.phone && <a className="erp-btn erp-btn--small" href={`tel:${thread.person.phone}`} aria-label={`Call ${thread.person.phone}`}><Phone size={12} aria-hidden="true" /> <span>{thread.person.phone}</span></a>}
              </header>
              <div className="msg-scroll" ref={scroller} tabIndex={0} role="log" aria-label={`Messages with ${thread.person.name}`}>
                {thread.has_more && <button type="button" className="erp-btn erp-btn--small msg-older" disabled={older} onClick={() => void showOlder()}>{older ? "Loading…" : "Show earlier messages"}</button>}
                {!thread.messages.length && <p className="msg-quiet">No messages yet. Write the first one below.</p>}
                {thread.messages.map((message, n) => <Bubble key={message.id} message={message} before={thread.messages[n - 1]} several={thread.person.students.length > 1} />)}
              </div>
              {thread.person.can_write ? (
                <form className="msg-write" onSubmit={(event) => { event.preventDefault(); void send(); }}>
                  {thread.person.students.length > 1 && (
                    <div className="msg-about" role="group" aria-label="About which child"><span>About</span>
                      {[{ id: null as number | null, name: "Everyone" }, ...thread.person.students].map((one) => <button key={one.id ?? 0} type="button" aria-pressed={about === one.id} onClick={() => setAbout(one.id)}>{one.name}</button>)}
                    </div>
                  )}
                  {!draft && <div className="msg-quick" role="group" aria-label="Quick replies">{QUICK[portal].map((text) => <button key={text} type="button" onClick={() => { write(text); box.current?.focus(); }}>{text}</button>)}</div>}
                  {sendError && <p role="alert" className="sb-error">{sendError}</p>}
                  <div className="msg-box">
                    <textarea ref={box} rows={1} value={draft} maxLength={LONGEST} aria-label={`Message to ${thread.person.name}`} placeholder={`Write to ${thread.person.name}`}
                      onChange={(e) => write(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
                    <button type="submit" className="msg-send" disabled={sending || !draft.trim()} aria-label="Send"><Send size={16} aria-hidden="true" /></button>
                  </div>
                  <small className="msg-hint">{draft.length > LONGEST - 200 ? `${LONGEST - draft.length} letters left` : "Enter sends, Shift + Enter starts a new line"}</small>
                </form>
              ) : <p className="msg-closed">This person can no longer receive messages.</p>}
            </>
          )}
        </section>
      </div>
    </ErpPage>
  );
}

function Bubble({ message, before, several }: { message: ChatMessage; before?: ChatMessage; several: boolean }) {
  const day = dayName(message.created_at);
  const newDay = !before || dayName(before.created_at) !== day;
  return (
    <>
      {newDay && <div className="msg-day"><span>{day}</span></div>}
      <div className={`msg-bubble${message.from_me ? " msg-bubble--mine" : ""}${!newDay && before?.from_me === message.from_me ? " msg-bubble--next" : ""}`}>
        {(message.subject || (several && message.about)) && <strong>{[several && message.about, message.subject].filter(Boolean).join(": ")}</strong>}
        <p>{message.body}</p>
        <small><time dateTime={message.created_at}>{timeOf(message.created_at)}</time>
          {message.from_me && (message.is_read
            ? <span className="msg-seen" title={message.read_at ? `Read ${dayName(message.read_at)}, ${timeOf(message.read_at)}` : undefined}><CheckCheck size={13} aria-hidden="true" /> Seen</span>
            : <span><Check size={13} aria-hidden="true" /> Sent</span>)}</small>
      </div>
    </>
  );
}
