"use client";
/**
 * One exam, class by class: the roll call, the marks and how far each result is.
 * The numbers come from one place (/exam-marks/overview/), so the three views agree.
 */
import { useMemo, useState } from "react";
import { BellRing, ClipboardList, Search, Users } from "lucide-react";
import { examTheme as T } from "@/lib/examTheme";
import { Accordion, Badge, ProgressBar, type Tone } from "@/components/exams/ExamUi";
import { ExamsApiError, remindMissingMarks } from "@/hooks/useExamsApi";
import { formatDate } from "@/lib/exam-days";
import type { ExamPaperOverview, ExamSectionOverview, ExamSectionState } from "@/types/exams";

export const STATES: Record<ExamSectionState, { tone: Tone; label: string }> = {
  marks: { tone: "warn", label: "Marks missing" },
  check: { tone: "danger", label: "Flagged marks to check" },
  sign_off: { tone: "info", label: "Waiting for sign-off" },
  ready: { tone: "purple", label: "Ready to publish" },
  published: { tone: "ok", label: "Published" },
};

const placeOf = (one: { class_name: string; section_name: string }) => [one.class_name, one.section_name].filter(Boolean).join("-");

const smallButton: React.CSSProperties = {
  height: 28, padding: "0 10px", borderRadius: 7, border: `1px solid ${T.borderStrong}`, background: "#fff", color: T.ink1,
  fontSize: 11.5, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap",
};
const headSx: React.CSSProperties = { fontSize: 10, fontWeight: 700, color: T.ink3, textTransform: "uppercase", letterSpacing: "0.04em" };

function byClass(sections: ExamSectionOverview[]) {
  const groups = new Map<number, { name: string; sections: ExamSectionOverview[] }>();
  sections.forEach((one) => {
    const group = groups.get(one.class_id) ?? { name: one.class_name, sections: [] };
    group.sections.push(one);
    groups.set(one.class_id, group);
  });
  return Array.from(groups.entries());
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div style={{ fontSize: 13, color: T.ink2, background: T.hoverSoft, padding: "12px 16px", borderRadius: 8, fontWeight: 600 }}>{children}</div>;
}

/** Reminds the teachers of an exam, a class or one subject, and says who was told. */
export function useMarkReminders(examId: number | null) {
  const [busy, setBusy] = useState<string | null>(null);
  const [answer, setAnswer] = useState<{ ok: boolean; text: string } | null>(null);
  const remind = async (key: string, scope: { class_id?: number; section?: number | null; subject?: number }) => {
    if (!examId) return;
    setBusy(key);
    setAnswer(null);
    try {
      const done = await remindMissingMarks({ exam: examId, ...scope });
      const nobody = done.without_teacher.length ? ` No teacher is set for ${done.without_teacher.slice(0, 3).join("; ")}${done.without_teacher.length > 3 ? ` and ${done.without_teacher.length - 3} more` : ""}.` : "";
      if (done.closed) setAnswer({ ok: false, text: "Teachers cannot enter marks for this exam yet. Open marks entry in the Command Center first." });
      else if (done.reminded.length) setAnswer({ ok: true, text: `Reminder sent to ${done.reminded.slice(0, 4).join(", ")}${done.reminded.length > 4 ? ` and ${done.reminded.length - 4} more` : ""}.${nobody}` });
      else setAnswer({ ok: !nobody, text: nobody.trim() || "Nothing is missing for the exams held so far." });
    } catch (problem) {
      setAnswer({ ok: false, text: problem instanceof ExamsApiError ? problem.message : "The reminder was not sent. Please try again." });
    } finally {
      setBusy(null);
    }
  };
  return { remind, busy, answer };
}

export function ReminderAnswer({ answer }: { answer: { ok: boolean; text: string } | null }) {
  if (!answer) return null;
  return (
    <div role="status" style={{ background: answer.ok ? T.okSoft : T.warnSoft, color: answer.ok ? T.ok : T.warn, borderRadius: 10, padding: "10px 14px", fontSize: 12.5, fontWeight: 600, marginBottom: 12 }}>
      {answer.text}
    </div>
  );
}

