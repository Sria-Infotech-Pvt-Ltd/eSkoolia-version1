import { apiRequestWithRefresh } from "@/lib/api-auth";

export type CalendarKind = "holiday" | "event" | "exam" | "fee";

/** One line of the school calendar, for whoever is signed in. */
export interface CalendarItem {
  id?: number; date: string; end_date: string; title: string; kind: CalendarKind; detail: string;
  category?: string; no_school?: boolean; start_time?: string | null; end_time?: string | null;
}

/** An entry the school keeps itself: a day off, or an event on a working day. */
export interface CalendarEntry {
  id: number; academic_year: number | null; name: string; date: string; end_date: string | null; holiday_type: string; description: string;
  audience: "all" | "staff_only"; is_optional: boolean; is_day_off: boolean; category: string; classes: number[];
  start_time: string | null; end_time: string | null; remind_days: number; active_status: boolean;
}

export const CALENDAR_API = "/api/v1/core/holidays/";
/** Whoever may change the calendar. */
export const CALENDAR_EDIT = ["settings.holidays.add", "settings.holidays.edit", "academics.core_setup.add", "academics.core_setup.write"];

export const fetchCalendar = (from: string, to: string, childId?: number) =>
  apiRequestWithRefresh<CalendarItem[]>(`/api/v1/core/academic-calendar/?from=${from}&to=${to}${childId ? `&child_id=${childId}` : ""}`, { silent401: true });

export const dayText = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });

const compact = (iso: string) => iso.replace(/-/g, "");
const safe = (text: string) => text.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, "\\n");
/** Calendar files allow 75 bytes to a line; longer ones go on in the next, after a space. */
function folded(line: string): string {
  const parts: string[] = [];
  let part = "", size = 0;
  for (const c of line) {
    const bytes = new TextEncoder().encode(c).length;
    if (size + bytes > 73) { parts.push(part); part = ""; size = 0; }
    part += c; size += bytes;
  }
  return [...parts, part].join("\r\n ");
}

/** The calendar as a file that phones, Google Calendar and Outlook can open. */
export function calendarFile(items: CalendarItem[], name: string, now = new Date()): string {
  const stamp = `${now.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//eSkoolia//School calendar//EN", `X-WR-CALNAME:${safe(name)}`];
  items.forEach((item, n) => {
    // The day after the last one: a whole-day entry ends before that day begins.
    const [y, m, d] = item.end_date.split("-").map(Number);
    const after = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
    lines.push("BEGIN:VEVENT", `UID:${item.kind}-${item.id ?? n}-${item.date}@eskoolia`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compact(item.date)}`, `DTEND;VALUE=DATE:${compact(after)}`, `SUMMARY:${safe(item.title)}`);
    if (item.detail) lines.push(`DESCRIPTION:${safe(item.detail)}`);
    lines.push("END:VEVENT");
  });
  return [...lines, "END:VCALENDAR"].map(folded).join("\r\n") + "\r\n";
}
