"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { useExamFocus } from "@/contexts/ExamFocusContext";
import { useExamCommandCenterSummary } from "@/hooks/useExamsApi";
import { examTheme as T } from "@/lib/examTheme";
import type { ExamStep } from "@/types/exams";
import s from "./exam-bar.module.css";

export interface ExamFocusOption {
  id: number;
  title: string;
}

/**
 * The same bar on top of every exam page: which exam (shared through ExamFocusContext, so it stays chosen from page
 * to page) and the exam's steps, so one always sees where one is, what is done, and gets to the next step in a click.
 */
export function ExamContextBar({ options, status, mayLeave, current, fresh }: {
  options: ExamFocusOption[];
  status?: React.ReactNode;
  /** Asked before another exam is opened; false keeps the present one. */
  mayLeave?: () => boolean;
  /** The step this page is about. Left out: the bar shows no steps. */
  current?: ExamStep["key"];
  /** Changes when something was saved here, so the steps are read again. */
  fresh?: unknown;
}) {
  const { examTypeId, setExamTypeId, hydrated } = useExamFocus();
  const { data, error } = useExamCommandCenterSummary(examTypeId, Boolean(current && hydrated), fresh);

  // With no exam chosen, or one that is gone, every page opens the one the server points at (running, unfinished or next).
  const known = options.some((one) => one.id === examTypeId);
  const start = data?.exam?.id ?? (error ? options[0]?.id : undefined);
  useEffect(() => {
    if (hydrated && options.length && !known && start && start !== examTypeId) setExamTypeId(start);
  }, [hydrated, options.length, known, start, examTypeId, setExamTypeId]);

  return (
    <div className={s.bar}>
      <label className={s.exam}>
        <span>Exam</span>
        <select value={hydrated ? examTypeId ?? "" : ""} aria-label="Exam in focus" onChange={(e) => (!mayLeave || mayLeave()) && setExamTypeId(e.target.value ? Number(e.target.value) : null)}>
          <option value="">Select exam</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
        </select>
      </label>
      {status}
      {current && data && data.exam?.id === examTypeId && (
        <nav className={s.steps} aria-label="Steps of this exam">
          {data.steps.map((step, index) => (
            <Link key={step.key} href={step.link} title={step.text} aria-current={step.key === current ? "step" : undefined}
              className={`${s.step} ${step.state === "done" ? s.done : step.state === "later" ? s.later : ""}`}
              onClick={(e) => { if (mayLeave && step.key !== current && !mayLeave()) e.preventDefault(); }}>
              <i aria-hidden>{step.state === "done" ? <Check size={11} strokeWidth={3} /> : index + 1}</i>{step.title}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}

const chipTones: Record<"ok" | "warn" | "neutral", [string, string]> = {
  ok: [T.ok, T.okSoft],
  warn: [T.warn, T.warnSoft],
  neutral: [T.ink2, T.hoverSoft],
};

/** A small real-data status pill for the bar's `status` slot — e.g. "Marks entered: 62%". */
export function ExamFocusStatusChip({ label, value, tone = "neutral" }: { label: string; value: string; tone?: "ok" | "warn" | "neutral" }) {
  const [color, bg] = chipTones[tone];
  return (
    <span style={{ fontSize: 11, fontWeight: 700, color, background: bg, borderRadius: 999, padding: "4px 10px", whiteSpace: "nowrap" }}>
      {label}: {value}
    </span>
  );
}
