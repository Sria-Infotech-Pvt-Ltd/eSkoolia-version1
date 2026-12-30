"use client";
import { ErpTitle } from "@/components/common/ErpPage";
/**
 * Examination › Conduct & Marks — "during exam" group: exam-day attendance,
 * then marks entry, monitored subject-by-subject and cross-checked
 * student-by-student. Wired to the real backend (apps/exams/views.py —
 * the ExamAttendance, ExamMarksRegister and ExamMarksProgressSummaryAPIView
 * view classes) via hooks/useExamsApi.ts — replaces the earlier static
 * mockup. Palette from
 * lib/examTheme.ts.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { saveCsv } from "@/lib/csv";
import { marksSheet, readMarksCsv } from "@/lib/marks-csv";
import { ArrowLeft, ClipboardList, UserCheck, CheckSquare, AlertTriangle } from "lucide-react";
import { examTheme as T } from "@/lib/examTheme";
import { Accordion, Badge, ProgressBar, type Tone } from "@/components/exams/ExamUi";
import {
  ExamsApiError,
  searchExamAttendanceCreate,
  searchExamMarksCreate,
  storeExamAttendance,
  storeExamMarks,
  unlockExamMarks,
  suggestExamRemarks,
  useExamAttendanceCriteria,
  useExamOverview,
  useExamSectionSheet,
  type ExamMarksStoreRow,
} from "@/hooks/useExamsApi";
import { RemarkBox, nextRemark } from "@/components/exams/RemarkBox";
import type { ExamAttendanceStudentRow, ExamMarksCreateStudentRow, ExamPaperOverview } from "@/types/exams";
import { AttendanceByClass, MarksByClass } from "@/components/exams/ExamClassOverview";
import { usePermissions } from "@/hooks/usePermissions";
import { useExamFocus } from "@/contexts/ExamFocusContext";
import { ExamContextBar } from "@/components/exams/ExamContextBar";
import { usePageStep } from "@/lib/use-page-step";

function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: T.ink2 }}>
      <span style={{ width: 5, height: 5, borderRadius: "50%", background: T.purple, display: "inline-block" }} />
      {children}
    </div>
  );
}

const selectSx: React.CSSProperties = {
  height: 34, borderRadius: 8, border: `1px solid ${T.borderStrong}`,
  padding: "0 10px", fontSize: 12.5, color: T.ink1, background: "#fff", outline: "none",
};

const gradeTone = (g: string): Tone => (g.startsWith("A") ? "ok" : g.startsWith("B") ? "info" : g.startsWith("C") ? "warn" : "danger");

export default function ConductAndMarksPage() {
  const { data: criteria } = useExamAttendanceCriteria();
  const { can } = usePermissions();
  const { examTypeId: examId } = useExamFocus();
  const [step, setStep] = usePageStep(2);


  const examTitle = criteria?.exams.find((e) => e.id === examId)?.title ?? "";

  // ─── Step 1: attendance ───────────────────────────────────────────────────
  const [attSubjectId, setAttSubjectId] = useState<number | null>(null);
  const [attClassId, setAttClassId] = useState<number | null>(null);
  const [attSectionId, setAttSectionId] = useState<number | null>(null);
  const [attStudents, setAttStudents] = useState<ExamAttendanceStudentRow[]>([]);
  // Undefined/missing entries mean "not marked yet" — never assume Present, so a student
  // that's never been toggled can't slip through as a false attendance record.
  const [attMap, setAttMap] = useState<Record<number, "P" | "A" | undefined>>({});
  const [attSearching, setAttSearching] = useState(false);
  const [attSaving, setAttSaving] = useState(false);
  const [attError, setAttError] = useState<string | null>(null);
  const [attSaved, setAttSaved] = useState(false);

  const attSectionsForClass = useMemo(() => (criteria?.sections ?? []).filter((s) => s.class_id === attClassId), [criteria, attClassId]);

  useEffect(() => {
    if (!examId || !attSubjectId || !attClassId) { setAttStudents([]); return; }
    setAttSearching(true);
    setAttError(null);
    setAttSaved(false);
    searchExamAttendanceCreate({ exam: examId, subject: attSubjectId, class_id: attClassId, section: attSectionId ?? undefined })
      .then((res) => {
        setAttStudents(res.students);
        const map: Record<number, "P" | "A" | undefined> = {};
        res.students.forEach((s) => {
          // Only trust an explicit P/A already recorded for this student — anything else
          // (missing, null, empty string) stays unmarked rather than defaulting to Present.
          map[s.student_record_id] = s.attendance_type === "P" || s.attendance_type === "A" ? s.attendance_type : undefined;
        });
        setAttMap(map);
      })
      .catch((e) => { setAttStudents([]); setAttError(e instanceof Error ? e.message : "Failed to load roster."); })
      .finally(() => setAttSearching(false));
  }, [examId, attSubjectId, attClassId, attSectionId]);

  const presentCount = attStudents.filter((s) => attMap[s.student_record_id] === "P").length;
  const unmarkedCount = attStudents.filter((s) => attMap[s.student_record_id] !== "P" && attMap[s.student_record_id] !== "A").length;

  // Bulk default + individual exceptions, instead of tapping every student one by one —
  // still fully reversible per-row before Save, so it's a shortcut, not a forced default.
  const markAllPresent = () => {
    setAttMap((m) => {
      const next = { ...m };
      attStudents.forEach((s) => { next[s.student_record_id] = "P"; });
      return next;
    });
  };

  const handleSaveAttendance = async () => {
    if (!examId || !attSubjectId || !attClassId || unmarkedCount > 0) return;
    setAttSaving(true);
    setAttError(null);
    try {
      const attendance: Record<string, { student: number; attendance_type: "P" | "A" }> = {};
      attStudents.forEach((s) => {
        const marked = attMap[s.student_record_id];
        if (marked) attendance[String(s.student_record_id)] = { student: s.student, attendance_type: marked };
      });
      await storeExamAttendance({ exam_id: examId, subject_id: attSubjectId, class_id: attClassId, section_id: attSectionId, attendance });
      setAttSaved(true);
      refreshOverview();
    } catch (e) {
      setAttError(e instanceof Error ? e.message : "Failed to save attendance.");
    } finally {
      setAttSaving(false);
    }
  };

  // ─── Step 2: marks entry ──────────────────────────────────────────────────
  // Real backend (ExamMarksRegisterCreateSearchAPIView / StoreAPIView) — the
  // backend enforces its own real gates here: it 400s if exam-day attendance
  // hasn't been recorded yet for this subject, or if no Exam Setup exists for
  // this class/subject/exam, so both surface as plain messages instead of an
  // empty mock grid.
  const [marksSubjectId, setMarksSubjectId] = useState<number | null>(null);
  const [marksClassId, setMarksClassId] = useState<number | null>(null);
  const [marksSectionId, setMarksSectionId] = useState<number | null>(null);
  const marksSectionsForClass = useMemo(() => (criteria?.sections ?? []).filter((s) => s.class_id === marksClassId), [criteria, marksClassId]);

  const [marksComponents, setMarksComponents] = useState<{ id: number; exam_title: string; exam_mark: string }[]>([]);
  const [marksStudents, setMarksStudents] = useState<ExamMarksCreateStudentRow[]>([]);
  const [marksValues, setMarksValues] = useState<Record<number, Record<number, string>>>({});
  const [marksAbsent, setMarksAbsent] = useState<Record<number, boolean>>({});
  const [marksSearching, setMarksSearching] = useState(false);
  const [marksSaving, setMarksSaving] = useState(false);
  const [marksError, setMarksError] = useState<string | null>(null);
  const [marksSaved, setMarksSaved] = useState("");
  const [marksLocked, setMarksLocked] = useState(false);

  useEffect(() => {
    if (!examId || !marksSubjectId || !marksClassId) {
      setMarksStudents([]);
      setMarksComponents([]);
      return;
    }
    setMarksSearching(true);
    setMarksError(null);
    setMarksSaved("");
    setMarksLocked(false);
    searchExamMarksCreate({ exam: examId, subject: marksSubjectId, class_id: marksClassId, section: marksSectionId ?? undefined })
      .then((res) => {
        setMarksStudents(res.students);
        setMarksLocked(res.is_locked);
        setMarksComponents(res.marks_entry_form);
        const values: Record<number, Record<number, string>> = {};
        const absent: Record<number, boolean> = {};
        res.students.forEach((s) => {
          values[s.student_record_id] = {};
          res.marks_entry_form.forEach((c) => { values[s.student_record_id][c.id] = s.marks[String(c.id)] ?? ""; });
          absent[s.student_record_id] = s.is_absent;
        });
        setMarksValues(values);
        setMarksAbsent(absent);
      })
      .catch((e) => {
        setMarksStudents([]);
        setMarksComponents([]);
        // Non-OK responses reach here as a plain Error from lib/api-auth (not ExamsApiError);
        // both carry the backend's gate message (attendance not taken / setup not done).
        setMarksError(e instanceof Error ? e.message : "Failed to load marks entry roster.");
      })
      .finally(() => setMarksSearching(false));
  }, [examId, marksSubjectId, marksClassId, marksSectionId]);

  const isOverMax = (recordId: number, componentId: number, maxMark: string) =>
    Number(marksValues[recordId]?.[componentId] ?? 0) > Number(maxMark);
  const hasOverMaxEntry = marksStudents.some((s) => marksComponents.some((c) => isOverMax(s.student_record_id, c.id, c.exam_mark)));

  const handleSaveMarksEntry = async () => {
    if (!examId || !marksSubjectId || !marksClassId || marksStudents.length === 0) return;
    setMarksSaving(true);
    setMarksError(null);
    try {
      const markStore: Record<string, ExamMarksStoreRow> = {};
      marksStudents.forEach((s) => {
        const recordId = s.student_record_id;
        const marks: Record<string, string> = {};
        marksComponents.forEach((c) => { marks[String(c.id)] = marksValues[recordId]?.[c.id] ?? ""; }); // empty stays empty: it is not a zero
        markStore[String(recordId)] = {
          student: s.student,
          section: s.section,
          marks,
          teacher_remarks: s.teacher_remarks,
          absent_students: marksAbsent[recordId] ? [recordId] : [],
        };
      });
      const done = await storeExamMarks({ exam_id: examId, class_id: marksClassId, section_id: marksSectionId, subject_id: marksSubjectId, markStore });
      setMarksSaved([
        `Marks saved for ${done.saved} student(s).`,
        done.partly_entered ? `${done.partly_entered} of them still miss a part.` : "",
        done.not_entered ? `${done.not_entered} have no marks yet.` : "",
      ].filter(Boolean).join(" "));
      refreshOverview();
    } catch (e) {
      setMarksError(e instanceof Error ? e.message : "Failed to save marks.");
    } finally {
      setMarksSaving(false);
    }
  };

  const setRemark = (recordId: number, text: string) =>
    setMarksStudents((all) => all.map((s) => (s.student_record_id === recordId ? { ...s, teacher_remarks: text } : s)));

  const askRemarks = async (students: ExamMarksCreateStudentRow[]) => {
    if (!examId || !marksSubjectId || !marksClassId) return {} as Record<string, string[]>;
    return (await suggestExamRemarks({
      exam: examId, subject: marksSubjectId, class_id: marksClassId, section: marksSectionId ?? undefined,
      students: students.map((s) => ({
        student: s.student, marks: Object.fromEntries(Object.entries(marksValues[s.student_record_id] ?? {})), absent: !!marksAbsent[s.student_record_id],
      })),
    })).remarks;
  };

  /** Fills the empty boxes only: a remark somebody wrote stays as it is. */
  const writeAllRemarks = async () => {
    setMarksError(null);
    try {
      const ready = await askRemarks(marksStudents);
      const empty = marksStudents.filter((s) => !s.teacher_remarks.trim() && ready[s.student]?.length).map((s) => s.student);
      setMarksStudents((all) => all.map((s) => (empty.includes(s.student) && !s.teacher_remarks.trim() ? { ...s, teacher_remarks: nextRemark(ready[s.student], "") ?? "" } : s)));
      setMarksSaved(empty.length ? `${empty.length} remark(s) written. Read them, change what you like, then press Save marks.` : "Every child with a mark already has a remark.");
    } catch (e) {
      setMarksError(e instanceof Error ? e.message : "The remarks could not be written.");
    }
  };

  const handleUnlock = async () => {
    if (!examId || !marksSubjectId || !marksClassId) return;
    setMarksError(null);
    try {
      await unlockExamMarks({ exam: examId, subject: marksSubjectId, class_id: marksClassId, section: marksSectionId ?? undefined });
      setMarksLocked(false);
      setMarksSaved("The teacher can change these marks again.");
    } catch (e) {
      setMarksError(e instanceof Error ? e.message : "The marks could not be given back.");
    }
  };

  // ─── Bulk entry: CSV export/import + spreadsheet-style Enter navigation ────
  // Export/import round-trip through the same column shape (roll_no + one
  // column per mark component) so a teacher can fill marks in a spreadsheet
  // offline and bring them back in — nothing here bypasses the real Save
  // above, it only pre-fills the same grid state that button already sends.
  const [csvError, setCsvError] = useState<string | null>(null);

  const handleExportMarksCsv = () => {
    saveCsv(`marks-entry-${marksSubjectId ?? "export"}.csv`, marksSheet(marksStudents, marksComponents, marksValues, marksAbsent));
  };

  const handleImportMarksCsv = async (file: File) => {
    setCsvError(null);
    setMarksSaved("");
    try {
      const read = readMarksCsv(await file.text(), marksStudents, marksComponents);
      setMarksValues((prev) => {
        const next = { ...prev };
        Object.entries(read.marks).forEach(([id, marks]) => { next[Number(id)] = { ...next[Number(id)], ...marks }; });
        return next;
      });
      setMarksAbsent((prev) => ({ ...prev, ...read.absent }));
      if (read.students) setMarksSaved(`${read.students} student(s) filled in from the file. Check them, then press Save marks.`);
      if (read.problems.length) {
        const more = read.problems.length > 5 ? ` And ${read.problems.length - 5} more.` : "";
        setCsvError(`Not used: ${read.problems.slice(0, 5).join(" ")}${more}`);
      }
    } catch (e) {
      setCsvError(e instanceof Error ? e.message : "The file could not be read.");
    }
  };

  // Enter moves down the same column (spreadsheet convention) instead of
  // submitting or doing nothing — Tab still moves across via native browser order.
  const handleMarkKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, rowIndex: number, componentId: number) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const nextRow = marksStudents[rowIndex + 1];
    if (!nextRow) return;
    document.getElementById(`mark-${nextRow.student_record_id}-${componentId}`)?.focus();
  };

  // ─── Step 2: marks progress monitor + cross-check matrix ─────────────────
  const { data: overview, loading: overviewLoading, error: overviewError, refetch: refetchOverview } = useExamOverview(examId);
  const sections = useMemo(() => overview?.sections ?? [], [overview]);
  const totals = useMemo(() => {
    const papers = sections.flatMap((one) => one.papers);
    const entered = papers.reduce((sum, paper) => sum + paper.entered, 0);
    const expected = papers.reduce((sum, paper) => sum + paper.total, 0);
    return { entered, expected, percent: expected ? Math.floor((entered * 100) / expected) : 0 };
  }, [sections]);

  const [matrixKey, setMatrixKey] = useState<string>("");
  const matrixScope = sections.find((one) => `${one.class_id}-${one.section_id}` === matrixKey) ?? sections[0] ?? null;
  const { data: sheet, loading: sheetLoading, refetch: refetchSheet } = useExamSectionSheet(examId, matrixScope?.class_id ?? null, matrixScope?.section_id ?? null);
  const sheetSubjects = (sheet?.papers ?? []).filter((paper) => paper.status !== "no_setup");
  const refreshOverview = () => { void refetchOverview(); void refetchSheet(); };

  // A class opened from the lists below fills the form above, so the page goes back up to it.
  const formTop = useRef<HTMLDivElement>(null);
  const goToForm = () => formTop.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  const openRollCall = (paper: ExamPaperOverview) => {
    setAttSubjectId(paper.subject_id); setAttClassId(paper.class_id); setAttSectionId(paper.section_id);
    goToForm();
  };
  const openMarks = (paper: ExamPaperOverview) => {
    setMarksSubjectId(paper.subject_id); setMarksClassId(paper.class_id); setMarksSectionId(paper.section_id);
    goToForm();
  };

  return (
    <div className="erp-page">
      <div className="erp-frame">
        <ErpTitle title="Exam Marks" sub={<>{examTitle || "Loading…"} · Each teacher marks attendance and enters marks for their subject. See who is done and who needs a reminder.</>}
/>

        <ExamContextBar
          options={criteria?.exams ?? []}
          current={step === 1 ? "roll" : "marks"}
        />

        <div ref={formTop} style={{ marginBottom: 16, scrollMarginTop: 80 }}>
          <div className="erp-tabs" role="tablist" aria-label="Conduct and marks">
            {["Exam-day attendance", "Marks entry"].map((words, i) => <button key={words} type="button" role="tab" className="erp-tab" aria-selected={step === i + 1} onClick={() => setStep(i + 1)}>{words}</button>)}
          </div>
        </div>

        {step === 1 ? (
          <>
            <div style={{ background: "#fff", border: `1px solid ${T.border}`, borderRadius: 14, padding: 16, marginBottom: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, fontWeight: 700, color: T.ink1, marginBottom: 10 }}>
                <UserCheck size={15} color={T.purple} strokeWidth={2} /> Exam-day attendance
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                <select style={selectSx} value={attSubjectId ?? ""} onChange={(e) => setAttSubjectId(Number(e.target.value) || null)}>
                  <option value="">Select subject</option>
                  {(criteria?.subjects ?? []).map((s) => <option key={s.id} value={s.id}>{s.subject_name}</option>)}
                </select>
                <select style={selectSx} value={attClassId ?? ""} onChange={(e) => { setAttClassId(Number(e.target.value) || null); setAttSectionId(null); }}>
                  <option value="">Select class</option>
                  {(criteria?.classes ?? []).map((c) => <option key={c.id} value={c.id}>{c.class_name}</option>)}
                </select>
                <select style={selectSx} value={attSectionId ?? ""} onChange={(e) => setAttSectionId(Number(e.target.value) || null)}>
                  <option value="">All sections</option>
                  {attSectionsForClass.map((s) => <option key={s.id} value={s.id}>{s.section_name}</option>)}
                </select>
              </div>
            </div>

            {attError && (
              <div style={{ background: T.dangerSoft, color: T.danger, borderRadius: 10, padding: "10px 14px", fontSize: 12.5, fontWeight: 600, marginBottom: 12 }}>{attError}</div>
            )}
            {attSaved && (
              <div style={{ background: T.okSoft, color: T.ok, borderRadius: 10, padding: "10px 14px", fontSize: 12.5, fontWeight: 600, marginBottom: 12 }}>Attendance saved.</div>
            )}

            {attSearching && <div style={{ fontSize: 12.5, color: T.ink3, marginBottom: 12 }}>Loading roster…</div>}

            {!attSearching && attStudents.length > 0 && (
              <div style={{ background: "#fff", border: `1px solid ${T.border}`, borderRadius: 14, padding: 16 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10, gap: 10, flexWrap: "wrap" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <Badge tone="ok">{presentCount}/{attStudents.length} present</Badge>
                    {unmarkedCount > 0 && <Badge tone="warn">{unmarkedCount} not marked</Badge>}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <button
                      type="button" onClick={markAllPresent}
                      title="Sets every student to Present — mark individual exceptions afterward."
                      style={{
                        height: 34, padding: "0 12px", borderRadius: 8, border: `1px solid ${T.borderStrong}`, background: "#fff", color: T.ink1,
                        fontSize: 12.5, fontWeight: 600, cursor: "pointer",
                      }}
                    >
                      Mark all present
                    </button>
                    <button
                      type="button" onClick={handleSaveAttendance} disabled={attSaving || unmarkedCount > 0}
                      title={unmarkedCount > 0 ? "Mark every student Present or Absent before saving." : undefined}
                      style={{
                        height: 34, padding: "0 14px", borderRadius: 8, border: `1px solid ${T.purple}`, background: T.purple, color: "#fff",
                        fontSize: 12.5, fontWeight: 700, cursor: attSaving || unmarkedCount > 0 ? "not-allowed" : "pointer", opacity: attSaving || unmarkedCount > 0 ? 0.6 : 1,
                      }}
                    >
                      {attSaving ? "Saving…" : "Save attendance"}
                    </button>
                  </div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "70px 1fr 180px", gap: 8, fontSize: 10, fontWeight: 700, color: T.ink3, textTransform: "uppercase", letterSpacing: "0.04em", padding: "0 4px 6px" }}>
                  <span>Roll</span><span>Student</span><span>Attendance</span>
                </div>
                {attStudents.map((s) => {
                  const current = attMap[s.student_record_id];
                  return (
                    <div key={s.student_record_id} style={{ display: "grid", gridTemplateColumns: "70px 1fr 180px", gap: 8, padding: "6px 4px", fontSize: 12.5, color: T.ink1, borderTop: `1px solid ${T.border}`, alignItems: "center" }}>
                      <span style={{ fontFamily: "monospace" }}>{s.roll_no}</span>
                      <span>{s.first_name} {s.last_name}</span>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => setAttMap((m) => ({ ...m, [s.student_record_id]: "P" }))}
                          style={{
                            height: 26, padding: "0 10px", borderRadius: 999, fontSize: 11, fontWeight: 700, cursor: "pointer",
                            border: `1px solid ${current === "P" ? T.ok : T.borderStrong}`,
                            background: current === "P" ? T.okSoft : "#fff",
                            color: current === "P" ? T.ok : T.ink3,
                          }}
                        >
                          Present
                        </button>
                        <button
                          type="button"
                          onClick={() => setAttMap((m) => ({ ...m, [s.student_record_id]: "A" }))}
                          style={{
                            height: 26, padding: "0 10px", borderRadius: 999, fontSize: 11, fontWeight: 700, cursor: "pointer",
                            border: `1px solid ${current === "A" ? T.danger : T.borderStrong}`,
                            background: current === "A" ? T.dangerSoft : "#fff",
                            color: current === "A" ? T.danger : T.ink3,
                          }}
                        >
                          Absent
                        </button>
                        {!current && <span style={{ fontSize: 10.5, color: T.ink3, alignSelf: "center" }}>Not marked</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div style={{ background: "#fff", border: `1px solid ${T.border}`, borderRadius: 14, padding: 16, marginTop: attStudents.length ? 16 : 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, fontWeight: 700, color: T.ink1, marginBottom: 10 }}>
                <UserCheck size={15} color={T.purple} strokeWidth={2} /> Roll calls by class
              </div>
              {overviewError ? <div style={{ fontSize: 12.5, color: T.danger, fontWeight: 600 }}>The list could not be loaded. Please refresh the page.</div>
                : overviewLoading && !overview ? <div style={{ fontSize: 12.5, color: T.ink3 }}>Loading…</div>
                  : <AttendanceByClass sections={sections} onOpen={openRollCall} />}
            </div>
          </>
        ) : (
          <>
            <div style={{ background: "#fff", border: `1px solid ${T.border}`, borderRadius: 14, padding: 16, marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, fontWeight: 700, color: T.ink1, marginBottom: 10 }}>
                <CheckSquare size={15} color={T.purple} strokeWidth={2} /> Marks entry
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                <select style={selectSx} value={marksSubjectId ?? ""} onChange={(e) => setMarksSubjectId(Number(e.target.value) || null)}>
                  <option value="">Select subject</option>
                  {(criteria?.subjects ?? []).map((s) => <option key={s.id} value={s.id}>{s.subject_name}</option>)}
                </select>
                <select style={selectSx} value={marksClassId ?? ""} onChange={(e) => { setMarksClassId(Number(e.target.value) || null); setMarksSectionId(null); }}>
                  <option value="">Select class</option>
                  {(criteria?.classes ?? []).map((c) => <option key={c.id} value={c.id}>{c.class_name}</option>)}
                </select>
                <select style={selectSx} value={marksSectionId ?? ""} onChange={(e) => setMarksSectionId(Number(e.target.value) || null)}>
                  <option value="">All sections</option>
                  {marksSectionsForClass.map((s) => <option key={s.id} value={s.id}>{s.section_name}</option>)}
                </select>
              </div>
            </div>

            {marksError && (
              <div style={{ background: T.dangerSoft, color: T.danger, borderRadius: 10, padding: "10px 14px", fontSize: 12.5, fontWeight: 600, marginBottom: 12 }}>{marksError}</div>
            )}
            {csvError && (
              <div style={{ background: T.dangerSoft, color: T.danger, borderRadius: 10, padding: "10px 14px", fontSize: 12.5, fontWeight: 600, marginBottom: 12 }}>{csvError}</div>
            )}
            {marksSaved && (
              <div style={{ background: T.okSoft, color: T.ok, borderRadius: 10, padding: "10px 14px", fontSize: 12.5, fontWeight: 600, marginBottom: 12 }}>{marksSaved}</div>
            )}
            {marksSearching && <div style={{ fontSize: 12.5, color: T.ink3, marginBottom: 16 }}>Loading roster…</div>}

            {!marksSearching && marksLocked && (
              <div style={{ background: T.warnSoft, color: T.warn, borderRadius: 10, padding: "10px 14px", fontSize: 12.5, fontWeight: 600, marginBottom: 12, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                The teacher has handed in these marks and can no longer change them. You can still correct them here.
                <button
                  type="button" onClick={() => void handleUnlock()}
                  style={{ height: 30, padding: "0 12px", borderRadius: 8, border: `1px solid ${T.borderStrong}`, background: "#fff", color: T.ink1, fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                >
                  Give back to the teacher
                </button>
              </div>
            )}
            {!marksSearching && marksStudents.length > 0 && (
              <div style={{ background: "#fff", border: `1px solid ${T.border}`, borderRadius: 14, padding: 16, marginBottom: 16, overflowX: "auto" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10, gap: 10, flexWrap: "wrap" }}>
                  <Badge tone="neutral">{marksStudents.length} student{marksStudents.length === 1 ? "" : "s"}</Badge>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                    {hasOverMaxEntry && <span style={{ fontSize: 12, fontWeight: 600, color: T.danger }}>A mark exceeds its component&apos;s full mark.</span>}
                    <button
                      type="button" onClick={handleExportMarksCsv}
                      title="Download the current grid as a CSV to edit in a spreadsheet"
                      style={{ height: 34, padding: "0 12px", borderRadius: 8, border: `1px solid ${T.borderStrong}`, background: "#fff", color: T.ink1, fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}
                    >
                      Export CSV
                    </button>
                    <label
                      title="Fill in the exported file and bring it back. Write AB for an absent student."
                      style={{ height: 34, padding: "0 12px", borderRadius: 8, border: `1px solid ${T.borderStrong}`, background: "#fff", color: T.ink1, fontSize: 12.5, fontWeight: 600, cursor: "pointer", display: "inline-flex", alignItems: "center" }}
                    >
                      Import CSV
                      <input
                        type="file" accept=".csv,text/csv" style={{ display: "none" }}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleImportMarksCsv(file);
                          e.target.value = "";
                        }}
                      />
                    </label>
                    <button
                      type="button" onClick={() => void writeAllRemarks()}
                      title="Writes a remark for every child who has a mark and no remark yet"
                      style={{ height: 34, padding: "0 12px", borderRadius: 8, border: `1px solid ${T.borderStrong}`, background: "#fff", color: T.purple, fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}
                    >
                      Smart remarks for all
                    </button>
                    <button
                      type="button" onClick={() => void handleSaveMarksEntry()} disabled={marksSaving || hasOverMaxEntry}
                      style={{
                        height: 34, padding: "0 14px", borderRadius: 8, border: `1px solid ${T.purple}`, background: T.purple, color: "#fff",
                        fontSize: 12.5, fontWeight: 700, cursor: marksSaving || hasOverMaxEntry ? "not-allowed" : "pointer", opacity: marksSaving || hasOverMaxEntry ? 0.6 : 1,
                      }}
                    >
                      {marksSaving ? "Saving…" : "Save marks"}
                    </button>
                  </div>
                </div>
                <div style={{ minWidth: 680 + marksComponents.length * 100 }}>
                  <div style={{ display: "grid", gridTemplateColumns: `60px 1.3fr repeat(${marksComponents.length}, 100px) 90px minmax(240px, 1.4fr)`, gap: 8, fontSize: 10, fontWeight: 700, color: T.ink3, textTransform: "uppercase", letterSpacing: "0.04em", padding: "0 4px 6px" }}>
                    <span>Roll</span><span>Student</span>
                    {marksComponents.map((c) => <span key={c.id}>{c.exam_title} /{c.exam_mark}</span>)}
                    <span>Absent</span><span>Remark</span>
                  </div>
                  {marksStudents.map((s, rowIndex) => {
                    const absent = !!marksAbsent[s.student_record_id];
                    return (
                      <div
                        key={s.student_record_id}
                        style={{ display: "grid", gridTemplateColumns: `60px 1.3fr repeat(${marksComponents.length}, 100px) 90px minmax(240px, 1.4fr)`, gap: 8, padding: "6px 4px", fontSize: 12.5, color: T.ink1, borderTop: `1px solid ${T.border}`, alignItems: "center", opacity: absent ? 0.55 : 1 }}
                      >
                        <span style={{ fontFamily: "monospace" }}>{s.roll_no}</span>
                        <span>{s.first_name} {s.last_name}</span>
                        {marksComponents.map((c) => {
                          const overMax = isOverMax(s.student_record_id, c.id, c.exam_mark);
                          return (
                            <input
                              key={c.id}
                              id={`mark-${s.student_record_id}-${c.id}`}
                              type="number" min={0} max={c.exam_mark} step="any" placeholder="–" aria-label={`${c.exam_title} for ${s.first_name} ${s.last_name}`} disabled={absent}
                              value={marksValues[s.student_record_id]?.[c.id] ?? ""}
                              onChange={(e) => setMarksValues((m) => ({ ...m, [s.student_record_id]: { ...m[s.student_record_id], [c.id]: e.target.value } }))}
                              onKeyDown={(e) => handleMarkKeyDown(e, rowIndex, c.id)}
                              style={{ height: 30, borderRadius: 7, border: `1px solid ${overMax ? T.danger : T.borderStrong}`, padding: "0 8px", fontSize: 12.5, color: T.ink1, width: "100%" }}
                            />
                          );
                        })}
                        <button
                          type="button"
                          onClick={() => setMarksAbsent((m) => ({ ...m, [s.student_record_id]: !absent }))}
                          style={{
                            height: 26, padding: "0 10px", borderRadius: 999, fontSize: 11, fontWeight: 700, cursor: "pointer",
                            border: `1px solid ${absent ? T.danger : T.borderStrong}`, background: absent ? T.dangerSoft : "#fff", color: absent ? T.danger : T.ink3,
                          }}
                        >
                          {absent ? "Absent" : "Present"}
                        </button>
                        <RemarkBox
                          name={`${s.first_name} ${s.last_name}`.trim()} value={s.teacher_remarks}
                          onChange={(text) => setRemark(s.student_record_id, text)}
                          ask={async () => (await askRemarks([s]))[s.student]}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            {!marksSearching && marksSubjectId && marksClassId && marksStudents.length === 0 && !marksError && (
              <div style={{ fontSize: 13, color: T.danger, background: T.dangerSoft, padding: "12px 16px", borderRadius: 8, display: "flex", alignItems: "center", gap: 8, fontWeight: 600, marginBottom: 16 }}>
                <AlertTriangle size={16} /> No students found for this subject/class/section. Please check if they are assigned.
              </div>
            )}

            {totals.expected > 0 && (
              <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16 }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: T.ink1, whiteSpace: "nowrap" }}>{totals.entered} / {totals.expected} entered</span>
                <div style={{ flex: 1 }}><ProgressBar value={totals.percent} /></div>
                <span style={{ fontSize: 13, fontWeight: 700, color: T.purple }}>{totals.percent}%</span>
              </div>
            )}

            <div style={{ background: "#fff", border: `1px solid ${T.border}`, borderRadius: 14, padding: 16, marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, fontWeight: 700, color: T.ink1, marginBottom: 10 }}>
                <ClipboardList size={15} color={T.purple} strokeWidth={2} /> Marks by class
              </div>
              {overviewError ? <div style={{ fontSize: 12.5, color: T.danger, fontWeight: 600 }}>The list could not be loaded. Please refresh the page.</div>
                : overviewLoading && !overview ? <div style={{ fontSize: 12.5, color: T.ink3 }}>Loading…</div>
                  : <MarksByClass examId={examId} sections={sections} canRemind={can("examination.marks_register.add")} onOpen={openMarks} />}
            </div>

            <div style={{ background: "#fff", border: `1px solid ${T.border}`, borderRadius: 14, padding: 16, marginBottom: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, fontWeight: 700, color: T.ink1, marginBottom: 10 }}>
                <CheckSquare size={15} color={T.purple} strokeWidth={2} /> Cross-check scores entered
              </div>
              <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                <select style={selectSx} aria-label="Class to cross-check" value={matrixScope ? `${matrixScope.class_id}-${matrixScope.section_id}` : ""} onChange={(e) => setMatrixKey(e.target.value)}>
                  {sections.map((one) => (
                    <option key={`${one.class_id}-${one.section_id}`} value={`${one.class_id}-${one.section_id}`}>{one.class_name}-{one.section_name}</option>
                  ))}
                </select>
              </div>

              {sheetLoading && !sheet && <div style={{ fontSize: 12.5, color: T.ink3 }}>Loading…</div>}
              {sheet && matrixScope && sheet.rows.some((row) => row.percent !== null || Object.values(row.cells).some((cell) => cell.absent || cell.partly)) ? (
                <Accordion title={`${matrixScope.class_name}-${matrixScope.section_name}`} right={<Badge tone="neutral">{sheet.rows.length} students</Badge>} defaultOpen>
                  <div style={{ overflowX: "auto", opacity: sheetLoading ? 0.6 : 1 }}>
                    <div style={{ display: "grid", gridTemplateColumns: `60px minmax(150px, 1.3fr) repeat(${sheetSubjects.length}, minmax(84px, 1fr)) 84px`, gap: 6, fontSize: 10, fontWeight: 700, color: T.ink3, textTransform: "uppercase", letterSpacing: "0.03em", padding: "0 4px 6px", minWidth: 300 + sheetSubjects.length * 90 }}>
                      <span>Roll</span><span>Student</span>
                      {sheetSubjects.map((s) => <span key={s.subject_id}>{s.subject_name}</span>)}
                      <span>Overall</span>
                    </div>
                    {sheet.rows.map((row) => (
                      <div key={row.student_id} style={{ display: "grid", gridTemplateColumns: `60px minmax(150px, 1.3fr) repeat(${sheetSubjects.length}, minmax(84px, 1fr)) 84px`, gap: 6, padding: "6px 4px", fontSize: 12, color: T.ink1, borderTop: `1px solid ${T.border}`, alignItems: "center", minWidth: 300 + sheetSubjects.length * 90 }}>
                        <span style={{ fontFamily: "monospace", fontSize: 11 }}>{row.roll_no}</span>
                        <span>{row.name}</span>
                        {sheetSubjects.map((s) => {
                          const cell = row.cells[s.subject_id];
                          if (cell.absent) return <span key={s.subject_id} style={{ color: T.danger, fontWeight: 600, fontSize: 11 }}>Absent</span>;
                          if (cell.marks === null) return <span key={s.subject_id} style={{ color: T.ink3 }}>–</span>;
                          if (cell.partly) return <span key={s.subject_id} style={{ color: T.warn, fontWeight: 600, fontSize: 11 }}>{cell.marks}, not complete</span>;
                          return <span key={s.subject_id} style={{ display: "flex", alignItems: "center", gap: 6 }}>{cell.marks}{cell.grade && <Badge tone={gradeTone(cell.grade)}>{cell.grade}</Badge>}</span>;
                        })}
                        <span style={{ fontWeight: 700 }}>{row.percent === null ? "–" : `${row.percent}%`}</span>
                      </div>
                    ))}
                  </div>
                </Accordion>
              ) : !sheetLoading && matrixScope && (
                <div style={{ fontSize: 13, color: T.ink2, background: T.hoverSoft, padding: "12px 16px", margin: "16px 0", borderRadius: 8, display: "flex", alignItems: "center", gap: 8, fontWeight: 600 }}>
                  <AlertTriangle size={16} /> No marks entered yet for {matrixScope.class_name}-{matrixScope.section_name}.
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
