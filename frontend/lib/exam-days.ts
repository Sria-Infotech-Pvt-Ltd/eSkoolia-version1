/** Days and hours of an exam, always read as the school's own calendar day. */
const parts = (iso: string) => {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day);
};

export const formatDate = (iso: string | null) => (iso ? parts(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "No date yet");
export const formatDay = (iso: string) => parts(iso).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });

/** "14:30" as "2:30 pm" */
export function formatHour(time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  if (Number.isNaN(hour)) return "";
  return `${hour % 12 || 12}:${String(minute || 0).padStart(2, "0")} ${hour < 12 ? "am" : "pm"}`;
}

export function daysUntil(iso: string, today: Date = new Date()): number {
  return Math.round((parts(iso).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86_400_000);
}
