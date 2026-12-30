"use client";

import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import { isNumber, reportCell, rupees, toneOf, type ReportColumn } from "@/lib/report-cell";

/** Boards ask for 75% attendance. */
const LOW_ATTENDANCE = 75;

type Row = Record<string, unknown>;

function Cell({ column, value }: { column: ReportColumn; value: unknown }) {
  const kind = column.kind ?? "text";
  const text = reportCell(value, column.money ? "money" : kind);
  if (kind === "person") return <strong className="rep-name">{text}</strong>;
  if (kind === "badge" && value) return <span className={`erp-badge erp-badge--${toneOf(value) || "plain"}`}>{text}</span>;
  if (kind === "absent") return value ? <span className="erp-badge erp-badge--bad">Absent</span> : <>-</>;
  if (kind === "overdue") {
    const days = Number(value) || 0;
    return days ? <span className={days > 30 ? "rep-late rep-late--bad" : days > 15 ? "rep-late" : undefined}>{text}</span> : <>-</>;
  }
  if (kind === "percent" && value !== null) {
    const share = Math.min(100, Math.max(0, Number(value) || 0));
    return <span className="rep-share"><i aria-hidden><b style={{ width: `${share}%` }} data-low={share < (column.key.includes("pass") ? 50 : LOW_ATTENDANCE) || undefined} /></i><span>{text}</span></span>;
  }
  return <>{text}</>;
}

/** The next order when a heading is pressed: numbers and dates start with the highest, words with A. A third press gives the report's own order back. */
export function nextSort(column: ReportColumn, sort: string): string {
  const down = isNumber(column) || column.kind === "date" || column.kind === "month";
  const [first, second] = down ? [`-${column.key}`, column.key] : [column.key, `-${column.key}`];
  return sort === first ? second : sort === second ? "" : first;
}

export function ReportTable({ columns, rows, sort, onSort, total, totalKey, busy, label }: {
  columns: ReportColumn[]; rows: Row[]; sort: string; onSort: (sort: string) => void; total: string | null; totalKey?: string | null; busy: boolean; label: string;
}) {
  return (
    <div className="rep-scroll" aria-busy={busy} tabIndex={0} role="region" aria-label={label}>
      <table className="erp-table">
        <thead>
          <tr>
            {columns.map((column) => {
              const down = sort === `-${column.key}`;
              const on = down || sort === column.key;
              const Arrow = on ? (down ? ArrowDown : ArrowUp) : ChevronsUpDown;
              return (
                <th key={column.key} scope="col" className={isNumber(column) ? "is-number" : undefined} aria-sort={on ? (down ? "descending" : "ascending") : undefined}>
                  {column.sortable
                    ? <button type="button" onClick={() => onSort(nextSort(column, sort))}>{column.label}<Arrow size={12} aria-hidden data-on={on || undefined} /></button>
                    : column.label}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {columns.map((column) => <td key={column.key} className={isNumber(column) ? "is-number" : undefined}><Cell column={column} value={row[column.key]} /></td>)}
            </tr>
          ))}
        </tbody>
        {total !== null && rows.length > 0 && columns.some((column) => column.key === totalKey) && (
          <tfoot>
            <tr>
              {columns.map((column, index) => (
                <td key={column.key} className={isNumber(column) ? "is-number" : undefined}>
                  {column.key === totalKey ? rupees(total) : index === 0 ? "Total of all rows" : ""}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
