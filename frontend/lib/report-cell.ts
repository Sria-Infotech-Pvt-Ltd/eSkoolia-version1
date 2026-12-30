export type ColumnKind = "text" | "person" | "date" | "month" | "badge" | "number" | "average" | "money" | "percent" | "overdue" | "absent";
export type ReportColumn = { key: string; label: string; money: boolean; kind?: ColumnKind; sortable?: boolean };

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const NUMBERS: ReadonlySet<string> = new Set<ColumnKind>(["number", "average", "money", "percent", "overdue"]);
const two = (n: number) => String(n).padStart(2, "0");

export const isNumber = (column: ReportColumn) => column.money || NUMBERS.has(column.kind ?? "");

/** ₹12,34,567, with paise only when there are any. */
export function rupees(value: unknown): string {
  const amount = Number(value) || 0;
  const digits = Number.isInteger(amount) ? 0 : 2;
  return `${amount < 0 ? "-" : ""}₹${Math.abs(amount).toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: 2 })}`;
}

/** One report value the way people read it: 29-12-2026 18:37, ₹30,000, 92.3%, Yes. */
export function reportCell(value: unknown, kind: ColumnKind = "text"): string {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (kind === "money") return rupees(value);
  if (kind === "percent") return `${Number(value).toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`;
  if (NUMBERS.has(kind)) return Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const text = String(value);
  const day = DATE.exec(text);
  if (day) return `${day[3]}-${day[2]}-${day[1]}`;
  if (MOMENT.test(text)) {
    const at = new Date(text);
    return `${two(at.getDate())}-${two(at.getMonth() + 1)}-${at.getFullYear()} ${two(at.getHours())}:${two(at.getMinutes())}`;
  }
  return text;
}

type Tone = "ok" | "warn" | "bad" | "";
const TONES: Record<string, Tone> = {
  Present: "ok", Absent: "bad", Late: "warn", Leave: "warn", "Half Day": "warn", Holiday: "",
  Posted: "ok", Bounced: "bad", Reversed: "bad", "Pending Clearance": "warn", "Pending Reconciliation": "warn", "Pending Verification": "warn",
  Returned: "ok", Issued: "", Overdue: "bad", Lost: "bad", Available: "ok", Low: "warn", "Out of stock": "bad", Active: "ok", Dropped: "bad",
};
export const toneOf = (value: unknown): Tone => TONES[String(value)] ?? "";
