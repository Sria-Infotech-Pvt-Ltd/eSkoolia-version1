"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, Plus, Wand2, X } from "lucide-react";
import { draftExamTimetable, ExamsApiError, saveExamTimetable, useDraftStart } from "@/hooks/useExamsApi";
import { formatDay } from "@/lib/exam-days";
import type { ExamDraft, ExamDraftWishes } from "@/types/exams";
import s from "./setup/setup.module.css";
import d from "./draft.module.css";

function nextMonday() {
  const day = new Date();
  day.setDate(day.getDate() + 14 - ((day.getDay() + 6) % 7)); // the Monday after next: a week to prepare at least
  return day.toLocaleDateString("en-CA");
}
const tomorrow = () => { const day = new Date(); day.setDate(day.getDate() + 1); return day.toLocaleDateString("en-CA"); };

/**
 * The whole timetable in one go. The office picks the first day and the hours; everything else is worked out and shown
 * at once, and drawn again with every change. Nothing is stored before "Use this timetable".
 */
export function DraftTimetable({ examId, onSaved, onClose }: { examId: number; onSaved: (text: string) => void; onClose: () => void }) {
  const { data: start } = useDraftStart(examId);
  const [first, setFirst] = useState(nextMonday);
  const [rest, setRest] = useState(0);
  const [again, setAgain] = useState(false);
  const [use, setUse] = useState<string[]>([]);
  const [order, setOrder] = useState<number[]>([]);
  const [groups, setGroups] = useState<ExamDraftWishes["groups"]>([]);
  const [draft, setDraft] = useState<ExamDraft | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState<"" | "draft" | "save">("");
  const asked = useRef(0);

  useEffect(() => {
    if (start?.exam !== examId) return;
    setOrder(start.subjects.map((one) => one.id));
    setGroups([{ class_ids: start.classes.map((one) => one.id), start: start.start, end: start.end }]);
  }, [start, examId]);

  const wishes = useMemo<ExamDraftWishes>(() => ({ exam: examId, first, rest, again, use, order, groups: groups.filter((one) => one.class_ids.length) }), [examId, first, rest, again, use, order, groups]);
  useEffect(() => {
    if (!wishes.groups.length || !first) return;
    const turn = ++asked.current;
    setBusy("draft");
    const wait = window.setTimeout(async () => {
      try {
        const next = await draftExamTimetable(wishes);
        if (turn === asked.current) { setDraft(next); setProblem(""); }
      } catch (e) {
        if (turn === asked.current) { setDraft(null); setProblem(e instanceof ExamsApiError ? e.message : "The timetable could not be drafted. Please try again."); }
      } finally {
        if (turn === asked.current) setBusy("");
      }
    }, 350);
    return () => window.clearTimeout(wait);
  }, [wishes, first]);

  const days = useMemo(() => {
    const written = new Set(draft?.papers.map((one) => one.date));
    const all = [...[...written].map((date) => ({ date, why: "", can_use: false })), ...(draft?.skipped ?? []).filter((one) => !written.has(one.date))].sort((a, b) => a.date.localeCompare(b.date));
    // Free days in a row for the same reason (a vacation) share one column
    const columns: { dates: string[]; why: string; can_use: boolean }[] = [];
    for (const { date, why, can_use } of all) {
      const before = columns[columns.length - 1];
      if (why && before?.why === why) before.dates.push(date);
      else columns.push({ dates: [date], why, can_use });
    }
    return columns;
  }, [draft]);
  const rows = useMemo(() => {
    const found = new Map<number, { name: string; days: Map<string, { subject: string; notes: string[]; gap: boolean }> }>();
    for (const one of draft?.papers ?? []) {
      const row = found.get(one.class_id) ?? { name: one.class_name, days: new Map() };
      const cell = row.days.get(one.date) ?? { subject: one.subject, notes: [`${one.start} to ${one.end}`], gap: false };
      cell.notes.push(`${one.section_name}: ${one.room ? `Room ${one.room}` : "no room"}, ${one.teacher || "no invigilator"}`);
      cell.gap ||= !one.room || !one.teacher;
      row.days.set(one.date, cell);
      found.set(one.class_id, row);
    }
    return [...found.values()];
  }, [draft]);

  const setGroup = (index: number, patch: Partial<ExamDraftWishes["groups"][number]>) => setGroups(groups.map((one, i) => (i === index ? { ...one, ...patch } : one)));
  const moveClass = (classId: number, to: number) => setGroups(groups.map((one, i) => ({ ...one, class_ids: i === to ? [...one.class_ids.filter((id) => id !== classId), classId] : one.class_ids.filter((id) => id !== classId) })));

  const store = async () => {
    if (!draft) return;
    setBusy("save");
    try {
      const { saved } = await saveExamTimetable(wishes, draft.token);
      onSaved(`${saved} exams are planned, with their rooms and invigilators.`);
    } catch (e) {
      setProblem(e instanceof ExamsApiError ? e.message : "The timetable was not saved. Please try again.");
      setBusy("");
      setUse([...use]); // draws the draft again from what is true now
    }
  };

  if (!start) return <section className={s.panel}><p className={s.hint}>Opening…</p></section>;
  return (
    <section className={s.panel} aria-label="Plan the whole timetable" style={{ marginBottom: 16 }}>
      <div className={s.panelHead}>
        <h2><Wand2 size={15} style={{ display: "inline", verticalAlign: -2, marginRight: 6 }} />Plan the whole timetable</h2>
        <button type="button" className={s.bin} aria-label="Close" onClick={onClose}><X size={16} /></button>
      </div>
      {!start.classes.length ? <p className={s.hint}>Set up the exam first, so its classes and subjects are known.</p> : (
        <>
          <div className={s.line}>
            <span>First day</span>
            <div className={s.row}>
              <input type="date" className={s.input} value={first} min={tomorrow()} aria-label="First exam day" onChange={(e) => { setFirst(e.target.value); setUse([]); }} />
              <span className={s.hint}>Between two exams</span>
              {[[0, "No free day"], [1, "1 free day"], [2, "2 free days"]].map(([n, words]) => <button key={n} type="button" className={s.chip} aria-pressed={rest === n} onClick={() => setRest(Number(n))}>{words}</button>)}
            </div>
          </div>
          <div className={s.line}>
            <span>Hours</span>
            <div className={s.stack} style={{ gap: 8 }}>
              {groups.map((group, index) => (
                <div key={index} className={s.row}>
                  <input type="time" className={s.input} value={group.start} aria-label="Starts at" onChange={(e) => setGroup(index, { start: e.target.value })} />
                  <span className={s.hint}>to</span>
                  <input type="time" className={s.input} value={group.end} aria-label="Ends at" onChange={(e) => setGroup(index, { end: e.target.value })} />
                  {groups.length === 1 ? <span className={s.hint}>for all {start.classes.length} classes</span> : start.classes.map((one) => (
                    <button key={one.id} type="button" className={`${s.chip} ${s.section}`} aria-pressed={group.class_ids.includes(one.id)} onClick={() => moveClass(one.id, index)}>{one.name}</button>
                  ))}
                  {index > 0 && <button type="button" className={s.bin} aria-label="Remove these hours" onClick={() => setGroups(groups.filter((_, i) => i !== index).map((one, i) => (i === 0 ? { ...one, class_ids: [...one.class_ids, ...group.class_ids] } : one)))}><X size={14} /></button>}
                </div>
              ))}
              {groups.length < 4 && <div><button type="button" className="erp-btn erp-btn--small" onClick={() => setGroups([...groups, { class_ids: [], start: groups[0]?.start ?? "09:00", end: groups[0]?.end ?? "12:00" }])}><Plus size={12} />Other hours for some classes</button></div>}
            </div>
          </div>
          <div className={s.line}>
            <span>Order</span>
            <div className={s.row}>
              {order.map((id, index) => (
                <button key={id} type="button" className={s.chip} disabled={index === 0} title="Click to move it one place earlier" aria-label={`Move ${start.subjects.find((one) => one.id === id)?.name} one place earlier`}
                  onClick={() => setOrder([...order.slice(0, index - 1), id, order[index - 1], ...order.slice(index + 1)])}>{index > 0 && <ChevronLeft size={12} />}{start.subjects.find((one) => one.id === id)?.name}</button>
              ))}
            </div>
          </div>
          {start.planned > 0 && (
            <div className={s.line}>
              <span>Now planned</span>
              <div className={s.row}>
                <button type="button" className={s.chip} aria-pressed={!again} onClick={() => setAgain(false)}>Keep it, plan what is missing</button>
                <button type="button" className={s.chip} aria-pressed={again} onClick={() => setAgain(true)}>Plan everything again</button>
              </div>
            </div>
          )}

          {problem && <p className={s.bad} role="alert" style={{ marginTop: 10 }}>{problem}</p>}
          {draft && !draft.papers.length && !problem && <p className={s.good} style={{ marginTop: 10 }}>Every subject already has its day.</p>}
          {draft && draft.papers.length > 0 && (
            <div aria-busy={busy === "draft"} className={busy === "draft" ? d.fading : undefined}>
              <div className={d.wrap}>
                <table className={d.table}>
                  <thead><tr><th scope="col">Class</th>{days.map((day) => <th key={day.dates[0]} scope="col" className={day.why ? d.free : undefined}>{formatDay(day.dates[0])}{day.dates.length > 1 && ` to ${formatDay(day.dates[day.dates.length - 1])}`}</th>)}</tr></thead>
                  <tbody>
                    {rows.map((row, index) => (
                      <tr key={row.name}>
                        <th scope="row">{row.name}</th>
                        {days.map((day) => {
                          if (day.why) return index === 0 ? (
                            <td key={day.dates[0]} rowSpan={rows.length} className={d.free}><span>{day.why}</span>{day.can_use && <button type="button" onClick={() => setUse([...use, ...day.dates])}>Use it</button>}</td>
                          ) : null;
                          const cell = row.days.get(day.dates[0]);
                          return <td key={day.dates[0]} title={cell?.notes.join("\n")} className={cell?.gap ? d.gap : undefined}>{cell?.subject}</td>;
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {draft.problems.length > 0 && <ul className={d.problems}>{draft.problems.map((one) => <li key={one}>{one}</li>)}</ul>}
              <div className={s.row} style={{ justifyContent: "space-between", marginTop: 12 }}>
                <p className={s.hint}>{draft.papers.length} exams on {days.filter((one) => !one.why).length} days. Rest the pointer on a subject to see its rooms and invigilators. You can still change every exam afterwards.</p>
                <button type="button" className="erp-btn erp-btn--primary" disabled={busy !== ""} onClick={() => void store()}>{busy === "save" ? "Saving…" : "Use this timetable"}</button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
