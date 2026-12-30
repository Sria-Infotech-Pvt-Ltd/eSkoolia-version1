"use client";

/** Every visit, with search, dates and how it ended. */
import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { ErpStat } from "@/components/common/ErpPage";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { StatusBadge } from "./parts";
import { clock, day, howLong, problem, SICK_BAY, type Visit } from "./sickBay";

interface Answer {
  count: number; page: number; page_size: number; results: Visit[];
  summary: { students: number; sent_home: number; recovered: number; common: { reason: string; count: number }[] };
}

export function SickBayHistory({ onOpen, changes }: { onOpen: (id: number) => void; changes: number }) {
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [outcome, setOutcome] = useState("");
  const [page, setPage] = useState(1);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let current = true;
    setBusy(true);
    const wait = setTimeout(() => {
      apiRequestWithRefresh<Answer>(`${SICK_BAY}history/?${new URLSearchParams({ q: q.trim(), from, to, outcome, page: String(page) })}`, { cache: "no-store" })
        .then((found) => { if (current) { setAnswer(found); setError(""); } })
        .catch((failure) => { if (current) setError(problem(failure)); })
        .finally(() => { if (current) setBusy(false); });
    }, 250);
    return () => { current = false; clearTimeout(wait); };
  }, [q, from, to, outcome, page, changes]);

  const choose = (set: (value: string) => void) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { set(event.target.value); setPage(1); };
  const chosen = !!(q || from || to || outcome);
  const pages = answer ? Math.max(1, Math.ceil(answer.count / answer.page_size)) : 1;

  return (
    <>
      <div className="erp-stats">
        <ErpStat label="Visits" value={answer?.count ?? "…"} hint={answer ? `${answer.summary.students} ${answer.summary.students === 1 ? "student" : "students"}` : ""} />
        <ErpStat label="Sent home" value={answer?.summary.sent_home ?? "…"} hint="Collected by the family" />
        <ErpStat label="Back in class" value={answer?.summary.recovered ?? "…"} hint="Felt better" />
        <ErpStat label="Most common" value={answer?.summary.common[0]?.reason ?? "—"} hint={answer?.summary.common.map((one) => `${one.reason} ${one.count}`).join(", ")} />
      </div>
      <div className="erp-panel erp-panel--pad rep-filters">
        <div className="rep-filters__row">
          <label className="erp-field erp-field--search"><span>Search</span><span className="erp-field__box"><Search size={14} aria-hidden="true" /><input type="search" value={q} onChange={choose(setQ)} placeholder="Student or reason" /></span></label>
          <label className="erp-field"><span>From</span><input type="date" value={from} max={to || undefined} onChange={choose(setFrom)} /></label>
          <label className="erp-field"><span>To</span><input type="date" value={to} min={from || undefined} onChange={choose(setTo)} /></label>
          <label className="erp-field"><span>How it ended</span>
            <select value={outcome} onChange={choose(setOutcome)}><option value="">All</option><option value="sent_home">Sent home</option><option value="recovered">Back in class</option><option value="open">Still in care</option></select></label>
          {chosen && <div className="rep-filters__end"><button type="button" className="erp-btn" onClick={() => { setQ(""); setFrom(""); setTo(""); setOutcome(""); setPage(1); }}>Clear</button></div>}
        </div>
      </div>
      {error && <p role="alert" className="sb-said sb-said--bad">{error}</p>}
      <div className="erp-panel">
        <div className="rep-scroll" aria-busy={busy}>
          {answer && !answer.results.length ? <div className="rep-empty"><strong>{chosen ? "No visits match" : "No visits yet"}</strong>{chosen ? "Change or clear the filters." : "Visits show up here as soon as a student is added."}</div> : (
            <table className="erp-table">
              <thead><tr><th>Date</th><th>Student</th><th>Reason</th><th>Care given</th><th>Stayed</th><th>Parent told</th><th>Status</th></tr></thead>
              <tbody>
                {answer?.results.map((visit) => (
                  <tr key={visit.id}>
                    <td>{day(visit.arrived_at)}<br /><span className="sb-soft">{clock(visit.arrived_at)}</span></td>
                    <td><button type="button" className="sb-link" onClick={() => onOpen(visit.id)}>{visit.student_name}</button><br /><span className="sb-soft">{visit.class_name}{visit.visits_lately > 2 && ` · ${visit.visits_lately} visits in 30 days`}</span></td>
                    <td>{visit.complaint}</td>
                    <td>{visit.care_given || <span className="sb-soft">—</span>}</td>
                    <td>{howLong(visit.arrived_at, visit.closed_at)}</td>
                    <td>{visit.parent_told_at ? `${clock(visit.parent_told_at)}, ${visit.parent_told_by === "message" ? "message" : "call"}` : <span className="sb-soft">No</span>}</td>
                    <td><StatusBadge status={visit.status} label={visit.status_label} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {pages > 1 && (
          <div className="sb-pager">
            <span>Page {page} of {pages}</span>
            <button type="button" className="erp-btn erp-btn--small" disabled={page <= 1 || busy} onClick={() => setPage(page - 1)}>Previous</button>
            <button type="button" className="erp-btn erp-btn--small" disabled={page >= pages || busy} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        )}
      </div>
    </>
  );
}
