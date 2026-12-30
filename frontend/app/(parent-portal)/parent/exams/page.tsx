"use client";

/** Parent Portal — Exams: the days of every exam and the admit card. */

import { useEffect, useState } from "react";
import { CalendarDays, Download } from "lucide-react";
import { useParentChild } from "@/contexts/ParentChildContext";
import { fetchChildExams, type ChildExam, type ChildExams } from "@/lib/api/parent";
import { daysUntil, formatDate, formatDay, formatHour } from "@/lib/exam-days";

function when(exam: ChildExam): string {
  const left = daysUntil(exam.first);
  if (left > 1) return `Starts in ${left} days`;
  return left === 1 ? "Starts tomorrow" : left === 0 ? "Starts today" : "Going on now";
}

function ExamCard({ exam, answer, onProblem }: { exam: ChildExam; answer: ChildExams; onProblem: (text: string) => void }) {
  const [open, setOpen] = useState(!exam.over);
  const [busy, setBusy] = useState(false);
  const download = async () => {
    if (!answer.setting) return;
    setBusy(true);
    onProblem("");
    try {
      const { downloadAdmitCards } = await import("@/lib/admit-card-pdf");
      await downloadAdmitCards([answer.student], { exam: exam.exam, papers: exam.papers, setting: answer.setting, file: `Admit_Card_${answer.student.admission_no}_${exam.exam}` });
    } catch {
      onProblem("The admit card could not be made. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section style={{ border: "1px solid var(--bd)", borderRadius: 13, marginBottom: 14, overflow: "hidden", background: "#fff" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", padding: "14px 16px", background: "var(--bg-2)" }}>
        <div style={{ flex: "1 1 180px" }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "var(--ink-1)" }}>{exam.exam}</h2>
          <div style={{ fontSize: 12.5, color: "var(--ink-3)", marginTop: 2 }}>{formatDate(exam.first)}{exam.first === exam.last ? "" : ` to ${formatDate(exam.last)}`}</div>
        </div>
        {!exam.over && <span style={{ background: "var(--pu-soft)", color: "var(--pu)", borderRadius: 20, padding: "3px 12px", fontSize: 12, fontWeight: 700 }}>{when(exam)}</span>}
        {exam.admit_card && (
          <button type="button" disabled={busy} onClick={() => void download()} style={{ display: "inline-flex", alignItems: "center", gap: 7, padding: "8px 14px", borderRadius: 9, border: "1px solid var(--pu)", background: "var(--pu)", color: "#fff", fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>
            <Download size={14} /> {busy ? "Preparing…" : "Admit card"}
          </button>
        )}
        {exam.over && (
          <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} style={{ padding: "7px 12px", borderRadius: 9, border: "1px solid var(--bd)", background: "#fff", color: "var(--ink-2)", fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}>
            {open ? "Hide the days" : "Show the days"}
          </button>
        )}
      </div>
      {exam.note && <div style={{ padding: "10px 16px", fontSize: 12.5, color: "var(--ink-2)", borderTop: "1px solid var(--bd)" }}>{exam.note}</div>}
      {open && exam.papers.map((paper) => (
        <div key={`${paper.date}-${paper.start_time}-${paper.subject}`} style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", padding: "11px 16px", borderTop: "1px solid var(--bd)", fontSize: 13 }}>
          <span style={{ flex: "0 0 110px", color: "var(--ink-2)" }}>{formatDay(paper.date)}</span>
          <strong style={{ flex: "1 1 130px", color: "var(--ink-1)" }}>{paper.subject}</strong>
          <span style={{ flex: "0 0 160px", color: "var(--ink-2)" }}>{formatHour(paper.start_time)} to {formatHour(paper.end_time)}</span>
          <span style={{ flex: "0 0 90px", color: "var(--ink-3)" }}>{paper.room ? `Room ${paper.room}` : ""}</span>
        </div>
      ))}
    </section>
  );
}

export default function ParentExamsPage() {
  const { children, selectedChild, setSelectedChildId, loading } = useParentChild();
  const [answer, setAnswer] = useState<ChildExams | null>(null);
  const [problem, setProblem] = useState("");
  const childId = selectedChild?.id;

  useEffect(() => {
    if (!childId) return undefined;
    let current = true;
    setAnswer(null);
    setProblem("");
    fetchChildExams(childId).then((found) => { if (current) setAnswer(found); }).catch(() => { if (current) setProblem("The exams could not be loaded. Please refresh the page."); });
    return () => { current = false; };
  }, [childId]);

  const coming = answer?.exams.filter((one) => !one.over) ?? [];
  const over = answer?.exams.filter((one) => one.over) ?? [];
  return (
    <div style={{ background: "var(--bg-1)", border: "1px solid var(--bd)", borderRadius: 18, boxShadow: "var(--sh-1)", padding: "28px clamp(16px, 4vw, 30px)" }}>
      <div style={{ marginBottom: 22, paddingBottom: 20, borderBottom: "1px solid var(--bd)" }}>
        <h1 style={{ fontSize: 34, fontWeight: 600, color: "var(--ink-1)", margin: "0 0 5px", lineHeight: 1.05, letterSpacing: "-0.03em", display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
          Exam{" "}
          <em style={{ fontFamily: "var(--font-instrument-serif,'Instrument Serif',Georgia,serif)", fontWeight: 400, fontStyle: "italic", color: "var(--pu)", fontSize: 38, letterSpacing: "-0.02em" }}>Timetable</em>
        </h1>
        <p style={{ margin: 0, fontSize: 13, color: "var(--ink-2)", marginTop: 10, lineHeight: 1.55 }}>Every exam day with its time and room, and the admit card when the school has made it.</p>
      </div>
      {children.length > 1 && (
        <div style={{ display: "flex", gap: 8, marginBottom: 22, flexWrap: "wrap" }}>
          {children.map((one) => {
            const chosen = one.id === childId;
            return (
              <button key={one.id} type="button" aria-pressed={chosen} onClick={() => setSelectedChildId(one.id)}
                style={{ padding: "7px 16px", borderRadius: 24, border: `1.5px solid ${chosen ? "var(--pu)" : "var(--bd)"}`, background: chosen ? "var(--pu-soft)" : "#fff", color: chosen ? "var(--pu)" : "var(--ink-2)", fontSize: 13, fontWeight: chosen ? 600 : 400, cursor: "pointer" }}>
                {one.name.split(" ")[0]}
              </button>
            );
          })}
        </div>
      )}
      {problem && <div role="alert" style={{ background: "var(--danger-soft)", color: "var(--danger)", borderRadius: 10, padding: "12px 16px", fontSize: 13, marginBottom: 16 }}>{problem}</div>}
      {(loading || (childId && !answer && !problem)) && <div style={{ fontSize: 13, color: "var(--ink-3)" }}>Loading…</div>}
      {answer && !answer.exams.length && (
        <div style={{ background: "var(--bg-2)", border: "1px solid var(--bd)", borderRadius: 12, padding: 40, textAlign: "center" }}>
          <CalendarDays size={28} color="var(--ink-3)" style={{ marginBottom: 10 }} />
          <div style={{ fontSize: 14, fontWeight: 600, color: "var(--ink-2)", marginBottom: 4 }}>No exams planned yet</div>
          <div style={{ fontSize: 12.5, color: "var(--ink-3)" }}>The days appear here as soon as the school has planned an exam.</div>
        </div>
      )}
      {answer && coming.map((one) => <ExamCard key={one.exam_id} exam={one} answer={answer} onProblem={setProblem} />)}
      {answer && over.length > 0 && <h2 style={{ fontSize: 14, fontWeight: 700, color: "var(--ink-2)", margin: "22px 0 10px" }}>Exams that are over</h2>}
      {answer && over.map((one) => <ExamCard key={one.exam_id} exam={one} answer={answer} onProblem={setProblem} />)}
    </div>
  );
}
