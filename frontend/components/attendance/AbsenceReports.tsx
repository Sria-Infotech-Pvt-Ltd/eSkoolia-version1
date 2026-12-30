"use client";

/** Absences parents have reported, today's and coming ones. The class teacher and the office see the same card. */
import { useEffect, useState } from "react";
import { CalendarOff } from "lucide-react";
import { apiRequestWithRefresh } from "@/lib/api-auth";

interface Report {
  id: number;
  student_name: string;
  class_name: string;
  from_date: string;
  to_date: string;
  reason: string;
  note: string;
  reported_by: string;
  is_today: boolean;
  /** The register says the child is here today, against the parent's report. */
  marked_present: boolean;
}

const day = (iso: string) => iso.split("-").reverse().join("/");

export function AbsenceReports({ url }: { url: "/api/v1/teacher/absences/" | "/api/v1/attendance/absence-reports/" }) {
  const [rows, setRows] = useState<Report[]>([]);

  useEffect(() => {
    apiRequestWithRefresh<{ results: Report[] }>(url, { cache: "no-store", silent401: true }).then((r) => setRows(r.results)).catch(() => setRows([]));
  }, [url]);

  if (!rows.length) return null;
  return (
    <section aria-label="Absences reported by parents" style={{ background: "var(--bg-1)", border: "1px solid var(--bd)", borderRadius: 14, padding: "14px 18px", marginBottom: 16 }}>
      <h2 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: "var(--ink-1)", display: "flex", alignItems: "center", gap: 8 }}>
        <CalendarOff size={15} /> Absences reported by parents ({rows.length})
      </h2>
      <p style={{ margin: "3px 0 6px", fontSize: 12, color: "var(--ink-3)" }}>These students are marked absent on their own. You can change it in the register if one comes after all.</p>
      <div style={{ maxHeight: 220, overflowY: "auto" }}>
        {rows.map((r) => (
          <div key={r.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", padding: "8px 0", borderTop: "1px solid var(--bd)", fontSize: 13, color: "var(--ink-1)" }}>
            <span>
              <strong>{r.student_name}</strong> · {r.class_name}
              <span style={{ display: "block", fontSize: 12, color: "var(--ink-3)", overflowWrap: "anywhere" }}>
                {r.reason}{r.note ? `: ${r.note}` : ""}{r.reported_by ? ` · from ${r.reported_by}` : ""}
              </span>
              {r.marked_present && (
                <span role="alert" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "var(--danger)" }}>
                  Marked present in the register today. Please check with the class, and correct it if the child is not here.
                </span>
              )}
            </span>
            <span style={{ fontSize: 12.5, color: r.is_today ? "var(--danger)" : "var(--ink-2)", fontWeight: r.is_today ? 700 : 400 }}>
              {r.is_today ? "Today" : day(r.from_date)}{r.to_date !== r.from_date ? ` to ${day(r.to_date)}` : ""}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
