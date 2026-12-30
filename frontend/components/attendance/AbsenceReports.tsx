"use client";

/** Absences parents have reported, today's and coming ones. The class teacher and the office see the same card. */
import { Fragment, useEffect, useState } from "react";
import { CalendarOff } from "lucide-react";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { initials } from "@/lib/transport/format";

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

const FIRST = 5;
const day = (iso: string) => iso.split("-").reverse().join("/");
const dayCount = (r: Report) => Math.round((Date.parse(r.to_date) - Date.parse(r.from_date)) / 86_400_000) + 1;

export function AbsenceReports({ url }: { url: "/api/v1/teacher/absences/" | "/api/v1/attendance/absence-reports/" }) {
  const [rows, setRows] = useState<Report[]>([]);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    apiRequestWithRefresh<{ results: Report[] }>(url, { cache: "no-store", silent401: true }).then((r) => setRows(r.results)).catch(() => setRows([]));
  }, [url]);

  if (!rows.length) return null;
  const today = rows.filter((r) => r.is_today).length;
  return (
    <section aria-label="Absences reported by parents" className="erp-panel absences">
      <header className="absences__head">
        <span className="absences__icon" aria-hidden="true"><CalendarOff size={18} /></span>
        <div className="absences__title">
          <h2>Absences reported by parents</h2>
          <p>These students are marked absent on their own. You can change it in the register if one comes after all.</p>
        </div>
        <div className="absences__counts">
          {today > 0 && <span className="absences__pill absences__pill--today">{today} today</span>}
          {rows.length > today && <span className="absences__pill">{rows.length - today} upcoming</span>}
        </div>
      </header>
      <table className="absences__table">
        <thead>
          <tr><th scope="col">Student</th><th scope="col">Class</th><th scope="col">Reason</th><th scope="col">Reported by</th><th scope="col">Dates</th><th scope="col">Status</th></tr>
        </thead>
        <tbody>
          {(showAll ? rows : rows.slice(0, FIRST)).map((r) => (
            <Fragment key={r.id}>
              <tr>
                <td>
                  <span className="absences__student">
                    <span className="absences__avatar" aria-hidden="true">{initials(r.student_name)}</span>
                    <strong>{r.student_name}</strong>
                  </span>
                </td>
                <td data-label="Class">{r.class_name}</td>
                <td data-label="Reason"><span>{r.reason}{r.note && <small>{r.note}</small>}</span></td>
                <td data-label="Reported by">{r.reported_by || "–"}</td>
                <td data-label="Dates">
                  <span className="absences__dates">
                    {day(r.from_date)}{r.to_date !== r.from_date && ` – ${day(r.to_date)}`}
                    <small>{dayCount(r)} {dayCount(r) === 1 ? "day" : "days"}</small>
                  </span>
                </td>
                <td data-label="Status"><span className={`absences__pill${r.is_today ? " absences__pill--today" : ""}`}>{r.is_today ? "Today" : "Upcoming"}</span></td>
              </tr>
              {r.marked_present && (
                <tr className="absences__alert">
                  <td colSpan={6} role="alert">{r.student_name} is marked present in the register today. Please check with the class, and correct it if the child is not here.</td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
      {rows.length > FIRST && (
        <button type="button" className="absences__more" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Show less" : `Show all ${rows.length}`}
        </button>
      )}
    </section>
  );
}
