import { toLocalISODate } from "@/lib/local-date";

export type DateRange = { start: string; end: string };

/** The periods people ask for by name, on this computer's calendar. A week starts on Monday. */
export const PERIODS: { key: string; label: string; range: (today: Date) => DateRange }[] = [
  { key: "", label: "All dates", range: () => ({ start: "", end: "" }) },
  { key: "today", label: "Today", range: (t) => span(t, t) },
  { key: "yesterday", label: "Yesterday", range: (t) => span(day(t, -1), day(t, -1)) },
  { key: "week", label: "This week", range: (t) => span(day(t, -((t.getDay() + 6) % 7)), t) },
  { key: "month", label: "This month", range: (t) => span(new Date(t.getFullYear(), t.getMonth(), 1), t) },
  { key: "last-month", label: "Last month", range: (t) => span(new Date(t.getFullYear(), t.getMonth() - 1, 1), new Date(t.getFullYear(), t.getMonth(), 0)) },
  { key: "90-days", label: "Last 90 days", range: (t) => span(day(t, -89), t) },
];

const day = (from: Date, days: number) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);
const span = (start: Date, end: Date): DateRange => ({ start: toLocalISODate(start), end: toLocalISODate(end) });

/** The name of a chosen range, or "custom" when it is not one of the periods. */
export function periodOf(start: string, end: string, today = new Date()): string {
  return PERIODS.find(({ range }) => { const r = range(today); return r.start === start && r.end === end; })?.key ?? "custom";
}
