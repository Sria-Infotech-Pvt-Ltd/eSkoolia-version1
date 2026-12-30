"use client";
/** The exams of the teacher's classes and their own duties, with the roll call on the day. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, UserCheck } from "lucide-react";
import { fetchExamRollCall, fetchExamTimetable, saveExamRollCall, type ExamRollCall, type TeacherExamSlot } from "@/lib/api/teacher";
import { formatDate, formatDay, formatHour } from "@/lib/exam-days";
import { Notice, Tag, card, mainButton, problemText, quietButton } from "./examParts";

function RollCall({ slot, onBack }: { slot: TeacherExamSlot; onBack: (saved: string) => void }) {
  const [sheet, setSheet] = useState<ExamRollCall | null>(null);
  const [called, setCalled] = useState<Record<number, "P" | "A" | "">>({});
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let current = true;
    fetchExamRollCall(slot.id)
      .then((answer) => { if (current) { setSheet(answer); setCalled(Object.fromEntries(answer.students.map((one) => [one.id, one.called]))); } })
      .catch((error) => { if (current) setProblem(problemText(error, "The class list could not be loaded.")); });
    return () => { current = false; };
  }, [slot.id]);

  const students = sheet?.students ?? [];
  const absent = students.filter((one) => called[one.id] === "A").length;
  const open = students.filter((one) => !called[one.id]).length;
  const changed = students.some((one) => called[one.id] !== one.called);
  const leave = () => { if (!changed || window.confirm("The roll call is not saved yet. Leave anyway?")) onBack(""); };

  const save = async () => {
    setSaving(true);
    setProblem("");
    try {
      const done = await saveExamRollCall(slot.id, Object.fromEntries(Object.entries(called).filter(([, kind]) => kind)) as Record<string, "P" | "A">);
      onBack(`Roll call saved: ${done.present} present, ${done.saved - done.present} absent.`);
    } catch (error) {
      setProblem(problemText(error, "The roll call was not saved. Please try again."));
      setSaving(false);
    }
  };

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
        <button type="button" style={quietButton} onClick={leave}><ChevronLeft size={15} /> Back</button>
        <div>
          <div style={{ fontSize: 15, fontWeight: 700, color: "var(--ink-1)" }}>{slot.subject}, {slot.class_name}-{slot.section_name}</div>
          <div style={{ fontSize: 12, color: "var(--ink-3)" }}>{slot.exam}, {formatDate(slot.date)}{slot.room ? `, Room ${slot.room}` : ""}</div>
        </div>
      </div>
      {problem && <Notice tone="error">{problem}</Notice>}
      {sheet?.handed_in && <Notice tone="quiet">The marks of this exam are handed in, so the roll call can only be read. Ask the office if it needs a change.</Notice>}
      {!sheet && !problem && <div style={{ fontSize: 13, color: "var(--ink-3)" }}>Loading…</div>}
      {sheet && (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10, flexWrap: "wrap", fontSize: 13, color: "var(--ink-2)" }}>
            <span><strong style={{ color: "var(--ink-1)" }}>{students.length - open - absent}</strong> present, <strong style={{ color: "var(--ink-1)" }}>{absent}</strong> absent{open ? `, ${open} not called yet` : ""}</span>
            <span style={{ flex: 1 }} />
            {!sheet.handed_in && open > 0 && (
              <button type="button" style={quietButton} onClick={() => setCalled((all) => Object.fromEntries(students.map((one) => [one.id, all[one.id] || "P"])))}>
                Mark the rest present
              </button>
            )}
          </div>
          <div style={{ ...card, padding: 0, overflow: "hidden" }}>
            {students.map((one, index) => (
              <div key={one.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 14px", borderTop: index ? "1px solid var(--bd)" : "none", fontSize: 13 }}>
                <span style={{ width: 40, color: "var(--ink-3)" }}>{one.roll_no}</span>
                <span style={{ flex: 1, color: "var(--ink-1)" }}>{one.name}</span>
                {(["P", "A"] as const).map((kind) => {
                  const on = called[one.id] === kind;
                  const [soft, strong] = kind === "P" ? ["var(--ok-soft)", "var(--ok)"] : ["var(--danger-soft)", "var(--danger)"];
                  return (
                    <button
                      key={kind} type="button" disabled={sheet.handed_in} aria-pressed={on} aria-label={`${one.name}: ${kind === "P" ? "present" : "absent"}`}
                      onClick={() => setCalled((all) => ({ ...all, [one.id]: kind }))}
                      style={{ padding: "6px 14px", borderRadius: 20, fontSize: 12, fontWeight: 700, cursor: sheet.handed_in ? "default" : "pointer", border: `1px solid ${on ? strong : "var(--bd)"}`, background: on ? soft : "#fff", color: on ? strong : "var(--ink-3)" }}
                    >
                      {kind === "P" ? "Present" : "Absent"}
                    </button>
                  );
                })}
              </div>
            ))}
            {!students.length && <div style={{ padding: 16, fontSize: 13, color: "var(--ink-3)" }}>No students are in this class.</div>}
          </div>
          {!sheet.handed_in && students.length > 0 && (
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
              <button type="button" style={{ ...mainButton, opacity: saving || open === students.length ? 0.6 : 1 }} disabled={saving || open === students.length} onClick={() => void save()}>
                <UserCheck size={15} /> {saving ? "Saving…" : "Save roll call"}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function ExamTimetable() {
  const [rows, setRows] = useState<TeacherExamSlot[] | null>(null);
  const [today, setToday] = useState("");
  const [problem, setProblem] = useState("");
  const [saved, setSaved] = useState("");
  const [mine, setMine] = useState(false);
  const [past, setPast] = useState(false);
  const [open, setOpen] = useState<TeacherExamSlot | null>(null);

  const load = useCallback(() => {
    fetchExamTimetable()
      .then((answer) => { setRows(answer.rows); setToday(answer.today); setProblem(""); })
      .catch((error) => setProblem(problemText(error, "The exam timetable could not be loaded.")));
  }, []);
  useEffect(load, [load]);

  const days = useMemo(() => {
    const groups = new Map<string, TeacherExamSlot[]>();
    (rows ?? []).filter((one) => (past ? one.date < today : one.date >= today) && (!mine || one.my_duty)).forEach((one) => groups.set(one.date, [...(groups.get(one.date) ?? []), one]));
    const list = Array.from(groups.entries());
    return past ? list.reverse() : list;
  }, [rows, today, past, mine]);

  if (open) return <RollCall slot={open} onBack={(text) => { setOpen(null); setSaved(text); }} />;
  return (
    <div>
      {problem && <Notice tone="error">{problem}</Notice>}
      {saved && <Notice tone="ok">{saved}</Notice>}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
        {([[false, "Coming"], [true, "Held"]] as const).map(([value, label]) => (
          <button key={label} type="button" aria-pressed={past === value} onClick={() => setPast(value)}
            style={{ ...quietButton, borderColor: past === value ? "var(--pu)" : "var(--bd)", color: past === value ? "var(--pu)" : "var(--ink-2)", background: past === value ? "var(--pu-soft)" : "#fff" }}>
            {label}
          </button>
        ))}
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--ink-2)", marginLeft: 6, cursor: "pointer" }}>
          <input type="checkbox" checked={mine} onChange={(event) => setMine(event.target.checked)} /> Only my duties
        </label>
      </div>
      {!rows && !problem && <div style={{ fontSize: 13, color: "var(--ink-3)" }}>Loading…</div>}
      {rows && !days.length && <Notice tone="quiet">{mine ? "You have no exam duty here." : past ? "No exam of your classes has been held yet." : "No exam is planned for your classes."}</Notice>}
      {days.map(([date, slots]) => (
        <section key={date} style={{ marginBottom: 18 }}>
          <h2 style={{ fontSize: 13, fontWeight: 700, color: "var(--ink-1)", margin: "0 0 8px" }}>{formatDay(date)}{date === today ? " (today)" : ""}</h2>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {slots.map((one) => (
              <div key={one.id} style={{ ...card, display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
                <span style={{ flex: "0 0 150px", fontSize: 12.5, color: "var(--ink-2)" }}>{formatHour(one.start_time)} to {formatHour(one.end_time)}</span>
                <span style={{ flex: "1 1 200px" }}>
                  <span style={{ display: "block", fontSize: 13.5, fontWeight: 700, color: "var(--ink-1)" }}>{one.subject}, {one.class_name}-{one.section_name}</span>
                  <span style={{ display: "block", fontSize: 12, color: "var(--ink-3)" }}>{one.exam}{one.room ? `, Room ${one.room}` : ""}{one.invigilator && !one.my_duty ? `, invigilator ${one.invigilator}` : ""}</span>
                </span>
                {one.my_duty && <Tag tone="main">My duty</Tag>}
                {one.my_subject && <Tag tone="quiet">My subject</Tag>}
                {one.can_call && <button type="button" style={quietButton} onClick={() => { setSaved(""); setOpen(one); }} aria-label={`Roll call: ${one.subject}, ${one.class_name}-${one.section_name}`}><UserCheck size={14} /> Roll call</button>}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
