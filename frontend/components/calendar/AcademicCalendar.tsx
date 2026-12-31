"use client";

/** Holidays, school events, exam days and, for parents, fee dates. Used by every portal.
 *  Those who keep the calendar can add and change entries here. */
import { useEffect, useState } from "react";
import { CalendarPlus, ChevronLeft, ChevronRight, Pencil, Plus } from "lucide-react";
import { usePermissions } from "@/hooks/usePermissions";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { CALENDAR_API, CALENDAR_EDIT, calendarFile, dayText, fetchCalendar, type CalendarEntry, type CalendarItem, type CalendarKind } from "@/lib/api/calendar";
import { toLocalISODate } from "@/lib/local-date";
import { EventEditor } from "./EventEditor";

export const CALENDAR_KINDS = {
  holiday: { label: "Holiday", fg: "var(--danger)", bg: "var(--danger-soft)" },
  event: { label: "School event", fg: "var(--info)", bg: "var(--info-soft)" },
  exam: { label: "Exam", fg: "var(--pu)", bg: "var(--pu-soft)" },
  fee: { label: "Fee due", fg: "var(--warn)", bg: "var(--warn-soft)" },
} as const;
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const navButton = { width: 32, height: 32, borderRadius: 8, border: "1px solid var(--bd)", background: "var(--bg-1)", cursor: "pointer", display: "grid", placeItems: "center" } as const;

const textButton = { ...navButton, width: "auto", padding: "0 12px", display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600, color: "var(--pu)" } as const;

