/**
 * YYYY-MM-DD on this computer's own calendar. `date.toISOString().slice(0, 10)` gives the
 * day in UTC, which in India is the day before for anything earlier than 5:30 in the morning,
 * and so for every date made from midnight.
 */
export function toLocalISODate(date: Date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
