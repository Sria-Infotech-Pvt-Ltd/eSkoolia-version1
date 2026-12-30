/** Small facts worked out from dates on a profile. Dates are read as text ("2026-12-28"), so no timezone can shift the day. */
import { toLocalISODate } from "@/lib/local-date";

function monthsBetween(from: string, to: string): number {
  const [y1, m1, d1] = from.slice(0, 10).split("-").map(Number);
  const [y2, m2, d2] = to.slice(0, 10).split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
}

const isDate = (v?: string | null): v is string => /^\d{4}-\d{2}-\d{2}/.test(v ?? "");

/** "37 yrs", or "" when the date is missing or in the future. */
export function ageOf(birth?: string | null, today = toLocalISODate()): string {
  const months = isDate(birth) ? monthsBetween(birth, today) : -1;
  return months < 0 ? "" : `${Math.floor(months / 12)} yrs`;
}

/** "4 yrs 2 mo" since a joining date, or "" when the date is missing or in the future. */
export function timeSince(date?: string | null, today = toLocalISODate()): string {
  const months = isDate(date) ? monthsBetween(date, today) : -1;
  if (months < 0) return "";
  if (months === 0) return "New";
  const [years, rest] = [Math.floor(months / 12), months % 12];
  return [years && `${years} yr${years === 1 ? "" : "s"}`, rest && `${rest} mo`].filter(Boolean).join(" ");
}

/** Keeps the open profile in the address, so Back from the edit form (or a refresh) opens it again. */
export function rememberOpenProfile(key: "staff" | "student", id: number | null) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set(key, String(id)); else url.searchParams.delete(key);
  window.history.replaceState(window.history.state, "", url);
}