export function AcademicCalendar({ childId, childName }: { childId?: number; childName?: string }) {
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [items, setItems] = useState<CalendarItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [hidden, setHidden] = useState<CalendarKind[]>([]);
  const [ahead, setAhead] = useState(false);
  const [editor, setEditor] = useState<{ entry?: CalendarEntry; date?: string } | null>(null);
  const [version, setVersion] = useState(0);
  const [note, setNote] = useState("");
  const { can } = usePermissions();
  // Families only read the calendar, whatever else their login may do.
  const mayEdit = childName === undefined && childId === undefined && can(CALENDAR_EDIT);

  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  const today = toLocalISODate(new Date());
  // The list can show everything that is still to come, so that a family can plan its year.
  const nextYear = new Date(new Date().getFullYear() + 1, new Date().getMonth(), new Date().getDate());
  const from = ahead ? today : toLocalISODate(month);
  const to = toLocalISODate(ahead ? nextYear : last);

  useEffect(() => {
    let current = true;
    setItems(null);
    setFailed(false);
    fetchCalendar(from, to, childId)
      .then((rows) => { if (current) setItems(rows); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [from, to, childId, version]);

  const kinds = (Object.keys(CALENDAR_KINDS) as CalendarKind[]).filter((kind) => (items ?? []).some((i) => i.kind === kind));
  const shown = (items ?? []).filter((i) => !hidden.includes(i.kind));

  const edit = (item: CalendarItem) => {
    if (!mayEdit || !item.id) return;
    setNote("");
    apiRequestWithRefresh<CalendarEntry>(`${CALENDAR_API}${item.id}/`).then((entry) => setEditor({ entry })).catch(() => setNote("This entry could not be opened. Please try again."));
  };
  const remove = async (entry: CalendarEntry) => {
    if (!window.confirm(`Remove \u201c${entry.name}\u201d from the calendar?`)) return;
    try {
      await apiRequestWithRefresh(`${CALENDAR_API}${entry.id}/`, { method: "DELETE" });
      setEditor(null); setNote(`\u201c${entry.name}\u201d was removed.`); setVersion((v) => v + 1);
    } catch {
      setNote("It could not be removed. Please try again.");
    }
  };
  const download = () => {
    const file = new Blob([calendarFile(shown, childName ? `School calendar: ${childName}` : "School calendar")], { type: "text/calendar;charset=utf-8" });
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file), download: "school-calendar.ics" });
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const move = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));
  const cells: (string | null)[] = [
    ...Array<null>((month.getDay() + 6) % 7).fill(null),
    ...Array.from({ length: last.getDate() }, (_, i) => toLocalISODate(new Date(month.getFullYear(), month.getMonth(), i + 1))),
  ];
  const on = (iso: string) => shown.filter((i) => i.date <= iso && iso <= i.end_date);

  return (
    <div className="erp-frame erp-frame--solo">
      <div className="erp-head">
        <div style={{ flex: 1, minWidth: 200 }}>
          <h1 className="erp-title">Academic <em>Calendar</em></h1>
          <p className="erp-sub">Holidays, school events and {childName ? `${childName}\u2019s exams and fee dates` : "exam days"}.</p>
        </div>
        {mayEdit && <button type="button" onClick={() => { setNote(""); setEditor({}); }} style={textButton}><Plus size={14} />Add event</button>}
        <button type="button" onClick={download} disabled={!shown.length} title="Save these dates to your phone or computer calendar" style={{ ...textButton, opacity: shown.length ? 1 : 0.5 }}><CalendarPlus size={14} />Add to my calendar</button>
        <button aria-label="Previous month" onClick={() => move(-1)} style={navButton}><ChevronLeft size={16} /></button>
        <strong style={{ minWidth: 140, textAlign: "center", color: "var(--ink-1)" }}>{month.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</strong>
        <button aria-label="Next month" onClick={() => move(1)} style={navButton}><ChevronRight size={16} /></button>
      </div>

      {failed && <p role="alert" style={{ color: "var(--danger)", fontSize: 13 }}>Could not load the calendar. Please refresh the page.</p>}

      {note && <p role="status" style={{ fontSize: 13, color: "var(--ink-2)" }}>{note}</p>}
      {kinds.length > 1 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
          {kinds.map((kind) => {
            const on = !hidden.includes(kind);
            return (
              <button key={kind} type="button" aria-pressed={on} onClick={() => setHidden((now) => (on ? [...now, kind] : now.filter((k) => k !== kind)))}
                style={{ fontSize: 11.5, fontWeight: 700, borderRadius: 999, padding: "4px 11px", cursor: "pointer", border: "1px solid var(--bd)", color: on ? CALENDAR_KINDS[kind].fg : "var(--ink-3)", background: on ? CALENDAR_KINDS[kind].bg : "var(--bg-1)" }}>
                {CALENDAR_KINDS[kind].label}
              </button>
            );
          })}
        </div>
      )}

      {!ahead && <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 4 }}>
        {DAYS.map((d) => <div key={d} style={{ fontSize: 11, fontWeight: 700, color: "var(--ink-3)", textAlign: "center", padding: 4 }}>{d}</div>)}
        {cells.map((iso, i) => iso === null ? <div key={`blank-${i}`} /> : (
          <div key={iso} style={{ minHeight: 74, minWidth: 0, borderRadius: 10, padding: 6, border: `1px solid ${iso === today ? "var(--pu)" : "var(--bd)"}`, background: iso === today ? "var(--pu-tint)" : "var(--bg-1)" }}>
            <div style={{ fontSize: 12, fontWeight: iso === today ? 700 : 500, color: "var(--ink-2)", marginBottom: 3 }}>{Number(iso.slice(8))}</div>
            {on(iso).slice(0, 3).map((item, n) => (
              <div key={n} title={[item.title, item.detail].filter(Boolean).join(" \u2014 ")} style={{ fontSize: 10.5, fontWeight: 600, borderRadius: 5, padding: "1px 5px", marginBottom: 2, color: CALENDAR_KINDS[item.kind].fg, background: CALENDAR_KINDS[item.kind].bg, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.title}</div>
            ))}
            {on(iso).length > 3 && <div style={{ fontSize: 10, color: "var(--ink-3)" }}>+{on(iso).length - 3} more</div>}
          </div>
        ))}
      </div>}

      <h2 style={{ fontSize: 14, fontWeight: 700, color: "var(--ink-1)", margin: "20px 0 8px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        {ahead ? "Everything ahead" : "This month"}
        <button type="button" onClick={() => setAhead(!ahead)} style={textButton}>{ahead ? "Back to the month" : "Show everything ahead"}</button>
      </h2>
      {items === null && !failed && <p style={{ fontSize: 13, color: "var(--ink-3)" }}>Loading…</p>}
      {items && shown.length === 0 && <p style={{ fontSize: 13, color: "var(--ink-3)" }}>{ahead ? "Nothing is planned yet." : "Nothing is planned this month."}</p>}
      {shown.map((item, n) => (
        <div key={n} style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "baseline", padding: "8px 0", borderTop: n ? "1px solid var(--bd)" : "none", fontSize: 13 }}>
          <span style={{ minWidth: 100, color: "var(--ink-2)" }}>{dayText(item.date)}{item.end_date !== item.date ? ` \u2013 ${dayText(item.end_date)}` : ""}</span>
          <span style={{ fontSize: 11, fontWeight: 700, borderRadius: 999, padding: "1px 8px", color: CALENDAR_KINDS[item.kind].fg, background: CALENDAR_KINDS[item.kind].bg }}>{CALENDAR_KINDS[item.kind].label}</span>
          <strong style={{ color: "var(--ink-1)", fontWeight: 600 }}>{item.title}</strong>
          {item.category && <span style={{ fontSize: 11, color: "var(--ink-2)", border: "1px solid var(--bd)", borderRadius: 999, padding: "1px 8px" }}>{item.category}</span>}
          {item.kind === "event" && item.no_school && <span style={{ fontSize: 11, fontWeight: 700, color: "var(--danger)" }}>No school</span>}
          {item.detail && <span style={{ color: "var(--ink-3)", flex: "1 1 200px" }}>{item.detail}</span>}
          {mayEdit && item.id && <button type="button" aria-label={`Change ${item.title}`} onClick={() => edit(item)} style={{ ...navButton, width: 28, height: 28, marginLeft: "auto" }}><Pencil size={12} /></button>}
        </div>
      ))}

      {editor && (
        <EventEditor
          entry={editor.entry} date={editor.date ?? (toLocalISODate(month) <= today && today <= toLocalISODate(last) ? today : toLocalISODate(month))}
          onClose={() => setEditor(null)} onRemove={editor.entry ? () => void remove(editor.entry as CalendarEntry) : undefined}
          onSaved={(message) => { setEditor(null); setNote(message); setVersion((v) => v + 1); }}
        />
      )}
    </div>
  );
}
