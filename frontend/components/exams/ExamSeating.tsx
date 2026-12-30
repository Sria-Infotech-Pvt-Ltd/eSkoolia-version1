"use client";

import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { useExamSeating } from "@/hooks/useExamsApi";
import { formatDay } from "@/lib/exam-days";
import { downloadDoorLists } from "@/lib/seating-pdf";
import type { SeatPlanSetting } from "@/types/exams";
import s from "./setup/setup.module.css";
import d from "./draft.module.css";

/** Every room of an exam day with its seats, and the lists to put up at the doors. Built from the timetable, so there is nothing to generate. */
export function ExamSeating({ examId, exam, days, setting, onSetting }: {
  examId: number; exam: string; days: string[]; setting?: SeatPlanSetting; onSetting: (patch: Partial<SeatPlanSetting>) => void;
}) {
  const today = new Date().toLocaleDateString("en-CA");
  const [picked, setPicked] = useState("");
  const day = days.includes(picked) ? picked : days.find((one) => one >= today) ?? days[0] ?? "";
  const { data: rooms, loading, error } = useExamSeating(examId, day);
  const [problem, setProblem] = useState("");
  useEffect(() => setProblem(""), [day]);

  if (!days.length) return <div className="erp-empty"><strong>No timetable yet</strong>The seats follow from the timetable. Make that first.</div>;
  return (
    <section className={s.panel}>
      <div className={s.panelHead}>
        <h2>Who sits where</h2>
        <button type="button" className="erp-btn erp-btn--primary" disabled={!rooms?.length} onClick={() => { setProblem(""); downloadDoorLists(rooms ?? [], { exam, day, setting }).catch(() => setProblem("The lists could not be made. Please try again.")); }}><Download size={13} />Door lists of all rooms</button>
      </div>
      <div className={s.row} style={{ marginBottom: 10 }}>{days.map((one) => <button key={one} type="button" className={s.chip} aria-pressed={one === day} onClick={() => setPicked(one)}>{formatDay(one)}</button>)}</div>
      {setting && (
        <div className={s.row} style={{ marginBottom: 14 }}>
          <span className={s.hint}>On the lists:</span>
          {([["school_name", "School name"], ["roll_no", "Roll no."], ["academic_year_label", "Academic year"]] as const).map(([key, words]) => (
            <button key={key} type="button" className={s.chip} aria-pressed={setting[key]} onClick={() => onSetting({ [key]: !setting[key] })}>{words}</button>
          ))}
        </div>
      )}
      {(error || problem) && <p className={s.bad} role="alert">{problem || error}</p>}
      {loading && !rooms && <p className={s.hint}>Opening…</p>}
      <div className={d.rooms}>
        {(rooms ?? []).map((room, index) => (
          <article key={index} className={d.room}>
            <h3>{room.room ? `Room ${room.room}` : "No room yet"}<span>{room.start} to {room.end}</span></h3>
            <p>{room.papers.join(", ")}<br />{room.invigilators.join(", ") || "No invigilator yet"} · {room.seats.length} students</p>
            <div className={d.seats}>
              {room.seats.map((seat) => <span key={seat.seat} className={`${d.seat} ${room.papers.length > 1 ? d.mixed : ""}`} title={`${seat.name}, ${seat.class_name}, ${seat.subject}`}>{seat.seat}<small>{seat.roll_no || "–"}</small></span>)}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
