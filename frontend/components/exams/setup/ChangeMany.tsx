"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { inScope, markAll, patternsOf, reachOf, subjectForAll, totalOf, wordsOf, type ExamPlan, type PlanDraft, type PlanPart } from "@/lib/exam-plan";
import s from "./setup.module.css";

/** One click here changes every class, or the few that are picked. */
export function ChangeMany({ plan, drafts, change }: { plan: ExamPlan; drafts: PlanDraft[]; change: (next: PlanDraft[]) => void }) {
  const [scope, setScope] = useState<number[]>([]);
  const [subject, setSubject] = useState<number | null>(null);
  const [own, setOwn] = useState<PlanPart[] | null>(null);
  const [board, setBoard] = useState(plan.board);
  const usual = plan.boards.find((one) => one.key === board);

  const sitting = plan.classes.filter((one) => drafts.some((draft) => draft.sits && draft.class_id === one.id));
  // A class that lost its tick is no longer meant.
  const chosen = scope.filter((id) => sitting.some((one) => one.id === id));
  const here = drafts.filter((one) => inScope(one, chosen));
  const taught = new Set(here.flatMap((one) => [...one.subjects.map((x) => x.subject_id), ...(plan.classes.find((c) => c.id === one.class_id)?.studied ?? [])]));
  const near = plan.subjects.filter((one) => taught.has(one.id));
  const rest = plan.subjects.filter((one) => !taught.has(one.id));
  const examined = near.filter((one) => reachOf(drafts, chosen, one.id).on > 0);
  const meant = examined.some((one) => one.id === subject) ? subject : null;
  const now = here.flatMap((one) => one.subjects.filter((x) => meant === null || x.subject_id === meant).map((x) => wordsOf(x.parts)));

  const pick = (parts: PlanPart[]) => { change(markAll(drafts, chosen, meant, parts)); setOwn(null); };
  const ownReady = own !== null && totalOf(own) > 0 && own.every((part) => part.name.trim() || !part.marks)
    && new Set(own.map((part) => part.name.trim().toLowerCase())).size === own.length;

  return (
    <section className={s.panel} aria-label="Change many classes at once">
      <div className={s.panelHead}>
        <h2>Change many classes at once</h2>
        <p className={s.hint}>Each click changes {chosen.length ? `the ${chosen.length} picked` : `all ${sitting.length}`} {(chosen.length || sitting.length) === 1 ? "class" : "classes"} and every section in them.</p>
      </div>

      <div className={s.line}>
        <span>Classes</span>
        <div className={s.row}>
          <button type="button" className={s.chip} aria-pressed={!chosen.length} onClick={() => setScope([])}>All classes</button>
          {sitting.map((one) => (
            <button key={one.id} type="button" className={s.chip} aria-pressed={chosen.includes(one.id)}
              onClick={() => setScope(chosen.includes(one.id) ? chosen.filter((id) => id !== one.id) : [...chosen, one.id])}>{one.name}</button>
          ))}
        </div>
      </div>

      <div className={s.line}>
        <span>Subjects</span>
        <div className={s.row}>
          {near.map((one) => {
            const { on, of } = reachOf(drafts, chosen, one.id);
            const state = on === 0 ? false : on === of ? true : "mixed";
            return (
              <button key={one.id} type="button" className={s.chip} aria-pressed={state} title={state === true ? "Click to take it out" : "Click to add it to all"}
                onClick={() => change(subjectForAll(drafts, chosen, one.id, state !== true))}>
                {one.name}{state === "mixed" && <small>{on} of {of}</small>}
              </button>
            );
          })}
          {rest.length > 0 && (
            <select className={s.input} value="" aria-label="Add another subject" onChange={(e) => e.target.value && change(subjectForAll(drafts, chosen, Number(e.target.value), true))}>
              <option value="">Add another subject</option>
              {rest.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
            </select>
          )}
        </div>
      </div>

      <div className={s.line}>
        <span>Marks</span>
        <div>
          <div className={s.row}>
            <select className={s.input} value={meant ?? ""} aria-label="Subject to mark" onChange={(e) => setSubject(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Every subject</option>
              {examined.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
            </select>
            <select className={s.input} value={board} aria-label="Marks the way this board does" title="Pick classes above to mark only them this board's way" onChange={(e) => setBoard(e.target.value)}>
              {plan.boards.map((one) => <option key={one.key} value={one.key}>{one.name}</option>)}
            </select>
            {patternsOf(drafts, usual?.patterns ?? []).map((parts) => {
              const words = wordsOf(parts);
              const on = now.filter((one) => one === words).length;
              return <button key={words} type="button" className={s.chip} aria-pressed={on === 0 ? false : on === now.length ? true : "mixed"} onClick={() => pick(parts)}>{words}</button>;
            })}
            <button type="button" className={s.chip} aria-expanded={own !== null} onClick={() => setOwn(own ? null : [{ name: "Written", marks: "" }, { name: "Practical", marks: "" }])}><Plus size={13} />Other marks</button>
          </div>
          {own && (
            <div className={s.own}>
              {own.map((part, index) => (
                <span key={index} className={s.pair}>
                  <input className={s.input} value={part.name} aria-label={`Name of part ${index + 1}`} maxLength={60} onChange={(e) => setOwn(own.map((one, i) => (i === index ? { ...one, name: e.target.value } : one)))} />
                  <input className={`${s.input} ${s.mark}`} value={part.marks} inputMode="decimal" placeholder="Marks" aria-label={`Marks of part ${index + 1}`}
                    onChange={(e) => setOwn(own.map((one, i) => (i === index ? { ...one, marks: e.target.value.replace(/[^0-9.]/g, "") } : one)))} />
                  {own.length > 1 && <button type="button" className={s.bin} aria-label={`Remove part ${index + 1}`} onClick={() => setOwn(own.filter((_, i) => i !== index))}><X size={14} /></button>}
                </span>
              ))}
              <button type="button" className="erp-btn" onClick={() => setOwn([...own, { name: "", marks: "" }])}><Plus size={13} />Part</button>
              <strong style={{ fontSize: 13 }}>Out of {totalOf(own)}</strong>
              <button type="button" className="erp-btn erp-btn--primary" disabled={!ownReady} onClick={() => pick(own.filter((part) => part.marks).map((part) => ({ ...part, name: part.name.trim() })))}>Use these marks</button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
