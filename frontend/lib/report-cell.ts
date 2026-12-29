export type ReportColumn = { key: string; label: string; money: boolean };

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const two = (n: number) => String(n).padStart(2, "0");

/** One report value the way people read it: 29-12-2026 18:37, 30,000.00, Yes. */
export function reportCell(value: unknown, money = false): string {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (money) return Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const text = String(value);
  const day = DATE.exec(text);
  if (day) return `${day[3]}-${day[2]}-${day[1]}`;
  if (MOMENT.test(text)) {
    const at = new Date(text);
    return `${two(at.getDate())}-${two(at.getMonth() + 1)}-${at.getFullYear()} ${two(at.getHours())}:${two(at.getMinutes())}`;
  }
  return text;
}
