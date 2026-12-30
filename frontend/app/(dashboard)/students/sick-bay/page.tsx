"use client";

import { useState } from "react";
import { History, Plus, Thermometer } from "lucide-react";
import { ErpPage, ErpStat } from "@/components/common/ErpPage";
import { ErpSwitch } from "@/components/common/ErpSwitch";
import { AddVisit } from "@/components/sick-bay/AddVisit";
import { SaidLine, StatusMenu } from "@/components/sick-bay/parts";
import { SickBayHistory } from "@/components/sick-bay/SickBayHistory";
import { clock, howLong, useSickBay } from "@/components/sick-bay/sickBay";
import { VisitCard } from "@/components/sick-bay/VisitCard";
import { VisitPanel } from "@/components/sick-bay/VisitPanel";
import { usePermissions } from "@/hooks/usePermissions";

const VIEWS = [{ id: "now", label: "Today", icon: Thermometer }, { id: "history", label: "History", icon: History }] as const;

export default function SickBayPage() {
  const { can } = usePermissions();
  const { visits, finished, state, busy, said, setSaid, load, move, remove } = useSickBay();
  const [view, setView] = useState<"now" | "history">("now");
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [changes, setChanges] = useState(0); // the history reads its page again
  const edit = can("student_info.sick_bay.edit"), bin = can("student_info.sick_bay.delete");
  const waiting = visits.filter((visit) => !visit.parent_told_at).length;
  const coming = visits.filter((visit) => visit.status === "en_route").length;
  const home = finished.filter((visit) => visit.status === "sent_home").length;

  return (
    <ErpPage title="Sick" accent="bay" sub="Who is in care, what was done, and whether the parent knows."
      actions={can("student_info.sick_bay.add") && <button type="button" className="erp-btn erp-btn--primary" onClick={() => { setView("now"); setAdding(true); }}><Plus size={14} /> Add a student</button>}>
      <div className="sb-tabs"><ErpSwitch label="Sick bay" options={VIEWS} value={view} onChange={setView} /></div>
      <SaidLine said={said} onClose={() => setSaid(null)} />
      {view === "history" ? <SickBayHistory onOpen={setOpen} changes={changes} /> : (
        <>
          <div className="erp-stats">
            <ErpStat label="In care now" value={visits.length} hint={visits.length ? `The longest: ${howLong(visits[0].arrived_at)}` : "Nobody at the moment"} />
            <ErpStat label="Parent not told" value={waiting} hint={waiting ? "Send a message or call" : "Every parent knows"} attention={waiting > 0} />
            <ErpStat label="Parent on the way" value={coming} hint="Coming to collect" />
            <ErpStat label="Finished today" value={finished.length} hint={`${home} sent home, ${finished.length - home} back in class`} />
          </div>
          {adding && (
            <div className="erp-panel erp-panel--pad sb-page-add">
              <AddVisit onCancel={() => setAdding(false)} onDone={(visit) => { setAdding(false); setSaid({ text: `${visit.student_name} is in the sick bay.` }); void load(); }} />
            </div>
          )}
          {state === "loading" && <p className="sb-quiet">Loading…</p>}
          {state === "failed" && <div role="alert" className="erp-empty"><strong>Could not load the sick bay</strong><button type="button" className="erp-btn" onClick={() => void load()}>Try again</button></div>}
          {state === "ready" && !visits.length && <div className="erp-empty"><strong>No students in care now</strong>Students added here or on the home page show up at once for everyone.</div>}
          <div className="sb-board">
            {visits.map((visit) => (
              <VisitCard key={visit.id} visit={visit} busy={busy === visit.id} onOpen={() => setOpen(visit.id)}
                onMove={edit ? (step) => void move(visit, step) : undefined} onRemove={bin ? () => void remove(visit) : undefined} />
            ))}
          </div>
          {finished.length > 0 && (
            <section className="rep-section sb-done">
              <h2>Finished today</h2>
              <div className="erp-panel rep-scroll sb-table">
                <table className="erp-table">
                  <thead><tr><th>Student</th><th>Reason</th><th>Care given</th><th>Time</th><th>Status</th></tr></thead>
                  <tbody>
                    {finished.map((visit) => (
                      <tr key={visit.id}>
                        <td><button type="button" className="sb-link" onClick={() => setOpen(visit.id)}>{visit.student_name}</button> <span className="sb-soft">{visit.class_name}</span></td>
                        <td>{visit.complaint}</td>
                        <td>{visit.care_given || <span className="sb-soft">—</span>}</td>
                        <td>{clock(visit.arrived_at)} to {visit.closed_at && clock(visit.closed_at)}</td>
                        <td><StatusMenu visit={visit} disabled={busy === visit.id} onPick={edit ? (step) => void move(visit, step) : undefined} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
      {open !== null && <VisitPanel id={open} canEdit={edit} onClose={() => setOpen(null)} onChanged={() => { void load(); setChanges((n) => n + 1); }} />}
    </ErpPage>
  );
}
