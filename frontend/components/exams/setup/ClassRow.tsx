"use client";

import { ChevronDown, ChevronUp, Plus, Trash2 } from "lucide-react";
import { addColumn, columnsOf, dropColumn, marksInWords, renameColumn, setCell, totalOf, withSubject, type ExamPlan, type PlanDraft } from "@/lib/exam-plan";
import s from "./setup.module.css";

/** One class on one line. Opened, it shows its subjects and marks as a table. */
export function ClassRow({ plan, draft, open, onOpen, change, onSection }: {
  plan: ExamPlan; draft: PlanDraft; open: boolean; onOpen: () => void; change: (next: PlanDraft) => void; onSection: (sectionId: number) => void;
}) {
  const one = plan.classes.find((row) => row.id === draft.class_id);
  if (!one) return null;
  const columns = columnsOf(draft);
  const has = new Map(draft.subjects.map((row) => [row.subject_id, row]));
  const shown = plan.subjects.filter((row) => has.has(row.id) || one.studied.includes(row.id));
  const more = plan.subjects.filter((row) => !shown.includes(row));
  const students = one.sections.filter((row) => draft.section_ids.includes(row.id)).reduce((sum, row) => sum + row.students, 0);

  return (
    <div className={s.class}>
      <div className={`${s.classHead} ${draft.sits ? "" : s.off}`}>
        <input type="checkbox" checked={draft.sits} aria-label={`${one.name} sits this exam`} onChange={(e) => change({ ...draft, sits: e.target.checked })} />
        <span className={s.className} onClick={onOpen}>{one.name}</span>
        <div className={s.row} style={{ gap: 5 }}>
          {one.sections.map((section) => (
            <button key={section.id} type="button" className={`${s.chip} ${s.section}`} disabled={!draft.sits} aria-pressed={draft.section_ids.includes(section.id)}
              aria-label={`${one.name} ${section.name}, ${section.students} students`} title={`${section.students} students`} onClick={() => onSection(section.id)}>{section.name}</button>
          ))}
          {!one.sections.length && <span className={s.hint}>No sections yet</span>}
        </div>
        <span className={s.summary}><b>{draft.subjects.length} {draft.subjects.length === 1 ? "subject" : "subjects"}</b> · {marksInWords(draft)} · {students} students</span>
        <button type="button" className={s.open} aria-expanded={open} aria-label={`${open ? "Close" : "Change"} ${one.name}`} onClick={onOpen}>{open ? <>Close <ChevronUp size={14} /></> : <>Change <ChevronDown size={14} /></>}</button>
      </div>

      {open && (
        <div className={s.detail}>
          <div className={s.gridWrap}>
            <table className={s.grid}>
              <thead>
                <tr>
                  <th scope="col">Subject</th>
                  {columns.map((column) => (
                    <th key={column} scope="col">
                      <span className={s.column}>
                        <input className={s.input} defaultValue={column} aria-label={`Name of the part ${column}`} maxLength={60}
                          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                          onBlur={(e) => { const next = renameColumn(draft, column, e.target.value); if (next === draft) e.target.value = column; else change(next); }} />
                        {columns.length > 1 && <button type="button" className={s.bin} aria-label={`Remove ${column}`} onClick={() => change(dropColumn(draft, column))}><Trash2 size={13} /></button>}
                      </span>
                    </th>
                  ))}
                  <th scope="col">Out of</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((subject) => {
                  const row = has.get(subject.id);
                  return (
                    <tr key={subject.id} className={row ? "" : s.off}>
                      <th scope="row"><label><input type="checkbox" checked={!!row} onChange={(e) => change(withSubject(draft, subject.id, e.target.checked))} />{subject.name}</label></th>
                      {columns.map((column) => (
                        <td key={column}>
                          <input className={`${s.input} ${s.mark}`} inputMode="decimal" disabled={!row} aria-label={`${subject.name}, ${column}`}
                            value={row?.parts.find((part) => part.name === column)?.marks ?? ""} onChange={(e) => change(setCell(draft, subject.id, column, e.target.value.replace(/[^0-9.]/g, "")))} />
                        </td>
                      ))}
                      <td className={s.total}>{row ? totalOf(row.parts) || "—" : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className={s.row} style={{ marginTop: 10 }}>
            <button type="button" className="erp-btn" disabled={!draft.subjects.length} onClick={() => change(addColumn(draft))}><Plus size={13} />Add a part</button>
            {more.length > 0 && (
              <select className={s.input} value="" aria-label={`Add a subject to ${one.name}`} onChange={(e) => e.target.value && change(withSubject(draft, Number(e.target.value), true))}>
                <option value="">Add another subject</option>
                {more.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select>
            )}
            <span className={s.hint}>Leave a box empty when the subject has no such part.</span>
          </div>
        </div>
      )}
    </div>
  );
}
