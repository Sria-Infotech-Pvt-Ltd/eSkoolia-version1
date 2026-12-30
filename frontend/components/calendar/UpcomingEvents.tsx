"use client";

/** The next few things on the school calendar, for a home page. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { CalendarDays, ChevronRight } from "lucide-react";
import { dayText, fetchCalendar, type CalendarItem } from "@/lib/api/calendar";
import { toLocalISODate } from "@/lib/local-date";
import { CALENDAR_KINDS } from "./AcademicCalendar";

const AHEAD = 45;

/** "Today", "Tomorrow", "In 5 days"; an event that has begun is on "Now". */
export function howSoon(iso: string, today: string): string {
  const days = Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  return days < 0 ? "Now" : days === 0 ? "Today" : days === 1 ? "Tomorrow" : `In ${days} days`;
}

export function UpcomingEvents({ href, childId }: { href: string; childId?: number }) {
  const [items, setItems] = useState<CalendarItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const today = toLocalISODate();

  useEffect(() => {
    let current = true;
    const until = new Date();
    until.setDate(until.getDate() + AHEAD);
    setFailed(false);
    fetchCalendar(today, toLocalISODate(until), childId)
      .then((rows) => { if (current) setItems(rows.slice(0, 5)); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [today, childId]);

  return (
    <div style={{ background: "var(--bg-1)", border: "1px solid var(--bd)", borderRadius: 14, overflow: "hidden" }}>
      <div style={{ padding: "11px 14px", borderBottom: "1px solid var(--bd)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, fontWeight: 600, color: "var(--ink-1)" }}>
          <span style={{ width: 24, height: 24, borderRadius: 6, background: "var(--pu-soft)", display: "grid", placeItems: "center" }}><CalendarDays size={12} color="var(--pu)" /></span>
          Coming up
        </span>
        <Link href={href} style={{ fontSize: 11, color: "var(--pu)", display: "flex", alignItems: "center", gap: 2, fontWeight: 500, textDecoration: "none" }}>Calendar <ChevronRight size={11} /></Link>
      </div>
      <div style={{ padding: "6px 14px 10px", fontSize: 12, color: "var(--ink-3)" }}>
        {failed && <p style={{ margin: "8px 0" }}>The calendar could not be loaded.</p>}
        {!failed && !items && <p style={{ margin: "8px 0" }}>Loading…</p>}
        {!failed && items?.length === 0 && <p style={{ margin: "8px 0" }}>Nothing planned in the next {AHEAD} days.</p>}
        {!failed && items?.map((item, n) => (
          <div key={`${item.kind}-${item.id ?? n}-${item.date}`} title={item.detail} style={{ display: "flex", gap: 10, padding: "8px 0", borderTop: n ? "1px solid var(--bd)" : "none" }}>
            <span style={{ width: 4, borderRadius: 4, flexShrink: 0, background: CALENDAR_KINDS[item.kind].fg }} />
            <span style={{ minWidth: 0, flex: 1 }}>
              <span style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "var(--ink-1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.title}</span>
              <span>{dayText(item.date)}{item.end_date !== item.date ? ` \u2013 ${dayText(item.end_date)}` : ""}</span>
            </span>
            <span style={{ flexShrink: 0, fontWeight: 600, color: CALENDAR_KINDS[item.kind].fg }}>{howSoon(item.date, today)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
