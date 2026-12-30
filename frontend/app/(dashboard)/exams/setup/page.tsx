"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Plus, Undo2 } from "lucide-react";
import { ErpPage } from "@/components/common/ErpPage";
import { ExamContextBar } from "@/components/exams/ExamContextBar";
import { ChangeMany } from "@/components/exams/setup/ChangeMany";
import { ClassRow } from "@/components/exams/setup/ClassRow";
import { NewExam } from "@/components/exams/setup/NewExam";
import s from "@/components/exams/setup/setup.module.css";
import { useExamFocus } from "@/contexts/ExamFocusContext";
import {
  deleteExamSetup, ExamsApiError, fetchConfiguredExams, fetchExamPlan, openExamForMarksEntry, saveExamPlan, useExamTypes, type ConfiguredExamRow,
} from "@/hooks/useExamsApi";
import { usePermissions } from "@/hooks/usePermissions";
import { draftsOf, firstGap, toggleSection, toSend, type ExamPlan, type PlanDraft } from "@/lib/exam-plan";

const said = (e: unknown, otherwise: string) => (e instanceof ExamsApiError || e instanceof Error ? e.message : otherwise);

/**
 * The whole setup of an exam on one page. It opens filled in (what is saved, else a copy of the last exam),
 * so an ordinary exam is: name it, look, save. Changes go to all classes at once, or to one class below.
 */
