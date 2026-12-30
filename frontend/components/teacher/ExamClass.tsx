"use client";
/** The class teacher's own class in one exam: what is missing, how it went, and the words on each report card. */
import { useCallback, useEffect, useRef, useState } from "react";
import { Save, Sparkles } from "lucide-react";
import { fetchExamClass, fetchExamClassChoices, saveExamComments, type ExamClassChoices, type ExamClassSheet } from "@/lib/api/teacher";
import type { ExamSectionState } from "@/types/exams";
import { Notice, Tag, card, mainButton, problemText, quietButton, selectBox } from "./examParts";

const STATE: Record<ExamSectionState, [string, "ok" | "warn" | "main" | "quiet"]> = {
  marks: ["Marks missing", "warn"], check: ["Marks being checked by the office", "warn"], sign_off: ["Waiting for the principal", "quiet"],
  ready: ["Ready to publish", "main"], published: ["Published to parents", "ok"],
};
type Words = Record<number, { overall: string; improvement: string }>;

export function ExamClass() {
  const [choices, setChoices] = useState<ExamClassChoices | null>(null);
  const [examId, setExamId] = useState(0);
  const [place, setPlace] = useState(0);
  const [sheet, setSheet] = useState<ExamClassSheet | null>(null);
  const [words, setWords] = useState<Words>({});
  const [touched, setTouched] = useState<Set<number>>(new Set());
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState("");
  const asked = useRef(0);

  useEffect(() => {
    fetchExamClassChoices()
      .then((answer) => { setChoices(answer); setExamId(answer.exams[0]?.id ?? 0); setPlace(answer.classes[0]?.section_id ?? 0); })
      .catch((error) => setMessage({ ok: false, text: problemText(error, "Your class could not be loaded.") }));
  }, []);

  const own = choices?.classes.find((one) => one.section_id === place);
  const scope = own && examId ? { exam_id: examId, class_id: own.class_id, section_id: own.section_id } : null;
  const load = useCallback(async () => {
    if (!scope) return;
    const turn = ++asked.current;
    setBusy("load");
    setSheet(null);
    setMessage(null);
    try {
      const answer = await fetchExamClass(scope);
      if (turn !== asked.current) return;
      setSheet(answer);
      setWords(Object.fromEntries(answer.rows.map((row) => [row.student_id, { overall: row.overall, improvement: row.improvement }])));
      setTouched(new Set());
    } catch (error) {
      if (turn === asked.current) setMessage({ ok: false, text: problemText(error, "The class could not be loaded.") });
    } finally {
      if (turn === asked.current) setBusy("");
    }
  }, [scope?.exam_id, scope?.section_id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);

  // Words that are typed but not saved are not lost by accident.
  useEffect(() => {
    if (!touched.size) return undefined;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [touched]);
  const mayLeave = () => !touched.size || window.confirm("Some comments are not saved yet. Continue without saving them?");

  const write = (id: number, part: "overall" | "improvement", text: string) => {
    setWords((all) => ({ ...all, [id]: { ...all[id], [part]: text } }));
    setTouched((all) => new Set(all).add(id));
  };

  const suggest = async () => {
    if (!scope) return;
    setBusy("suggest");
    setMessage(null);
    try {
      const answer = await fetchExamClass(scope, true);
      const filled = answer.rows.filter((row) => (row.suggested_overall || row.suggested_improvement) && !words[row.student_id]?.overall.trim() && !words[row.student_id]?.improvement.trim());
      setWords((all) => ({ ...all, ...Object.fromEntries(filled.map((row) => [row.student_id, { overall: row.suggested_overall ?? "", improvement: row.suggested_improvement ?? "" }])) }));
      setTouched((all) => new Set([...Array.from(all), ...filled.map((row) => row.student_id)]));
      setMessage({ ok: true, text: filled.length ? `Text written for ${filled.length} student${filled.length === 1 ? "" : "s"} from their marks. Read it, change what you like, then press Save.` : "Every student with marks already has a comment." });
    } catch (error) {
      setMessage({ ok: false, text: problemText(error, "The text could not be written.") });
    } finally {
      setBusy("");
    }
  };

  const save = async () => {
    if (!scope || !touched.size) return;
    setBusy("save");
    setMessage(null);
    try {
      await saveExamComments({ ...scope, comments: Array.from(touched).map((student) => ({ student, ...words[student] })) });
      setTouched(new Set());
      setMessage({ ok: true, text: "Saved. These words appear on the report cards once the results are published." });
    } catch (error) {
      setMessage({ ok: false, text: problemText(error, "The comments were not saved. Please try again.") });
    } finally {
      setBusy("");
    }
  };

  if (!choices) return message ? <Notice tone="error">{message.text}</Notice> : <div style={{ fontSize: 13, color: "var(--ink-3)" }}>Loading…</div>;
  if (!choices.classes.length) return <Notice tone="quiet">This page is for class teachers. You are not the class teacher of a class.</Notice>;
  if (!choices.exams.length) return <Notice tone="quiet">No exam is set up for your class yet.</Notice>;

  const section = sheet?.section;
  const locked = Boolean(section?.published);
  const missing = (section?.papers ?? []).filter((paper) => paper.status === "in_progress" || paper.status === "not_started");
  const asks = sheet?.asks;
  return (
    <div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 14, alignItems: "center" }}>
        <select aria-label="Exam" style={selectBox} value={examId} onChange={(event) => { if (mayLeave()) setExamId(Number(event.target.value)); }}>
          {choices.exams.map((one) => <option key={one.id} value={one.id}>{one.title}</option>)}
        </select>
        <select aria-label="Class" style={selectBox} value={place} onChange={(event) => { if (mayLeave()) setPlace(Number(event.target.value)); }}>
          {choices.classes.map((one) => <option key={one.section_id} value={one.section_id}>{one.name}</option>)}
        </select>
        {section && <Tag tone={STATE[section.state][1]}>{STATE[section.state][0]}</Tag>}
      </div>
      {message && <Notice tone={message.ok ? "ok" : "error"}>{message.text}</Notice>}
      {busy === "load" && <div style={{ fontSize: 13, color: "var(--ink-3)" }}>Loading…</div>}
      {section && sheet && (
        <>
          <div style={{ ...card, display: "flex", flexWrap: "wrap", gap: 26, marginBottom: 14 }}>
            {[
              ["Subjects ready", `${section.subjects_ready} of ${section.subjects}`],
              ["Students with all marks", `${section.students_ready} of ${section.students}`],
              ["Class average", section.average === null ? "–" : `${section.average}%${section.average_before === null ? "" : ` (before ${section.average_before}%)`}`],
              ...(section.weakest ? [["Needs most help", `${section.weakest.subject} (${section.weakest.average}%)`]] : []),
            ].map(([label, value]) => (
              <div key={label}><div style={{ fontSize: 11.5, color: "var(--ink-3)" }}>{label}</div><div style={{ fontSize: 15, fontWeight: 700, color: "var(--ink-1)" }}>{value}</div></div>
            ))}
          </div>
          {missing.length > 0 && (
            <Notice tone="quiet">Still missing: {missing.map((paper) => `${paper.subject_name} (${paper.entered} of ${paper.total}${paper.teacher_name ? `, ${paper.teacher_name}` : ""})`).join("; ")}.</Notice>
          )}
          {locked && <Notice tone="quiet">These results are with the parents, so the comments can only be read.</Notice>}
          {asks && !asks.overall && !asks.improvement && <Notice tone="quiet">Your school&apos;s report card has no comments from the class teacher, so there is nothing to write here.</Notice>}
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10, flexWrap: "wrap" }}>
            <h2 style={{ fontSize: 14, fontWeight: 700, color: "var(--ink-1)", margin: 0, flex: 1 }}>Report card comments</h2>
            {!locked && asks && (asks.overall || asks.improvement) && (
              <>
                <button type="button" style={quietButton} disabled={busy !== ""} onClick={() => void suggest()}><Sparkles size={14} /> {busy === "suggest" ? "Writing…" : "Write the empty ones"}</button>
                <button type="button" style={{ ...mainButton, opacity: touched.size && busy === "" ? 1 : 0.6 }} disabled={!touched.size || busy !== ""} onClick={() => void save()}><Save size={14} /> {busy === "save" ? "Saving…" : touched.size ? `Save (${touched.size})` : "Save"}</button>
              </>
            )}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {sheet.rows.map((row) => (
              <div key={row.student_id} style={card}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: asks && (asks.overall || asks.improvement) ? 8 : 0 }}>
                  <span style={{ fontSize: 12, color: "var(--ink-3)", minWidth: 24 }}>{row.roll_no}</span>
                  <span style={{ fontSize: 13.5, fontWeight: 700, color: "var(--ink-1)" }}>{row.name}</span>
                  <span style={{ fontSize: 12.5, color: "var(--ink-2)" }}>{row.percent === null ? "No marks yet" : `${row.percent}%${row.grade ? `, ${row.grade}` : ""}`}</span>
                  {touched.has(row.student_id) && <Tag tone="warn">Not saved</Tag>}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10 }}>
                  {([["overall", "Overall performance"], ["improvement", "Scope for improvement"]] as const).filter(([part]) => asks?.[part]).map(([part, label]) => (
                    <label key={part} style={{ fontSize: 11.5, color: "var(--ink-3)" }}>
                      {label}
                      <textarea
                        value={words[row.student_id]?.[part] ?? ""} maxLength={500} rows={2} disabled={locked} aria-label={`${label}: ${row.name}`}
                        placeholder={locked ? "" : "Left empty, the report card writes this from the marks"} onChange={(event) => write(row.student_id, part, event.target.value)}
                        style={{ display: "block", width: "100%", marginTop: 4, borderRadius: 9, border: "1px solid var(--bd)", padding: "8px 10px", fontSize: 13, color: "var(--ink-1)", background: locked ? "var(--bg-2)" : "#fff", resize: "vertical", fontFamily: "inherit" }}
                      />
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
