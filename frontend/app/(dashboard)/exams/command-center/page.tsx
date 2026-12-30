"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertCircle, AlertTriangle, ArrowRight, CalendarX, Check, CheckCircle2, Clock, Info, PencilLine, Plus, type LucideIcon } from "lucide-react";
import { ErpPage } from "@/components/common/ErpPage";
import { LiveNumber } from "@/components/common/LiveNumber";
import { ExamContextBar } from "@/components/exams/ExamContextBar";
import s from "@/components/exams/command.module.css";
import { useExamFocus } from "@/contexts/ExamFocusContext";
import { useExamCommandCenterSummary } from "@/hooks/useExamsApi";
import { usePermissions } from "@/hooks/usePermissions";
import { formatDate } from "@/lib/exam-days";
import type { ExamBoardTile, ExamStep } from "@/types/exams";

const DO: Record<ExamStep["key"], string> = {
  setup: "Choose the classes, subjects and marks", timetable: "Give every subject its day", cards: "Make the admit cards",
  roll: "Take the roll calls", marks: "Collect the marks", results: "Check the results and publish them",
};

type State = ExamBoardTile["state"];
const STATES: { key: State; words: string; icon: LucideIcon }[] = [
  { key: "undated", words: "No date yet", icon: CalendarX }, { key: "planned", words: "Timetable ready", icon: Clock }, { key: "marks", words: "Marks coming in", icon: PencilLine },
  { key: "check", words: "Marks to check", icon: AlertCircle }, { key: "sign_off", words: "Ready to check", icon: CheckCircle2 }, { key: "ready", words: "Ready to publish", icon: CheckCircle2 }, { key: "published", words: "Published", icon: Check },
];
const place = (tile: ExamBoardTile) => tile.state === "undated" || tile.state === "planned" ? "/exams/schedule"
  : tile.state === "marks" ? "/exams/marks-register-create?step=2" : `/exams/result-publish?step=2&class=${tile.class_id}&section=${tile.section_id}`;

/** When the exam is, the way people say it. */
function when(first: string | null, last: string | null) {
  if (!first || !last) return "No dates yet";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const until = Math.round((new Date(`${first}T00:00:00`).getTime() - today.getTime()) / 86400000);
  const over = new Date(`${last}T00:00:00`).getTime() < today.getTime();
  const span = first === last ? formatDate(first) : `${formatDate(first)} to ${formatDate(last)}`;
  return `${span} · ${over ? "written" : until > 1 ? `starts in ${until} days` : until === 1 ? "starts tomorrow" : "running now"}`;
}