export default function ExamSetupPage() {
  const { examTypeId, setExamTypeId, hydrated } = useExamFocus();
  const { can } = usePermissions();
  const { data: types, refetch: refetchTypes } = useExamTypes();
  const exams = useMemo(() => [...(types?.results ?? [])].sort((a, b) => b.id - a.id), [types]);
  const [adding, setAdding] = useState(false);

  const [plan, setPlan] = useState<ExamPlan | null>(null);
  const [history, setHistory] = useState<PlanDraft[][]>([]);
  const drafts = useMemo(() => history.at(-1) ?? [], [history]);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [good, setGood] = useState<{ text: string; next?: boolean } | null>(null);
  const [bad, setBad] = useState("");
  const top = useRef<HTMLDivElement>(null);
  const asked = useRef(0);

  const dirty = history.length > 1;
  const isNew = plan !== null && !plan.saved.length;

  const show = useCallback((next: ExamPlan) => { setPlan(next); setHistory([draftsOf(next)]); }, []);
  const load = useCallback(async (examId: number, like?: number) => {
    const turn = ++asked.current;
    setBad("");
    try {
      const next = await fetchExamPlan(examId, like);
      if (turn === asked.current) show(next);
    } catch (e) {
      if (turn === asked.current) setBad(said(e, "The exam could not be opened. Please try again."));
    }
  }, [show]);

  // Opened with ?new=1 from the Command Center, or a school's very first exam.
  useEffect(() => {
    if (types && (!types.results.length || new URLSearchParams(window.location.search).get("new"))) setAdding(true);
  }, [types]);
  useEffect(() => {
    if (hydrated && types && !exams.length && examTypeId) setExamTypeId(null); // with exams, the bar opens the right one
  }, [hydrated, types, exams, examTypeId, setExamTypeId]);
  useEffect(() => {
    setPlan(null); setHistory([]); setOpen(null);
    if (examTypeId && exams.some((one) => one.id === examTypeId)) void load(examTypeId);
  }, [examTypeId, exams, load]);
  useEffect(() => {
    if (!dirty) return;
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", stay);
    return () => window.removeEventListener("beforeunload", stay);
  }, [dirty]);
  useEffect(() => { if (bad || good) top.current?.scrollIntoView({ behavior: "smooth", block: "center" }); }, [bad, good]);

  const change = (next: PlanDraft[]) => { setGood(null); setBad(""); setHistory((old) => [...old.slice(-30), next]); };
  const changeOne = (next: PlanDraft) => change(drafts.map((one) => (one.key === next.key ? next : one)));
  const mayLeave = () => !dirty || window.confirm("Your changes are not saved. Leave them?");

  const [configured, setConfigured] = useState<ConfiguredExamRow[]>([]);
  const loadConfigured = useCallback(() => { fetchConfiguredExams().then((answer) => setConfigured(answer.items)).catch((e) => setBad(said(e, "The list of exams could not be loaded."))); }, []);
  useEffect(loadConfigured, [loadConfigured]);

  const save = async () => {
    if (!plan) return;
    const gap = firstGap(drafts, plan);
    if (gap) { setBad(gap.text); setGood(null); if (gap.key) setOpen(gap.key); return; }
    setBusy(true); setBad(""); setGood(null);
    try {
      show(await saveExamPlan(plan.exam.id, plan.token, toSend(drafts)));
      setOpen(null);
      setGood({ text: `${plan.exam.title} is set up.`, next: true });
      loadConfigured();
    } catch (e) {
      setBad(said(e, "The setup was not saved. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  const openMarks = async (row: ConfiguredExamRow) => {
    if (!window.confirm(`Open ${row.exam_name} for marks? Its teachers are told right away.`)) return;
    setBad(""); setGood(null);
    try {
      await openExamForMarksEntry(row.id);
      setGood({ text: `${row.exam_name} is open for marks. The teachers have been told.` });
      loadConfigured();
    } catch (e) { setBad(said(e, "The exam could not be opened for marks.")); }
  };
  const remove = async (row: ConfiguredExamRow) => {
    if (!window.confirm(`Delete the setup of ${row.exam_name} for all its classes? This cannot be undone.`)) return;
    setBad(""); setGood(null);
    try {
      await deleteExamSetup(row.id);
      setGood({ text: `The setup of ${row.exam_name} is deleted.` });
      loadConfigured();
      if (row.id === examTypeId) void load(row.id);
    } catch (e) { setBad(said(e, "The setup could not be deleted.")); }
  };

  const sitting = drafts.filter((one) => one.sits);
  const sections = sitting.reduce((sum, one) => sum + one.section_ids.length, 0);
  const mayAdd = can("examination.exam_type.add");

  return (
    <ErpPage title="Exam" accent="Setup" sub="Who writes the exam, in which subjects, and out of how many marks. It comes filled in, so change only what is different."
      actions={mayAdd && !adding ? <button type="button" className="erp-btn erp-btn--primary" onClick={() => setAdding(true)}><Plus size={14} />New exam</button> : undefined}>
      {exams.length > 0 && <ExamContextBar options={exams} mayLeave={mayLeave} current="setup" fresh={plan?.token} />}
      <div className={s.stack} ref={top}>
        {adding && mayAdd && (
          <NewExam taken={exams.map((one) => one.title)} onClose={exams.length ? () => setAdding(false) : undefined}
            onMade={(id) => { if (!mayLeave()) return; setAdding(false); setGood(null); setHistory([]); void refetchTypes().then(() => setExamTypeId(id)); }} />
        )}
        {bad && <p className={s.bad} role="alert">{bad}</p>}
        {good && <p className={s.good} role="status">{good.text}{good.next && <Link href="/exams/schedule" className="erp-btn">Make the timetable <ArrowRight size={13} /></Link>}</p>}

        {examTypeId && !plan && !bad && <p className={s.hint} style={{ padding: 20 }}>Opening the exam…</p>}
        {plan && !plan.classes.length && <div className="erp-empty"><strong>No classes yet</strong>Add your classes and sections first. <Link href="/academics/core-setup">Open Foundation</Link></div>}

        {plan && plan.classes.length > 0 && (
          <>
            {isNew && (
              <section className={s.panel}>
                <div className={s.row} style={{ justifyContent: "space-between" }}>
                  <p className={s.hint} style={{ color: "var(--ink-1)" }}>{plan.source ? <>Filled in like <b>{plan.source.title}</b>. If this is right, just save.</> : <>Filled in with the subjects each class studies. If this is right, just save.</>}</p>
                  {plan.sources.length > 0 && (
                    <label className={s.row} style={{ fontSize: 12.5, color: "var(--ink-2)" }}>Start from
                      <select className={s.input} value={plan.source?.id ?? 0} onChange={(e) => { if (mayLeave()) void load(plan.exam.id, Number(e.target.value)); }}>
                        {plan.sources.map((one) => <option key={one.id} value={one.id}>{one.title}{one.year ? ` (${one.year})` : ""}</option>)}
                        <option value={0}>The subjects each class studies</option>
                      </select>
                    </label>
                  )}
                </div>
              </section>
            )}

            {sitting.length > 0 && <ChangeMany plan={plan} drafts={drafts} change={change} />}

            <section className={s.panel} aria-label="Classes">
              <div className={s.panelHead}>
                <h2>Classes that write it</h2>
                <div className={s.row}>
                  <button type="button" className="erp-btn erp-btn--small" onClick={() => change(drafts.map((one) => ({ ...one, sits: one.section_ids.length > 0 })))}>Tick all</button>
                  <button type="button" className="erp-btn erp-btn--small" onClick={() => change(drafts.map((one) => ({ ...one, sits: false })))}>Untick all</button>
                </div>
              </div>
              <div className={s.classes}>
                {drafts.map((one) => (
                  <ClassRow key={one.key} plan={plan} draft={one} open={open === one.key} onOpen={() => setOpen(open === one.key ? null : one.key)}
                    change={changeOne} onSection={(id) => change(toggleSection(drafts, one.key, id))} />
                ))}
              </div>
            </section>

            <div className={s.bar}>
              <p><strong>{new Set(sitting.map((one) => one.class_id)).size} classes, {sections} sections</strong>{dirty ? " · Not saved yet" : isNew ? " · Ready to save" : " · Saved"}</p>
              <div className={s.row}>
                {dirty && <button type="button" className="erp-btn" onClick={() => setHistory((old) => old.slice(0, -1))}><Undo2 size={13} />Undo</button>}
                <button type="button" className="erp-btn erp-btn--primary" disabled={busy || (!dirty && !isNew)} onClick={() => void save()}>{busy ? "Saving…" : `Save for all ${sections} sections`}</button>
              </div>
            </div>
          </>
        )}

        {configured.length > 0 && (
          <section className={s.panel}>
            <div className={s.panelHead}><h2>Exams already set up</h2></div>
            <div className={s.classes}>
              {configured.map((row) => (
                <div key={row.id} className={s.class}>
                  <div className={s.row} style={{ justifyContent: "space-between", padding: "8px 2px" }}>
                    <span className={s.summary} title={row.classes}><b>{row.exam_name}</b> · {row.class_ids.length} {row.class_ids.length === 1 ? "class" : "classes"}</span>
                    <span className={s.row}>
                      <button type="button" className="erp-btn erp-btn--small" onClick={() => { if (row.id !== examTypeId && mayLeave()) setExamTypeId(row.id); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Open</button>
                      <button type="button" className="erp-btn erp-btn--small" onClick={() => void openMarks(row)}>Open for marks</button>
                      <button type="button" className="erp-btn erp-btn--small" onClick={() => void remove(row)}>Delete</button>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </ErpPage>
  );
}
