"use client";

/** Holidays, school events and exam days for whoever is signed in. Used by every portal. */
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { toLocalISODate } from "@/lib/local-date";

interface CalendarItem { date: string; end_date: string; title: string; kind: "holiday" | "event" | "exam"; detail: string }

const KIND = {
  holiday: { label: "Holiday", fg: "var(--danger)", bg: "var(--danger-soft)" },
  event: { label: "School event", fg: "var(--info)", bg: "var(--info-soft)" },
  exam: { label: "Exam", fg: "var(--pu)", bg: "var(--pu-soft)" },
} as const;
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const navButton = { width: 32, height: 32, borderRadius: 8, border: "1px solid var(--bd)", background: "var(--bg-1)", cursor: "pointer", display: "grid", placeItems: "center" } as const;

const dayText = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });

export function AcademicCalendar({ childId, childName }: { childId?: number; childName?: string }) {
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [items, setItems] = useState<CalendarItem[] | null>(null);
  const [failed, setFailed] = useState(false);

  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  const from = toLocalISODate(month);
  const to = toLocalISODate(last);
  const today = toLocalISODate(new Date());

  useEffect(() => {
    let current = true;
    setItems(null);
    setFailed(false);
    apiRequestWithRefresh<CalendarItem[]>(`/api/v1/core/academic-calendar/?from=${from}&to=${to}${childId ? `&child_id=${childId}` : ""}`)
      .then((rows) => { if (current) setItems(rows); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [from, to, childId]);

  const move = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));
  const cells: (string | null)[] = [
    ...Array<null>((month.getDay() + 6) % 7).fill(null),
    ...Array.from({ length: last.getDate() }, (_, i) => toLocalISODate(new Date(month.getFullYear(), month.getMonth(), i + 1))),
  ];
  const on = (iso: string) => (items ?? []).filter((i) => i.date <= iso && iso <= i.end_date);

  return (
    <div style={{ background: "var(--bg-1)", border: "1px solid var(--bd)", borderRadius: 18, boxShadow: "var(--sh-1)", padding: "24px 26px" }}>
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 16 }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <h1 style={{ fontSize: 26, fontWeight: 700, color: "var(--ink-1)", margin: 0 }}>Academic Calendar</h1>
          <p style={{ fontSize: 13, color: "var(--ink-2)", margin: "4px 0 0" }}>Holidays, school events and {childName ? `${childName}\u2019s exams` : "exam days"}.</p>
        </div>
        <button aria-label="Previous month" onClick={() => move(-1)} style={navButton}><ChevronLeft size={16} /></button>
        <strong style={{ minWidth: 140, textAlign: "center", color: "var(--ink-1)" }}>{month.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</strong>
        <button aria-label="Next month" onClick={() => move(1)} style={navButton}><ChevronRight size={16} /></button>
      </div>

      {failed && <p role="alert" style={{ color: "var(--danger)", fontSize: 13 }}>Could not load the calendar. Please refresh the page.</p>}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 4 }}>
        {DAYS.map((d) => <div key={d} style={{ fontSize: 11, fontWeight: 700, color: "var(--ink-3)", textAlign: "center", padding: 4 }}>{d}</div>)}
        {cells.map((iso, i) => iso === null ? <div key={`blank-${i}`} /> : (
          <div key={iso} style={{ minHeight: 74, minWidth: 0, borderRadius: 10, padding: 6, border: `1px solid ${iso === today ? "var(--pu)" : "var(--bd)"}`, background: iso === today ? "var(--pu-tint)" : "var(--bg-1)" }}>
            <div style={{ fontSize: 12, fontWeight: iso === today ? 700 : 500, color: "var(--ink-2)", marginBottom: 3 }}>{Number(iso.slice(8))}</div>
            {on(iso).slice(0, 3).map((item, n) => (
              <div key={n} title={[item.title, item.detail].filter(Boolean).join(" \u2014 ")} style={{ fontSize: 10.5, fontWeight: 600, borderRadius: 5, padding: "1px 5px", marginBottom: 2, color: KIND[item.kind].fg, background: KIND[item.kind].bg, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.title}</div>
            ))}
            {on(iso).length > 3 && <div style={{ fontSize: 10, color: "var(--ink-3)" }}>+{on(iso).length - 3} more</div>}
          </div>
        ))}
      </div>

      <h2 style={{ fontSize: 14, fontWeight: 700, color: "var(--ink-1)", margin: "20px 0 8px" }}>This month</h2>
      {items === null && !failed && <p style={{ fontSize: 13, color: "var(--ink-3)" }}>Loading\u2026</p>}
      {items?.length === 0 && <p style={{ fontSize: 13, color: "var(--ink-3)" }}>Nothing is planned this month.</p>}
      {items?.map((item, n) => (
        <div key={n} style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "baseline", padding: "8px 0", borderTop: n ? "1px solid var(--bd)" : "none", fontSize: 13 }}>
          <span style={{ minWidth: 100, color: "var(--ink-2)" }}>{dayText(item.date)}{item.end_date !== item.date ? ` \u2013 ${dayText(item.end_date)}` : ""}</span>
          <span style={{ fontSize: 11, fontWeight: 700, borderRadius: 999, padding: "1px 8px", color: KIND[item.kind].fg, background: KIND[item.kind].bg }}>{KIND[item.kind].label}</span>
          <strong style={{ color: "var(--ink-1)", fontWeight: 600 }}>{item.title}</strong>
          {item.detail && <span style={{ color: "var(--ink-3)" }}>{item.detail}</span>}
        </div>
      ))}
    </div>
  );
}