/** Which exams were held and who sat them. */
export function AttendanceByClass({ sections, onOpen }: { sections: ExamSectionOverview[]; onOpen: (paper: ExamPaperOverview) => void }) {
  const held = useMemo(
    () => sections.map((one) => ({ ...one, papers: one.papers.filter((paper) => paper.held) })).filter((one) => one.papers.length),
    [sections],
  );
  if (!held.length) return <Empty>No exam of this term has been held yet. The roll call opens on the day of each exam.</Empty>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {byClass(held).map(([classId, group]) => {
        const papers = group.sections.flatMap((one) => one.papers);
        const open = papers.filter((paper) => paper.called < paper.students).length;
        return (
          <Accordion
            key={classId} icon={Users} title={group.name}
            right={<Badge tone={open ? "warn" : "ok"}>{open ? `${open} roll call${open === 1 ? "" : "s"} to take` : "All called"}</Badge>}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {group.sections.map((one) => (
                <div key={one.section_id ?? 0}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: T.ink1, marginBottom: 4 }}>{placeOf(one)}</div>
                  {one.papers.map((paper) => (
                    <div key={paper.subject_id} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "7px 0", borderTop: `1px solid ${T.border}`, fontSize: 12.5, color: T.ink1 }}>
                      <span style={{ flex: "1 1 140px" }}>{paper.subject_name}</span>
                      <span style={{ color: T.ink2, flex: "0 0 110px" }}>{formatDate(paper.exam_date)}</span>
                      {paper.called === 0 ? <Badge tone="danger">Not called</Badge>
                        : paper.called < paper.students ? <Badge tone="warn">{paper.called}/{paper.students} called</Badge>
                          : <Badge tone="ok">{paper.present}/{paper.students} present</Badge>}
                      <button type="button" style={smallButton} onClick={() => onOpen(paper)} aria-label={`Roll call: ${paper.subject_name}, ${placeOf(paper)}`}>
                        {paper.called === 0 ? "Take roll call" : "Open"}
                      </button>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </Accordion>
        );
      })}
    </div>
  );
}

const PAPER_STATE: Record<ExamPaperOverview["status"], { tone: Tone; label: string }> = {
  complete: { tone: "ok", label: "Complete" },
  in_progress: { tone: "warn", label: "In progress" },
  not_started: { tone: "danger", label: "Not started" },
  no_setup: { tone: "neutral", label: "No marks set up" },
};

/** Whose marks are in, with a reminder for whoever is late. */
export function MarksByClass({ examId, sections, canRemind, onOpen }: {
  examId: number | null; sections: ExamSectionOverview[]; canRemind: boolean; onOpen: (paper: ExamPaperOverview) => void;
}) {
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [search, setSearch] = useState("");
  const { remind, busy, answer } = useMarkReminders(examId);
  const shown = useMemo(() => {
    const asked = search.trim().toLowerCase();
    return sections.map((one) => ({
      ...one,
      papers: one.papers.filter((paper) => (!onlyMissing || (paper.status !== "complete" && paper.status !== "no_setup"))
        && (!asked || [paper.subject_name, paper.teacher_name, placeOf(paper)].some((text) => text.toLowerCase().includes(asked)))),
    })).filter((one) => one.papers.length);
  }, [sections, onlyMissing, search]);
  const missing = sections.flatMap((one) => one.papers).filter((paper) => paper.status === "in_progress" || paper.status === "not_started").length;

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
        <label style={{ position: "relative", flex: "0 1 220px" }}>
          <Search size={13} color={T.ink3} style={{ position: "absolute", left: 10, top: 11 }} />
          <input
            value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Subject, teacher or class" aria-label="Search the marks"
            style={{ width: "100%", height: 34, borderRadius: 8, border: `1px solid ${T.borderStrong}`, padding: "0 10px 0 30px", fontSize: 12.5, color: T.ink1, background: "#fff" }}
          />
        </label>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, color: T.ink1, cursor: "pointer" }}>
          <input type="checkbox" checked={onlyMissing} onChange={(event) => setOnlyMissing(event.target.checked)} /> Only what is missing
        </label>
        <span style={{ flex: 1 }} />
        {canRemind && missing > 0 && (
          <button type="button" disabled={busy !== null} onClick={() => void remind("all", {})} style={{ ...smallButton, height: 34, display: "inline-flex", alignItems: "center", gap: 6, color: T.purple, borderColor: T.purple }}>
            <BellRing size={13} /> {busy === "all" ? "Sending…" : "Remind all teachers"}
          </button>
        )}
      </div>
      <ReminderAnswer answer={answer} />
      {!shown.length && <Empty>{sections.length ? (search ? "Nothing matches this search." : "All marks are in.") : "This exam is not set up for any class yet."}</Empty>}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {byClass(shown).map(([classId, group]) => {
          const papers = group.sections.flatMap((one) => one.papers).filter((paper) => paper.status !== "no_setup");
          const done = papers.filter((paper) => paper.status === "complete").length;
          return (
            <Accordion key={classId} icon={ClipboardList} title={group.name} defaultOpen={Boolean(search)} right={<Badge tone={done === papers.length ? "ok" : "warn"}>{done}/{papers.length} subjects ready</Badge>}>
              <div style={{ overflowX: "auto" }}>
                <div style={{ minWidth: 640 }}>
                  <div style={{ ...headSx, display: "grid", gridTemplateColumns: "0.7fr 1.2fr 1.2fr 1.1fr 1fr 150px", gap: 8, paddingBottom: 6 }}>
                    <span>Section</span><span>Subject</span><span>Teacher</span><span>Entered</span><span>Status</span><span />
                  </div>
                  {group.sections.flatMap((one) => one.papers).map((paper) => {
                    const key = `${paper.class_id}-${paper.section_id}-${paper.subject_id}`;
                    const state = PAPER_STATE[paper.status];
                    const late = canRemind && paper.held && paper.teacher_id !== null && (paper.status === "in_progress" || paper.status === "not_started");
                    return (
                      <div key={key} style={{ display: "grid", gridTemplateColumns: "0.7fr 1.2fr 1.2fr 1.1fr 1fr 150px", gap: 8, alignItems: "center", padding: "8px 0", fontSize: 12.5, color: T.ink1, borderTop: `1px solid ${T.border}` }}>
                        <span>{paper.section_name || "–"}</span>
                        <span>{paper.subject_name}</span>
                        <span style={{ color: paper.teacher_name ? T.ink1 : T.danger }}>{paper.teacher_name || "No teacher set"}</span>
                        <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span style={{ fontSize: 11.5, color: T.ink2, minWidth: 40 }}>{paper.entered}/{paper.total}</span>
                          <ProgressBar value={paper.total ? (paper.entered * 100) / paper.total : 0} color={paper.status === "complete" ? T.ok : T.purple} />
                        </span>
                        <span><Badge tone={state.tone}>{paper.handed_in ? "Handed in" : state.label}</Badge></span>
                        <span style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                          {late && (
                            <button type="button" style={smallButton} disabled={busy !== null} aria-label={`Remind ${paper.teacher_name}: ${paper.subject_name}, ${placeOf(paper)}`}
                              onClick={() => void remind(key, { class_id: paper.class_id, section: paper.section_id, subject: paper.subject_id })}>
                              {busy === key ? "Sending…" : "Remind"}
                            </button>
                          )}
                          {paper.status !== "no_setup" && (
                            <button type="button" style={smallButton} onClick={() => onOpen(paper)} aria-label={`Marks: ${paper.subject_name}, ${placeOf(paper)}`}>Open</button>
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </Accordion>
          );
        })}
      </div>
    </div>
  );
}

/** How far every class is on its way to the parents. */
export function ResultsByClass({ sections, chosen, onOpen }: {
  sections: ExamSectionOverview[]; chosen: string; onOpen: (section: ExamSectionOverview) => void;
}) {
  if (!sections.length) return <Empty>This exam is not set up for any class yet.</Empty>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {byClass(sections).map(([classId, group]) => {
        const out = group.sections.filter((one) => one.state === "published").length;
        return (
          <Accordion
            key={classId} icon={ClipboardList} title={group.name} defaultOpen={group.sections.some((one) => `${one.class_id}-${one.section_id}` === chosen)}
            right={<Badge tone={out === group.sections.length ? "ok" : group.sections.some((one) => one.state === "ready") ? "purple" : "neutral"}>{out}/{group.sections.length} published</Badge>}
          >
            {group.sections.map((one, index) => {
              const state = STATES[one.state];
              const selected = `${one.class_id}-${one.section_id}` === chosen;
              return (
                <div key={one.section_id ?? 0} style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", padding: "9px 8px", borderRadius: 8, borderTop: index ? `1px solid ${T.border}` : "none", background: selected ? T.purpleSoft : "transparent", fontSize: 12.5, color: T.ink1 }}>
                  <span style={{ flex: "1 1 150px" }}>
                    <strong>{placeOf(one)}</strong>
                    <span style={{ display: "block", fontSize: 11.5, color: T.ink2 }}>{one.class_teacher || "No class teacher set"}</span>
                  </span>
                  <span style={{ flex: "0 0 120px", color: T.ink2 }}>{one.subjects_ready}/{one.subjects} subjects ready</span>
                  <span style={{ flex: "0 0 130px", color: T.ink2 }}>{one.average === null ? "No marks yet" : `Average ${one.average}%`}</span>
                  <Badge tone={state.tone}>{state.label}</Badge>
                  <button type="button" style={smallButton} onClick={() => onOpen(one)} aria-label={`Open the result of ${placeOf(one)}`}>Open</button>
                </div>
              );
            })}
          </Accordion>
        );
      })}
    </div>
  );
}