/** One exam from the setup to the results: what is done, what comes next, how every class stands. */
export default function ExamCommandCenterPage() {
  const { examTypeId, setExamTypeId, hydrated } = useExamFocus();
  const { data, loading, error, refetch } = useExamCommandCenterSummary(examTypeId, hydrated);
  const { can } = usePermissions();
  const [only, setOnly] = useState<State | null>(null);

  // The server falls back to the nearest exam when none is chosen, or the chosen one is gone.
  useEffect(() => {
    if (data?.exam && !data.exams.some((one) => one.id === examTypeId)) setExamTypeId(data.exam.id);
  }, [data, examTypeId, setExamTypeId]);
  useEffect(() => setOnly(null), [examTypeId]);

  const chosen = data?.exams.find((one) => one.id === data.exam?.id);
  const next = data?.steps.find((one) => one.key === data.next);
  const done = data?.steps.filter((one) => one.state === "done").length ?? 0;
  const board = useMemo(() => data?.board ?? [], [data]);
  const classes = useMemo(() => {
    const rows = new Map<number, { name: string; tiles: ExamBoardTile[] }>();
    for (const tile of board) {
      if (only && tile.state !== only) continue;
      const row = rows.get(tile.class_id) ?? { name: tile.class_name, tiles: [] };
      row.tiles.push(tile);
      rows.set(tile.class_id, row);
    }
    return [...rows.values()];
  }, [board, only]);
  const today = new Date().toLocaleDateString("en-CA");
  const newExam = can("examination.exam_type.add") ? <Link href="/exams/setup?new=1" className="erp-btn erp-btn--primary"><Plus size={14} />New exam</Link> : undefined;

  return (
    <ErpPage title="Exam" accent="Command Center" sub="Every exam from the setup to the results, on one page" actions={newExam}>
      {error && <p className="erp-notice" role="alert">{error} <button type="button" className="erp-btn erp-btn--small" onClick={() => void refetch()}>Try again</button></p>}
      {data && !data.exams.length && (
        <div className="erp-empty"><strong>No exam yet</strong>Give your first exam a name. Its classes, subjects and marks are filled in for you.{newExam}</div>
      )}
      {!data && loading && <p className={s.muted} style={{ padding: 24 }}>Opening the exam…</p>}

      {data?.exam && chosen && (
        <>
          <ExamContextBar options={data.exams} status={<p className={s.muted}>{when(chosen.first, chosen.last)}</p>} />

          <section className={s.panel} aria-label="Steps">
            <div className={s.next}>
              <p>
                <span className={s.muted}>{next ? `Next for ${data.exam.title}` : `${done} of ${data.steps.length} steps done`}</span>
                <strong>{next ? `${DO[next.key]}` : done === data.steps.length ? `${data.exam.title} is finished. All results are out.` : "Nothing to do right now"}</strong>
                {next && <span className={s.muted}>{next.text}</span>}
              </p>
              {next && <Link href={next.link} className={`erp-btn erp-btn--primary ${s.erp}`}>{next.button}<ArrowRight size={15} /></Link>}
            </div>
            <nav className={s.way} aria-label="The way through this exam">
              {data.steps.map((step, index) => (
                <Link key={step.key} href={step.link} className={`${s.stage} ${s[step.state]} ${step.key === data.next ? s.first : ""}`}>
                  <span className={s.dot} aria-hidden>{step.state === "done" ? <Check size={16} strokeWidth={3} /> : index + 1}</span>
                  <b>{step.title}</b>
                  <span>{step.text}</span>
                </Link>
              ))}
            </nav>
          </section>

          <div className={s.columns}>
            <section className={s.panel} aria-label="Classes">
              <div className={s.head}>
                <h2>How every class stands</h2>
                <div className={s.filters}>
                  {STATES.map((state) => {
                    const count = board.filter((one) => one.state === state.key).length;
                    return count > 0 && <button key={state.key} type="button" className={s.filter} aria-pressed={only === state.key} onClick={() => setOnly(only === state.key ? null : state.key)}>{state.words} <LiveNumber value={count} /></button>;
                  })}
                </div>
              </div>
              {!board.length && <p className={s.muted}>The classes show here once the exam is set up.</p>}
              <div className={s.grid}>
                {classes.map((row) => (
                  <div key={row.name} className={s.line}>
                    <b>{row.name}</b>
                    <div className={s.tiles}>
                      {row.tiles.map((tile) => {
                        const Icon = STATES.find((one) => one.key === tile.state)?.icon ?? Clock;
                        return (
                          <Link key={tile.section_id} href={place(tile)} className={`${s.tile} ${s[tile.state] ?? ""}`}
                            title={[tile.class_teacher && `Class teacher: ${tile.class_teacher}`, `${tile.students} students`, tile.average !== null && `Class average ${tile.average}%`].filter(Boolean).join("\n")}>
                            <b>{tile.section_name}</b>
                            <small>{tile.text}{tile.state === "published" && tile.average !== null ? ` · average ${Math.round(tile.average)}%` : ""}</small>
                            <Icon size={14} />
                            {tile.state === "marks" && <span className={s.meter}><i style={{ width: `${tile.percent}%` }} /></span>}
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <div className={s.side}>
              <section className={s.panel} aria-label="Needs attention">
                <div className={s.head}><h2>Needs attention</h2></div>
                {!data.needs_attention.length && <p className={s.fine}><CheckCircle2 size={16} />Nothing is waiting for you.</p>}
                {data.needs_attention.map((one) => {
                  const Icon = one.severity === "danger" ? AlertTriangle : one.severity === "warn" ? AlertCircle : Info;
                  return <Link key={one.title} href={one.link} className={`${s.todo} ${s[one.severity] ?? ""}`}><Icon size={16} /><span>{one.title}<small>{one.detail}</small></span><ArrowRight size={14} /></Link>;
                })}
              </section>

              <section className={s.panel} aria-label="Exam days">
                <div className={s.head}><h2>Exam days</h2>{data.days.length > 0 && <span className={s.muted}>{data.days.length} {data.days.length === 1 ? "day" : "days"}</span>}</div>
                {!data.days.length && <p className={s.muted}>The days show here once the timetable is made.</p>}
                <div className={s.days}>
                  {data.days.map((day) => {
                    const date = new Date(`${day.date}T00:00:00`);
                    return (
                      <Link key={day.date} href={`/exams/schedule?date=${day.date}`} className={`${s.day} ${day.date === today ? s.today : ""}`}>
                        <span className={s.date}>{date.toLocaleDateString("en-GB", { weekday: "short" })}<b>{date.getDate()}</b>{date.toLocaleDateString("en-GB", { month: "short" })}</span>
                        <span>{day.classes} {day.classes === 1 ? "section" : "sections"}, {day.students} students<small title={day.subjects.join(", ")}>{day.subjects.join(", ")}</small></span>
                        {day.clash ? <span className={`${s.tag} ${s.bad}`}>Clash</span> : day.held ? <span className={`${s.tag} ${day.called === day.papers ? s.good : ""}`}>{day.called === day.papers ? "Roll taken" : `Roll ${day.called}/${day.papers}`}</span> : day.date === today ? <span className={s.tag}>Today</span> : <span />}
                      </Link>
                    );
                  })}
                </div>
              </section>

              <section className={s.panel} aria-label="Also here">
                <div className={s.more}>
                  <Link href="/exams/exam-type" className="erp-btn erp-btn--small">Grades and exam names</Link>
                  <Link href="/exams/schedule?step=3" className="erp-btn erp-btn--small">Seating</Link>
                  <Link href="/exams/schedule?step=4" className="erp-btn erp-btn--small">Online exams</Link>
                </div>
              </section>
            </div>
          </div>
        </>
      )}
    </ErpPage>
  );
}
