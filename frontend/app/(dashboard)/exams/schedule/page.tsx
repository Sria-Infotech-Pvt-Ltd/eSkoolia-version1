"use client";
import { ErpTitle } from "@/components/common/ErpPage";
/**
 * Examination › Schedule & Logistics — "every cycle" group: Timetable →
 * Admit Cards → Seat Plan. Wired to the real backend (apps/exams/views.py)
 * via hooks/useExamsApi.ts. Clashes and their suggestions come from the server
 * (apps/exams/clashes.py), which checks every other exam at that time; a
 * suggestion is worked out again before it is carried out.
 * Palette from lib/examTheme.ts.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Calendar, Plus, AlertTriangle, CreditCard, Check, X, Pencil, Trash2, Search, Download, Laptop2, Wand2,
} from "lucide-react";
import { downloadAdmitCards } from "@/lib/admit-card-pdf";
import { formatDate, formatDay } from "@/lib/exam-days";
import { usePermissions } from "@/hooks/usePermissions";
import { examTheme as T } from "@/lib/examTheme";
import {
  cancelPublishOnlineExam,
  createExamRoutine,
  createOnlineExam,
  deleteExamRoutine,
  deleteOnlineExam,
  ExamsApiError,
  generateAdmitCard,
  makeAllAdmitCards,
  publishOnlineExam,
  saveAdmitCardSetting,
  saveSeatPlanSetting,
  searchAdmitCard,
  settleExamClashes,
  updateExamRoutine,
  updateOnlineExam,
  useAdmitCardIndex,
  useAdmitCardSetting,
  useDraftStart,
  useExamDays,
  useExamRoutines,
  useExamScheduleCriteria,
  useExamSetupSubjectsByClass,
  useOnlineExamIndex,
  useSeatPlanSetting,
} from "@/hooks/useExamsApi";
import type { AdmitCardSetting, ExamClash, ExamPaperDay, ExamPlanStudentRecord, ExamRoutineRow, OnlineExamRow, SeatPlanSetting } from "@/types/exams";
import { useExamFocus } from "@/contexts/ExamFocusContext";
import { DraftTimetable } from "@/components/exams/DraftTimetable";
import { ExamContextBar } from "@/components/exams/ExamContextBar";
import { ExamSeating } from "@/components/exams/ExamSeating";
import { usePageStep } from "@/lib/use-page-step";

const STEPS = [
  { id: 1, label: "Timetable" },
  { id: 2, label: "Admit Cards" },
  { id: 3, label: "Seating" },
  { id: 4, label: "Online Exam Setup" },
];

function todayIso() {
  // toISOString() reads UTC, not the browser's local calendar day — east of UTC,
  // before local time catches up to UTC's date rollover, that silently returns
  // yesterday's date and the timetable opens on the wrong day. Build the local
  // date string by hand instead.
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatTime(value: string) {
  return value ? value.slice(0, 5) : "";
}

function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: T.ink2 }}>
      <span style={{ width: 5, height: 5, borderRadius: "50%", background: T.purple, display: "inline-block" }} />
      {children}
    </div>
  );
}

function Chip({ label, checked, onToggle }: { label: string; checked: boolean; onToggle: () => void }) {
  return (
    <button
      type="button" onClick={onToggle}
      style={{
        display: "flex", alignItems: "center", gap: 6, height: 32, padding: "0 12px",
        borderRadius: 999, fontSize: 12.5, fontWeight: 600, cursor: "pointer",
        border: `1px solid ${checked ? T.purple : T.borderStrong}`,
        background: checked ? T.purpleSoft : "#fff",
        color: checked ? T.purple : T.ink2,
      }}
    >
      <span style={{
        width: 14, height: 14, borderRadius: 4, border: `1.5px solid ${checked ? T.purple : T.borderStrong}`,
        background: checked ? T.purple : "#fff", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
      }}>
        {checked && <Check size={10} color="#fff" strokeWidth={3} />}
      </span>
      {label}
    </button>
  );
}

const selectSx: React.CSSProperties = {
  height: 36, borderRadius: 8, border: `1px solid ${T.borderStrong}`,
  padding: "0 10px", fontSize: 12.5, color: T.ink1, background: "#fff", outline: "none",
};

export default function ScheduleLogisticsPage() {
  const [step, setStep] = usePageStep(STEPS.length);
  const askedDay = useSearchParams()?.get("date") ?? "";

  const { data: criteria } = useExamScheduleCriteria();
  const { examTypeId, hydrated: examFocusHydrated } = useExamFocus();
  const { data: draftStart } = useDraftStart(examTypeId);
  // Only the classes that write this exam; all of them while it is not set up
  const classes = useMemo(() => {
    const all = criteria?.classes ?? [];
    const writing = new Set(draftStart?.exam === examTypeId ? draftStart?.classes.map((one) => one.id) : []);
    return writing.size ? all.filter((one) => writing.has(one.id)) : all;
  }, [criteria, draftStart, examTypeId]);
  const [classId, setClassId] = useState<number | null>(null);
  const [sectionId, setSectionId] = useState<number | null>(null);
  const [date, setDate] = useState(todayIso());

  useEffect(() => {
    if (!criteria || !examFocusHydrated) return;
    if (classes.length && !classes.some((one) => one.id === classId)) setClassId(classes[0].id);
  }, [criteria, examFocusHydrated, classes, classId]);

  const sectionsForClass = useMemo(() => (criteria?.sections ?? []).filter((s) => s.class_id === classId), [criteria, classId]);
  useEffect(() => {
    if (!sectionsForClass.length) { setSectionId(null); return; }
    if (!sectionsForClass.some((s) => s.id === sectionId)) setSectionId(sectionsForClass[0].id);
  }, [sectionsForClass, sectionId]);

  const { data: routines, loading: routinesLoading, refetch: refetchRoutines } = useExamRoutines({
    date, exam_type_id: examTypeId ?? undefined,
  });
  const [routineSearch, setRoutineSearch] = useState("");
  // Separate from classId/sectionId above: those two seed the "new slot" /
  // Admit Card / Seat Plan defaults and always need one concrete class+section
  // (no "All" option makes sense there). The timetable itself should default to
  // showing the whole day, so it gets its own optional filter instead of reusing
  // that shared pair — that reuse is what made the shared pickers look like
  // timetable filters that silently did nothing.
  const [timetableClassFilter, setTimetableClassFilter] = useState<number | null>(null);
  const [timetableSectionFilter, setTimetableSectionFilter] = useState<number | null>(null);
  const timetableSectionOptions = useMemo(
    () => (criteria?.sections ?? []).filter((s) => s.class_id === timetableClassFilter),
    [criteria, timetableClassFilter],
  );
  useEffect(() => {
    if (timetableSectionFilter && !timetableSectionOptions.some((s) => s.id === timetableSectionFilter)) {
      setTimetableSectionFilter(null);
    }
  }, [timetableSectionOptions, timetableSectionFilter]);

  const allRows = useMemo(() => routines ?? [], [routines]);
  const rows = useMemo(() => {
    const q = routineSearch.trim().toLowerCase();
    return allRows.filter((r) => {
      if (timetableClassFilter && r.class_id !== timetableClassFilter) return false;
      if (timetableSectionFilter && r.section_id !== timetableSectionFilter) return false;
      if (!q) return true;
      return [r.subject, r.class_name, r.section, r.room, r.teacher].some((field) => (field || "").toLowerCase().includes(q));
    });
  }, [allRows, routineSearch, timetableClassFilter, timetableSectionFilter]);
  const { can } = usePermissions();
  const mayChange = can("examination.exam_schedule.edit");
  const { data: examDays, refetch: refetchDays } = useExamDays(examTypeId);
  const clashes = useMemo(() => examDays?.clashes ?? [], [examDays]);
  const days = useMemo(() => examDays?.days ?? [], [examDays]);
  const conflictedIds = useMemo(() => new Set(clashes.flatMap((one) => one.exams)), [clashes]);
  const refreshTimetable = async () => { await Promise.all([refetchRoutines(), refetchDays()]); };

  // Each exam opens on its next day, or on its first one when it is over.
  const openedExam = useRef<number | null>(null);
  useEffect(() => {
    if (!examTypeId || examDays?.exam !== examTypeId || openedExam.current === examTypeId) return;
    openedExam.current = examTypeId;
    if (days.some((day) => day.date === askedDay)) { setDate(askedDay); return; }
    if (!days.length || days.some((day) => day.date === date)) return;
    setDate((days.find((day) => day.date >= todayIso()) ?? days[0]).date);
  }, [examTypeId, examDays, days, date, askedDay]);
  // Another day opened from the Command Center while this page is already on the exam
  useEffect(() => { if (askedDay) setDate(askedDay); }, [askedDay]);
  const [drafting, setDrafting] = useState(false);
  useEffect(() => setDrafting(false), [examTypeId]);
  const nothingPlanned = examDays?.exam === examTypeId && !days.length;

  const [settling, setSettling] = useState<string | null>(null);
  const [settled, setSettled] = useState<{ ok: boolean; lines: string[] } | null>(null);
  const settle = async (key: string, payload: Parameters<typeof settleExamClashes>[0]) => {
    setSettling(key);
    setSettled(null);
    try {
      const { done } = await settleExamClashes(payload);
      setSettled({ ok: true, lines: done });
    } catch (e) {
      setSettled({ ok: false, lines: [e instanceof ExamsApiError ? e.message : "Nothing was changed. Please try again."] });
    } finally {
      setSettling(null);
      await refreshTimetable();
    }
  };
  const [slotToEdit, setSlotToEdit] = useState<number | null>(null);
  const editClash = (clash: ExamClash) => { setDate(clash.exam_date); setSlotToEdit(clash.exams[1]); };

  const [formOpen, setFormOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<ExamRoutineRow | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formClassId, setFormClassId] = useState<number | null>(null);
  const [formSectionId, setFormSectionId] = useState<number | null>(null);
  const [formSubjectId, setFormSubjectId] = useState<number | null>(null);
  const [formTeacherId, setFormTeacherId] = useState<number | null>(null);
  const [formRoomId, setFormRoomId] = useState<number | null>(null);
  const [formDate, setFormDate] = useState(todayIso());
  const [formStart, setFormStart] = useState("09:00");
  const [formEnd, setFormEnd] = useState("11:00");
  const { data: formSubjects } = useExamSetupSubjectsByClass(formClassId);
  const formSections = useMemo(() => (criteria?.sections ?? []).filter((s) => s.class_id === formClassId), [criteria, formClassId]);

  const openNewSlot = () => {
    setEditingRow(null);
    setFormDate(date);
    setFormClassId(classId);
    setFormSectionId(sectionId);
    setFormSubjectId(null);
    setFormTeacherId(null);
    setFormRoomId(null);
    setFormStart("09:00");
    setFormEnd("11:00");
    setSaveError(null);
    setFormOpen(true);
  };

  const openEditSlot = (row: ExamRoutineRow) => {
    setEditingRow(row);
    setFormDate(date);
    setFormClassId(row.class_id);
    setFormSectionId(row.section_id);
    setFormSubjectId(row.subject_id);
    setFormTeacherId(row.teacher_id);
    setFormRoomId(row.room_id);
    setFormStart(formatTime(row.start_time));
    setFormEnd(formatTime(row.end_time));
    setSaveError(null);
    setFormOpen(true);
  };

  // A clash can be on another day than the one shown: its exam opens once that day is loaded.
  useEffect(() => {
    const row = slotToEdit === null ? undefined : allRows.find((one) => one.id === slotToEdit);
    if (!row) return;
    setSlotToEdit(null);
    openEditSlot(row);
  }, [slotToEdit, allRows]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSaveSlot = async () => {
    if (!examTypeId || !formClassId || !formSubjectId || !formDate) {
      setSaveError("Class, subject and date are required.");
      return;
    }
    if (formEnd <= formStart) {
      setSaveError("The exam has to end after it starts.");
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const payload = {
        exam_type_id: examTypeId,
        class_id: formClassId,
        section_id: formSectionId,
        subject: formSubjectId,
        teacher_id: formTeacherId,
        room_id: formRoomId,
        exam_date: formDate,
        start_time: `${formStart}:00`,
        end_time: `${formEnd}:00`,
      };
      if (editingRow) {
        await updateExamRoutine(editingRow.id, payload);
      } else {
        await createExamRoutine(payload);
      }
      setFormOpen(false);
      setDate(formDate);
      await refreshTimetable();
    } catch (e) {
      setSaveError(e instanceof ExamsApiError ? e.message : "Failed to save this slot — check for a scheduling conflict.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSlot = async (row: ExamRoutineRow) => {
    if (!window.confirm(`Remove ${row.subject} for ${row.class_name}-${row.section || "All"} from the exam timetable?`)) return;
    setSettled(null);
    try {
      await deleteExamRoutine(row.id);
    } catch (e) {
      setSettled({ ok: false, lines: [e instanceof ExamsApiError ? e.message : "The exam was not removed. Please try again."] });
    }
    await refreshTimetable();
  };

  // ─── Admit cards ──────────────────────────────────────────────────────────
  const { data: admitSettingData, refetch: refetchAdmitSetting } = useAdmitCardSetting();
  const { data: admitIndex } = useAdmitCardIndex();
  const [admitRecords, setAdmitRecords] = useState<ExamPlanStudentRecord[]>([]);
  const [admitPapers, setAdmitPapers] = useState<ExamPaperDay[]>([]);
  const [admitGenerated, setAdmitGenerated] = useState<Set<number>>(new Set());
  const [admitLoading, setAdmitLoading] = useState(false);
  const [admitGenerating, setAdmitGenerating] = useState(false);
  const [admitError, setAdmitError] = useState<string | null>(null);
  const [allCards, setAllCards] = useState("");

  const [admitCustomizeOpen, setAdmitCustomizeOpen] = useState(false);
  const [admitCustomizeForm, setAdmitCustomizeForm] = useState({
    admit_sub_title: "",
    description: "",
    principal_signature: false,
    class_teacher_signature: false,
  });
  const [admitCustomizeSaving, setAdmitCustomizeSaving] = useState(false);

  const openAdmitCustomize = () => {
    if (admitSettingData?.setting) {
      setAdmitCustomizeForm({
        admit_sub_title: admitSettingData.setting.admit_sub_title || "",
        description: admitSettingData.setting.description || "",
        principal_signature: admitSettingData.setting.principal_signature || false,
        class_teacher_signature: admitSettingData.setting.class_teacher_signature || false,
      });
    }
    setAdmitCustomizeOpen(true);
  };

  const handleSaveAdmitCustomize = async () => {
    setAdmitCustomizeSaving(true);
    try {
      await saveAdmitCardSetting(admitCustomizeForm);
      await refetchAdmitSetting();
      setAdmitCustomizeOpen(false);
    } finally {
      setAdmitCustomizeSaving(false);
    }
  };

  useEffect(() => {
    if (step !== 2 || !examTypeId || !classId || !sectionId) return;
    if (!sectionsForClass.some((s) => s.id === sectionId)) return;
    let cancelled = false;
    setAdmitLoading(true);
    searchAdmitCard({ exam: examTypeId, class_id: classId, section: sectionId })
      .then((res) => {
        if (cancelled) return;
        setAdmitRecords(res?.records || []);
        setAdmitPapers(res?.papers || []);
        setAdmitGenerated(new Set(res?.old_admit_ids || []));
        setAdmitError(null);
      })
      .catch((e) => {
        if (cancelled) return;
        console.error("searchAdmitCard error", e);
        setAdmitRecords([]);
        setAdmitGenerated(new Set());
        setAdmitError(e instanceof ExamsApiError ? e.message : "The admit cards could not be loaded. Please try again.");
      })
      .finally(() => { if (!cancelled) setAdmitLoading(false); });
    return () => { cancelled = true; };
  }, [step, examTypeId, classId, sectionId, sectionsForClass, allCards]);

  const toggleAdmitField = async (patch: Partial<AdmitCardSetting>) => {
    await saveAdmitCardSetting(patch);
    await refetchAdmitSetting();
  };

  const handleGenerateAdmit = async () => {
    if (!examTypeId || !admitRecords.length) return;
    setAdmitGenerating(true);
    try {
      const data: Record<string, { student_record_id: number }> = {};
      admitRecords.forEach((r) => { data[String(r.student_record_id)] = { student_record_id: r.student_record_id }; });
      await generateAdmitCard(examTypeId, data);
      setAdmitGenerated(new Set(admitRecords.map((r) => r.student_record_id)));
      setAdmitError(null);
    } catch (e) {
      setAdmitError(e instanceof ExamsApiError ? e.message : "The admit cards were not made. Please try again.");
    } finally {
      setAdmitGenerating(false);
    }
  };

  useEffect(() => setAllCards(""), [examTypeId]);
  const handleMakeAllCards = async () => {
    if (!examTypeId) return;
    setAdmitGenerating(true);
    setAdmitError(null);
    try {
      const { made, already, held_back, without_days } = await makeAllAdmitCards(examTypeId);
      setAllCards(`${made ? `${made} new cards are ready.` : `All ${already} cards were ready already.`}${held_back ? ` ${held_back} are held back for unpaid fees.` : ""}${without_days ? ` ${without_days} wait until their class has a timetable.` : ""}`);
    } catch (e) {
      setAdmitError(e instanceof ExamsApiError ? e.message : "The admit cards were not made. Please try again.");
    } finally {
      setAdmitGenerating(false);
    }
  };

  const saveCards = async (students: ExamPlanStudentRecord[], file: string) => {
    const setting = admitSettingData?.setting;
    if (!setting || !students.length) return;
    try {
      await downloadAdmitCards(students.map((one) => ({
        name: `${one.first_name || ""} ${one.last_name || ""}`.trim(), admission_no: one.admission_no, roll_no: one.roll_no || "",
        class_name: `${className}-${sectionName}`, photo: one.photo ?? null, guardian_name: one.guardian_name ?? "",
      })), { exam: examTypeTitle, papers: admitPapers, setting, file });
    } catch {
      setAdmitError("The file could not be made. Please try again.");
    }
  };
  const downloadAdmitCard = (student: ExamPlanStudentRecord) => saveCards([student], `Admit_Card_${student.admission_no}`);
  const downloadAllAdmitCards = () => saveCards(admitRecords.filter((one) => admitGenerated.has(one.student_record_id)), `All_Admit_Cards_${className}-${sectionName}`);

  // ─── Seating ──────────────────────────────────────────────────────────────
  const { data: seatSettingData, refetch: refetchSeatSetting } = useSeatPlanSetting();
  const toggleSeatField = async (patch: Partial<SeatPlanSetting>) => {
    await saveSeatPlanSetting(patch);
    await refetchSeatSetting();
  };

  // ─── Online exam setup ────────────────────────────────────────────────────
  // Real backend (OnlineExam* APIViews) — a complete, working CRUD already
  // existed server-side (and in the legacy, unlinked components/exams/OnlineExamPanel.tsx);
  // this wires the same feature into Schedule & Logistics as its own step
  // instead of duplicating it with mock state.
  const { data: onlineIndexData, refetch: refetchOnlineExams } = useOnlineExamIndex();
  const onlineExams = onlineIndexData?.online_exams ?? [];

  const [onlineEditId, setOnlineEditId] = useState<number | null>(null);
  const [onlineTitle, setOnlineTitle] = useState("");
  const [onlineClassId, setOnlineClassId] = useState<number | null>(null);
  const [onlineSectionIds, setOnlineSectionIds] = useState<number[]>([]);
  const [onlineSubjectId, setOnlineSubjectId] = useState<number | null>(null);
  const [onlineDate, setOnlineDate] = useState(todayIso());
  const [onlineStartTime, setOnlineStartTime] = useState("09:00");
  const [onlineEndTime, setOnlineEndTime] = useState("10:00");
  const [onlinePercentage, setOnlinePercentage] = useState("");
  const [onlineInstruction, setOnlineInstruction] = useState("");
  const [onlineAutoMark, setOnlineAutoMark] = useState(false);
  const [onlineSaving, setOnlineSaving] = useState(false);
  const [onlineError, setOnlineError] = useState<string | null>(null);
  const [onlineSaved, setOnlineSaved] = useState(false);

  // Seed the form's class/section from the shared "For" picker once, so Step 4
  // opens pre-scoped to whatever the admin was just looking at in Steps 2/3.
  useEffect(() => {
    if (onlineClassId === null && classId !== null) setOnlineClassId(classId);
  }, [classId, onlineClassId]);
  useEffect(() => {
    if (onlineSectionIds.length === 0 && sectionId !== null) setOnlineSectionIds([sectionId]);
  }, [sectionId, onlineSectionIds.length]);

  const onlineSectionsForClass = useMemo(
    () => (onlineIndexData?.sections ?? []).filter((s) => s.class_id === onlineClassId),
    [onlineIndexData, onlineClassId],
  );
  useEffect(() => {
    setOnlineSectionIds((prev) => prev.filter((id) => onlineSectionsForClass.some((s) => s.id === id)));
  }, [onlineSectionsForClass]);

  const toggleOnlineSection = (id: number) =>
    setOnlineSectionIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const resetOnlineForm = () => {
    setOnlineEditId(null);
    setOnlineTitle("");
    setOnlineClassId(classId);
    setOnlineSectionIds(sectionId !== null ? [sectionId] : []);
    setOnlineSubjectId(null);
    setOnlineDate(todayIso());
    setOnlineStartTime("09:00");
    setOnlineEndTime("10:00");
    setOnlinePercentage("");
    setOnlineInstruction("");
    setOnlineAutoMark(false);
    setOnlineError(null);
  };

  const editOnlineExam = (row: OnlineExamRow) => {
    setOnlineEditId(row.id);
    setOnlineTitle(row.title);
    setOnlineClassId(row.school_class);
    setOnlineSectionIds([row.section]);
    setOnlineSubjectId(row.subject);
    setOnlineDate(row.date);
    setOnlineStartTime((row.start_time || "").slice(0, 5));
    setOnlineEndTime((row.end_time || "").slice(0, 5));
    setOnlinePercentage(row.percentage || "");
    setOnlineInstruction(row.instruction || "");
    setOnlineAutoMark(row.auto_mark);
    setOnlineError(null);
  };

  const handleSaveOnlineExamSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setOnlineError(null);
    if (!onlineTitle.trim() || !onlineClassId || onlineSectionIds.length === 0 || !onlineSubjectId || !onlineDate || !onlineStartTime || !onlineEndTime) {
      setOnlineError("Title, class, section(s), subject, date and time are required.");
      return;
    }
    setOnlineSaving(true);
    try {
      const payload = {
        title: onlineTitle.trim(),
        class_id: onlineClassId,
        section: onlineEditId ? [onlineSectionIds[0]] : onlineSectionIds,
        subject: onlineSubjectId,
        date: onlineDate,
        start_time: `${onlineStartTime}:00`,
        end_time: `${onlineEndTime}:00`,
        percentage: onlinePercentage || undefined,
        instruction: onlineInstruction || undefined,
        auto_mark: onlineAutoMark,
      };
      if (onlineEditId) {
        await updateOnlineExam({ id: onlineEditId, ...payload });
      } else {
        await createOnlineExam(payload);
      }
      resetOnlineForm();
      await refetchOnlineExams();
      setOnlineSaved(true);
      window.setTimeout(() => setOnlineSaved(false), 2500);
    } catch (err) {
      setOnlineError(err instanceof ExamsApiError ? err.message : "Failed to save online exam.");
    } finally {
      setOnlineSaving(false);
    }
  };

  const removeOnlineExam = async (id: number) => {
    setOnlineError(null);
    try {
      await deleteOnlineExam(id);
      if (onlineEditId === id) resetOnlineForm();
      await refetchOnlineExams();
    } catch (err) {
      setOnlineError(err instanceof ExamsApiError ? err.message : "Delete failed.");
    }
  };

  const toggleOnlinePublish = async (row: OnlineExamRow) => {
    setOnlineError(null);
    try {
      if (row.status === 1) await cancelPublishOnlineExam(row.id);
      else await publishOnlineExam(row.id);
      await refetchOnlineExams();
    } catch (err) {
      setOnlineError(err instanceof ExamsApiError ? err.message : "Operation failed.");
    }
  };

  const examTypeTitle = criteria?.exam_types.find((e) => e.id === examTypeId)?.title ?? "";
  const className = criteria?.classes.find((c) => c.id === classId)?.class_name ?? "";
  const sectionName = criteria?.sections.find((s) => s.id === sectionId)?.section_name ?? "";
  const admitSetting = admitSettingData?.setting;

  return (
    <div className="erp-page">
      <div className="erp-frame">
        <ErpTitle title="Exam Schedule" sub={<>{examTypeTitle || "Loading…"} · Dates, rooms and invigilators. Admit cards and seating are built from this timetable.</>}
          />

        <ExamContextBar options={criteria?.exam_types ?? []} current={step === 1 ? "timetable" : "cards"} fresh={`${days.length}-${clashes.length}-${admitGenerated.size}-${allCards}`} />

        <div className="erp-tabs" role="tablist" aria-label="Parts of the schedule" style={{ marginBottom: 14 }}>
          {STEPS.map((one) => <button key={one.id} type="button" role="tab" className="erp-tab" aria-selected={one.id === step} onClick={() => setStep(one.id)}>{one.label}</button>)}
        </div>

        {(step === 1 || step === 2) && (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, marginBottom: 14 }}>
            {step === 1 ? (
              <>
                <span style={{ fontSize: 12.5, fontWeight: 600, color: T.ink2 }}>Day</span>
                <input type="date" aria-label="Day shown" style={selectSx} value={date} onChange={(e) => setDate(e.target.value)} />
                {mayChange && !drafting && !nothingPlanned && (
                  <button type="button" className="erp-btn" onClick={() => setDrafting(true)}><Wand2 size={13} />Plan the whole timetable</button>
                )}
              </>
            ) : (
              <>
                <span style={{ fontSize: 12.5, fontWeight: 600, color: T.ink2 }}>Class</span>
                <select aria-label="Class" style={selectSx} value={classId ?? ""} onChange={(e) => setClassId(Number(e.target.value))}>
                  {classes.map((o) => <option key={o.id} value={o.id}>{o.class_name}</option>)}
                </select>
                <select aria-label="Section" style={selectSx} value={sectionId ?? ""} onChange={(e) => setSectionId(Number(e.target.value))}>
                  {sectionsForClass.map((o) => <option key={o.id} value={o.id}>{o.section_name}</option>)}
                </select>
                <button type="button" className="erp-btn erp-btn--primary" disabled={admitGenerating || !examTypeId} onClick={() => void handleMakeAllCards()}>{admitGenerating ? "Making…" : "Make the cards for all classes"}</button>
                {allCards && <span role="status" style={{ fontSize: 12.5, fontWeight: 600, color: T.ok }}>{allCards}</span>}
              </>
            )}
          </div>
        )}

        {step === 1 && examTypeId && mayChange && (drafting || nothingPlanned) && (
          <DraftTimetable key={examTypeId} examId={examTypeId} onClose={() => setDrafting(false)}
            onSaved={(text) => { setDrafting(false); openedExam.current = null; setSettled({ ok: true, lines: [text] }); void refreshTimetable(); }} />
        )}

        {step === 1 && (
          <>
            {settled && (
              <div role="status" style={{ background: settled.ok ? T.okSoft : T.dangerSoft, color: settled.ok ? T.ok : T.danger, borderRadius: 10, padding: "10px 14px", fontSize: 12.5, fontWeight: 600, marginBottom: 12 }}>
                {settled.lines.length ? settled.lines.map((line) => <div key={line}>{settled.ok ? "Done: " : ""}{line}</div>) : "There was nothing that could be fixed on its own."}
              </div>
            )}
            {clashes.length > 0 && (
              <div style={{ background: "#fff", border: `1px solid ${T.border}`, borderRadius: 14, padding: 16, marginBottom: 16 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 13, fontWeight: 700, color: T.danger, marginBottom: 10 }}>
                  <AlertTriangle size={14} strokeWidth={2} /> {clashes.length} {clashes.length > 1 ? "conflicts need" : "conflict needs"} attention
                  <span style={{ flex: 1 }} />
                  {mayChange && clashes.filter((one) => one.fix).length > 1 && (
                    <button
                      type="button" disabled={settling !== null} onClick={() => void settle("all", { all: true, exam: examTypeId! })}
                      style={{ height: 32, padding: "0 12px", borderRadius: 8, border: `1px solid ${T.purple}`, background: T.purple, color: "#fff", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                    >
                      {settling === "all" ? "Fixing…" : "Fix all"}
                    </button>
                  )}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {clashes.map((c) => (
                    <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "10px 12px", borderRadius: 10, background: T.dangerSoft }}>
                      <div style={{ flex: "1 1 260px", minWidth: 0 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 600, color: T.ink1 }}>{c.title}</div>
                        <div style={{ fontSize: 11.5, color: T.ink2 }}>{c.detail}</div>
                        <div style={{ fontSize: 11.5, color: c.fix ? T.ok : T.ink2, fontWeight: 600, marginTop: 2 }}>
                          {c.fix ? `Suggestion: ${c.fix.what}. ${c.fix.why}.` : "Nothing is free at that time. Please change one of the two."}
                        </div>
                      </div>
                      {mayChange && c.fix && (
                        <button
                          type="button" disabled={settling !== null} onClick={() => void settle(c.id, { id: c.id, agreed: c.fix!.what })} aria-label={`Fix: ${c.fix.what}`}
                          style={{ height: 32, padding: "0 12px", borderRadius: 8, border: `1px solid ${T.purple}`, background: "#fff", color: T.purple, fontSize: 12, fontWeight: 700, cursor: "pointer", flexShrink: 0 }}
                        >
                          {settling === c.id ? "Fixing…" : "Fix"}
                        </button>
                      )}
                      {mayChange && (
                        <button
                          type="button" onClick={() => editClash(c)}
                          style={{ height: 32, padding: "0 12px", borderRadius: 8, border: `1px solid ${T.borderStrong}`, background: "#fff", color: T.ink1, fontSize: 12, fontWeight: 600, cursor: "pointer", flexShrink: 0 }}
                        >
                          Edit slot
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {days.length > 0 && (
              <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 6, marginBottom: 12 }}>
                {days.map((day) => {
                  const chosen = day.date === date;
                  const clash = clashes.some((one) => one.exam_date === day.date);
                  return (
                    <button
                      key={day.date} type="button" aria-pressed={chosen} onClick={() => setDate(day.date)}
                      style={{
                        flexShrink: 0, padding: "7px 12px", borderRadius: 10, cursor: "pointer", textAlign: "left", fontSize: 12, fontWeight: 700,
                        border: `1px solid ${chosen ? T.purple : clash ? T.danger : T.borderStrong}`, background: chosen ? T.purpleSoft : "#fff", color: chosen ? T.purple : T.ink1,
                      }}
                    >
                      {formatDay(day.date)}
                      <span style={{ display: "block", fontSize: 10.5, fontWeight: 600, color: clash ? T.danger : T.ink3 }}>{day.exams} exam{day.exams === 1 ? "" : "s"}{clash ? ", conflict" : ""}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 10, flexWrap: "wrap" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, fontWeight: 700, color: T.ink1 }}>
                <Calendar size={15} color={T.purple} /> {rows.length} exam{rows.length === 1 ? "" : "s"} on {formatDate(date)}
                {(timetableClassFilter || routineSearch) && <span style={{ fontWeight: 500, color: T.ink3 }}>(filtered)</span>}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <select
                  style={selectSx} value={timetableClassFilter ?? ""}
                  onChange={(e) => setTimetableClassFilter(e.target.value ? Number(e.target.value) : null)}
                >
                  <option value="">All classes</option>
                  {(criteria?.classes ?? []).map((o) => <option key={o.id} value={o.id}>{o.class_name}</option>)}
                </select>
                <select
                  style={selectSx} value={timetableSectionFilter ?? ""} disabled={!timetableClassFilter}
                  onChange={(e) => setTimetableSectionFilter(e.target.value ? Number(e.target.value) : null)}
                >
                  <option value="">All sections</option>
                  {timetableSectionOptions.map((o) => <option key={o.id} value={o.id}>{o.section_name}</option>)}
                </select>
                <div style={{ position: "relative" }}>
                  <Search size={13} color={T.ink3} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)" }} />
                  <input
                    type="text"
                    value={routineSearch}
                    onChange={(e) => setRoutineSearch(e.target.value)}
                    placeholder="Search..."
                    style={{ ...selectSx, width: 200, paddingLeft: 30 }}
                  />
                </div>
                <button
                  type="button" onClick={openNewSlot}
                  style={{
                    display: "flex", alignItems: "center", gap: 6, height: 36, padding: "0 14px", borderRadius: 9,
                    border: `1px solid ${T.purple}`, background: T.purple, color: "#fff", fontSize: 12.5, fontWeight: 700, cursor: "pointer",
                  }}
                >
                  <Plus size={13} /> Assign new slot
                </button>
              </div>
            </div>

            {formOpen && (
              <div style={{ background: "#fff", border: `1px solid ${T.purple}55`, borderRadius: 14, padding: 16, marginBottom: 16 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: T.ink1 }}>{editingRow ? "Edit slot" : "New slot"}</span>
                  <button type="button" onClick={() => setFormOpen(false)} style={{ background: "none", border: "none", cursor: "pointer", color: T.ink3 }}><X size={16} /></button>
                </div>
                {saveError && <div style={{ background: T.dangerSoft, color: T.danger, borderRadius: 8, padding: "8px 12px", fontSize: 12, fontWeight: 600, marginBottom: 10 }}>{saveError}</div>}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10, marginBottom: 10 }}>
                  <select style={selectSx} value={formClassId ?? ""} onChange={(e) => { setFormClassId(Number(e.target.value)); setFormSubjectId(null); }}>
                    {(criteria?.classes ?? []).map((o) => <option key={o.id} value={o.id}>{o.class_name}</option>)}
                  </select>
                  <select style={selectSx} value={formSectionId ?? ""} onChange={(e) => setFormSectionId(Number(e.target.value) || null)}>
                    <option value="">All sections</option>
                    {formSections.map((o) => <option key={o.id} value={o.id}>{o.section_name}</option>)}
                  </select>
                  <select style={selectSx} value={formSubjectId ?? ""} onChange={(e) => setFormSubjectId(Number(e.target.value))}>
                    <option value="">Select subject</option>
                    {(formSubjects ?? []).map((o) => <option key={o.id} value={o.id}>{o.subject_name}</option>)}
                  </select>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 10 }}>
                  <input type="date" aria-label="Exam date" style={selectSx} value={formDate} onChange={(e) => setFormDate(e.target.value)} />
                  <select style={selectSx} value={formTeacherId ?? ""} onChange={(e) => setFormTeacherId(Number(e.target.value) || null)}>
                    <option value="">No teacher</option>
                    {(criteria?.teachers ?? []).map((o) => <option key={o.id} value={o.id}>{o.full_name}</option>)}
                  </select>
                  <select style={selectSx} value={formRoomId ?? ""} onChange={(e) => setFormRoomId(Number(e.target.value) || null)}>
                    <option value="">No room</option>
                    {(criteria?.rooms ?? []).map((o) => <option key={o.id} value={o.id}>{o.room_no}</option>)}
                  </select>
                  <input type="time" aria-label="Starts at" style={selectSx} value={formStart} onChange={(e) => setFormStart(e.target.value)} />
                  <input type="time" aria-label="Ends at" style={selectSx} value={formEnd} onChange={(e) => setFormEnd(e.target.value)} />
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
                  <button
                    type="button" onClick={handleSaveSlot} disabled={saving}
                    style={{ height: 36, padding: "0 16px", borderRadius: 9, border: `1px solid ${T.purple}`, background: T.purple, color: "#fff", fontSize: 12.5, fontWeight: 700, cursor: saving ? "default" : "pointer", opacity: saving ? 0.7 : 1 }}
                  >
                    {saving ? "Saving…" : editingRow ? "Save changes" : "Create slot"}
                  </button>
                </div>
              </div>
            )}

            <div style={{ background: "#fff", border: `1px solid ${T.border}`, borderRadius: 14, overflow: "hidden" }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 0.8fr 0.8fr 0.9fr 1fr 70px", gap: 8, padding: "10px 16px", fontSize: 10, fontWeight: 700, color: T.ink3, textTransform: "uppercase", letterSpacing: "0.04em", borderBottom: `1px solid ${T.border}` }}>
                <span>Subject</span><span>Class</span><span>Room</span><span>Time</span><span>Invigilator</span><span />
              </div>
              {routinesLoading && <div style={{ padding: 16, fontSize: 12.5, color: T.ink3 }}>Loading…</div>}
              {!routinesLoading && rows.length === 0 && (
                <div style={{ fontSize: 13, color: T.ink2, background: T.hoverSoft, padding: "12px 16px", margin: "16px", borderRadius: 8, display: "flex", alignItems: "center", gap: 8, fontWeight: 600 }}>
                  <AlertTriangle size={16} /> {routineSearch || timetableClassFilter ? "No exams match this filter." : "No exams scheduled for this date yet. Create a slot to get started."}
                </div>
              )}
              {rows.map((r) => {
                const isConflict = conflictedIds.has(r.id);
                return (
                  <div
                    key={r.id}
                    style={{
                      display: "grid", gridTemplateColumns: "1fr 0.8fr 0.8fr 0.9fr 1fr 70px", gap: 8,
                      padding: "12px 16px", fontSize: 12.5, color: T.ink1,
                      background: isConflict ? T.dangerSoft : "#fff",
                      borderBottom: `1px solid ${T.border}`, alignItems: "center",
                    }}
                  >
                    <span>{r.subject}</span>
                    <span>{r.class_name}-{r.section || "All"}</span>
                    <span style={{ color: isConflict ? T.danger : T.ink1, fontWeight: isConflict ? 700 : 400 }}>{r.room || "—"}</span>
                    <span>{formatTime(r.start_time)}–{formatTime(r.end_time)}</span>
                    <span style={{ color: isConflict ? T.danger : T.ink1, fontWeight: isConflict ? 700 : 400 }}>{r.teacher || "—"}</span>
                    <span style={{ display: "flex", gap: 6 }}>
                      <button type="button" onClick={() => openEditSlot(r)} style={{ background: "none", border: "none", cursor: "pointer", color: T.ink3, padding: 2, display: "flex" }}><Pencil size={13} /></button>
                      <button type="button" onClick={() => void handleDeleteSlot(r)} style={{ background: "none", border: "none", cursor: "pointer", color: T.ink3, padding: 2, display: "flex" }}><Trash2 size={13} /></button>
                    </span>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: 14, background: "#fff", border: `1px solid ${T.border}`, borderRadius: 14, padding: "16px 18px", marginBottom: 16 }}>
              <div style={{ width: 36, height: 36, borderRadius: 10, background: T.purpleSoft, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <CreditCard size={16} color={T.purple} strokeWidth={2} />
              </div>
              <div>
                <div style={{ fontSize: 14.5, fontWeight: 700, color: T.ink1 }}>Admit Cards</div>
                <div style={{ fontSize: 12, color: T.ink2, marginTop: 2 }}>{className}-{sectionName} · {examTypeTitle}</div>
              </div>
            </div>

            <div style={{ background: "#fff", border: `1px solid ${T.border}`, borderRadius: 14, padding: 18 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: T.ink3, textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 8 }}>
                Include on the card
              </div>
              {admitSetting && (
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 16 }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, maxWidth: "75%" }}>
                    <Chip label="Student photo" checked={admitSetting.student_photo} onToggle={() => toggleAdmitField({ student_photo: !admitSetting.student_photo })} />
                    <Chip label="Student name" checked={admitSetting.student_name} onToggle={() => toggleAdmitField({ student_name: !admitSetting.student_name })} />
                    <Chip label="Admission no." checked={admitSetting.admission_no} onToggle={() => toggleAdmitField({ admission_no: !admitSetting.admission_no })} />
                    <Chip label="Class & section" checked={admitSetting.class_section} onToggle={() => toggleAdmitField({ class_section: !admitSetting.class_section })} />
                    <Chip label="Exam name" checked={admitSetting.exam_name} onToggle={() => toggleAdmitField({ exam_name: !admitSetting.exam_name })} />
                    <Chip label="Academic year label" checked={admitSetting.academic_year_label} onToggle={() => toggleAdmitField({ academic_year_label: !admitSetting.academic_year_label })} />
                  </div>
                  <button
                    type="button" onClick={openAdmitCustomize}
                    style={{ height: 32, padding: "0 14px", borderRadius: 8, border: `1px solid ${T.borderStrong}`, background: "#fff", color: T.ink1, fontSize: 12, fontWeight: 600, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}
                  >
                    <Pencil size={13} /> Customize Template
                  </button>
                </div>
              )}

              <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr 1fr 1fr", gap: 8, fontSize: 10, fontWeight: 700, color: T.ink3, textTransform: "uppercase", letterSpacing: "0.04em", padding: "0 4px 8px" }}>
                <span>Student</span><span>Admission No.</span><span>Status</span><span />
              </div>
              {admitLoading && <div style={{ fontSize: 12.5, color: T.ink3, padding: "8px 4px" }}>Loading…</div>}
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                {admitRecords.map((s) => {
                  const done = admitGenerated.has(s.student_record_id);
                  return (
                    <div key={s.student_record_id} style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr 1fr 1fr", gap: 8, padding: "8px 4px", fontSize: 13, color: T.ink1, borderTop: `1px solid ${T.border}`, alignItems: "center" }}>
                      <span>{s.first_name} {s.last_name}</span>
                      <span>{s.admission_no}</span>
                      <span>
                        {done
                          ? <span style={{ fontSize: 11, fontWeight: 700, color: T.ok, background: T.okSoft, borderRadius: 999, padding: "3px 10px" }}>Already generated</span>
                          : <span style={{ fontSize: 12, color: T.ink3 }}>Not yet generated</span>}
                      </span>
                      <span>
                        {done && (
                          <button
                            type="button"
                            onClick={() => void downloadAdmitCard(s)}
                            style={{
                              display: "flex", alignItems: "center", gap: 5, height: 28, padding: "0 10px", borderRadius: 7,
                              border: `1px solid ${T.borderStrong}`, background: "#fff", color: T.ink1, fontSize: 11.5, fontWeight: 600, cursor: "pointer",
                            }}
                          >
                            <Download size={12} /> Download
                          </button>
                        )}
                      </span>
                    </div>
                  );
                })}
                {!admitLoading && admitRecords.length === 0 && (
                  <div style={{ fontSize: 13, color: T.danger, background: T.dangerSoft, padding: "12px 16px", borderRadius: 8, display: "flex", alignItems: "center", gap: 8, fontWeight: 600, marginTop: 8 }}>
                    <AlertTriangle size={16} />
                    {admitError ?? "No students are enrolled in this class/section yet."}
                  </div>
                )}
              </div>

              {admitRecords.length > 0 && (
                <div style={{ display: "flex", gap: 12, marginTop: 16 }}>
                  <button
                    type="button" onClick={handleGenerateAdmit} disabled={admitGenerating}
                    style={{ height: 40, padding: "0 18px", borderRadius: 10, border: `1px solid ${T.ok}`, background: T.ok, color: "#fff", fontSize: 13, fontWeight: 700, cursor: admitGenerating ? "default" : "pointer", opacity: admitGenerating ? 0.7 : 1 }}
                  >
                    {admitGenerating ? "Generating…" : "Generate Admit Cards"}
                  </button>
                  {admitGenerated.size > 0 && (
                    <button
                      type="button" onClick={() => void downloadAllAdmitCards()}
                      style={{ height: 40, padding: "0 18px", borderRadius: 10, border: `1px solid ${T.borderStrong}`, background: "#fff", color: T.ink1, fontSize: 13, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", gap: 8 }}
                    >
                      <Download size={15} /> Download All Admit Cards (PDF)
                    </button>
                  )}
                </div>
              )}
            </div>

            {admitCustomizeOpen && (
              <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: 24 }}>
                <div style={{ background: "#fff", width: "100%", maxWidth: 450, borderRadius: 16, overflow: "hidden", boxShadow: "0 10px 40px rgba(0,0,0,0.15)" }}>
                  <div style={{ padding: "16px 24px", borderBottom: `1px solid ${T.border}`, display: "flex", justifyContent: "space-between", alignItems: "center", background: T.hoverSoft }}>
                    <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: T.ink1 }}>Customize Admit Card Template</h3>
                    <button type="button" onClick={() => setAdmitCustomizeOpen(false)} style={{ background: "none", border: "none", cursor: "pointer", color: T.ink3, padding: 4 }}><X size={18} /></button>
                  </div>
                  <div style={{ padding: 24 }}>
                    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                      <div>
                        <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: T.ink2, marginBottom: 6 }}>Sub Title</label>
                        <input
                          type="text"
                          value={admitCustomizeForm.admit_sub_title}
                          onChange={(e) => setAdmitCustomizeForm({ ...admitCustomizeForm, admit_sub_title: e.target.value })}
                          style={{ width: "100%", height: 38, padding: "0 12px", borderRadius: 8, border: `1px solid ${T.borderStrong}`, fontSize: 13, color: T.ink1, outline: "none" }}
                          placeholder="e.g. ADMIT CARD"
                        />
                      </div>
                      <div>
                        <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: T.ink2, marginBottom: 6 }}>Instructions / Description</label>
                        <textarea
                          value={admitCustomizeForm.description}
                          onChange={(e) => setAdmitCustomizeForm({ ...admitCustomizeForm, description: e.target.value })}
                          style={{ width: "100%", height: 80, padding: "10px 12px", borderRadius: 8, border: `1px solid ${T.borderStrong}`, fontSize: 13, color: T.ink1, outline: "none", resize: "none" }}
                          placeholder="e.g. 1. Bring this card to the exam hall..."
                        />
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 4 }}>
                        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: T.ink1, fontWeight: 500, cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={admitCustomizeForm.principal_signature}
                            onChange={(e) => setAdmitCustomizeForm({ ...admitCustomizeForm, principal_signature: e.target.checked })}
                            style={{ width: 16, height: 16, cursor: "pointer" }}
                          />
                          Include Principal Signature
                        </label>
                        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: T.ink1, fontWeight: 500, cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={admitCustomizeForm.class_teacher_signature}
                            onChange={(e) => setAdmitCustomizeForm({ ...admitCustomizeForm, class_teacher_signature: e.target.checked })}
                            style={{ width: 16, height: 16, cursor: "pointer" }}
                          />
                          Include Class Teacher Signature
                        </label>
                      </div>
                    </div>
                  </div>
                  <div style={{ padding: "16px 24px", borderTop: `1px solid ${T.border}`, display: "flex", justifyContent: "flex-end", gap: 12, background: T.hoverSoft }}>
                    <button
                      type="button" onClick={() => setAdmitCustomizeOpen(false)}
                      style={{ height: 36, padding: "0 16px", borderRadius: 9, border: `1px solid ${T.borderStrong}`, background: "#fff", color: T.ink2, fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button" onClick={handleSaveAdmitCustomize} disabled={admitCustomizeSaving}
                      style={{ height: 36, padding: "0 16px", borderRadius: 9, border: `1px solid ${T.purple}`, background: T.purple, color: "#fff", fontSize: 12.5, fontWeight: 700, cursor: admitCustomizeSaving ? "default" : "pointer", opacity: admitCustomizeSaving ? 0.7 : 1 }}
                    >
                      {admitCustomizeSaving ? "Saving…" : "Save Template"}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {step === 3 && examTypeId && (
          <ExamSeating examId={examTypeId} exam={examTypeTitle} days={days.map((day) => day.date)} setting={seatSettingData?.setting} onSetting={(patch) => void toggleSeatField(patch)} />
        )}

        {step === 4 && (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: 14, background: "#fff", border: `1px solid ${T.border}`, borderRadius: 14, padding: "16px 18px", marginBottom: 16 }}>
              <div style={{ width: 36, height: 36, borderRadius: 10, background: T.purpleSoft, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <Laptop2 size={16} color={T.purple} strokeWidth={2} />
              </div>
              <div>
                <div style={{ fontSize: 14.5, fontWeight: 700, color: T.ink1 }}>Online Exam Setup</div>
                <div style={{ fontSize: 12, color: T.ink2, marginTop: 2 }}>A self-contained, auto-markable online test — its own class, section(s) and subject, independent of the timetable above.</div>
              </div>
            </div>

            <form onSubmit={handleSaveOnlineExamSetup} style={{ background: "#fff", border: `1px solid ${T.border}`, borderRadius: 14, padding: 18, marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: T.ink1 }}>{onlineEditId ? "Edit online exam" : "New online exam"}</span>
                {onlineEditId && (
                  <button type="button" onClick={resetOnlineForm} style={{ background: "none", border: "none", cursor: "pointer", color: T.ink3, fontSize: 12, fontWeight: 600 }}>Cancel edit</button>
                )}
              </div>

              {onlineError && (
                <div style={{ background: T.dangerSoft, color: T.danger, borderRadius: 8, padding: "8px 12px", fontSize: 12, fontWeight: 600, marginBottom: 12 }}>{onlineError}</div>
              )}

              <div style={{ marginBottom: 12 }}>
                <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: T.ink3, textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 6 }}>Title</label>
                <input
                  value={onlineTitle} onChange={(e) => setOnlineTitle(e.target.value)}
                  placeholder="e.g. Algebra Basics — Online Quiz" style={selectSx}
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 14, marginBottom: 12 }}>
                <div>
                  <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: T.ink3, textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 6 }}>Class</label>
                  <select
                    style={selectSx} value={onlineClassId ?? ""}
                    onChange={(e) => { setOnlineClassId(Number(e.target.value)); setOnlineSectionIds([]); }}
                  >
                    <option value="">Select class</option>
                    {(onlineIndexData?.classes ?? []).map((o) => <option key={o.id} value={o.id}>{o.class_name}</option>)}
                  </select>
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: T.ink3, textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 6 }}>Subject</label>
                  <select style={selectSx} value={onlineSubjectId ?? ""} onChange={(e) => setOnlineSubjectId(Number(e.target.value) || null)}>
                    <option value="">Select subject</option>
                    {(onlineIndexData?.subjects ?? []).map((o) => <option key={o.id} value={o.id}>{o.subject_name}</option>)}
                  </select>
                </div>
              </div>

              <div style={{ marginBottom: 12 }}>
                <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: T.ink3, textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 6 }}>
                  Section{onlineEditId ? "" : "(s)"}
                </label>
                {onlineEditId ? (
                  <select
                    style={selectSx} value={onlineSectionIds[0] ?? ""}
                    onChange={(e) => setOnlineSectionIds(e.target.value ? [Number(e.target.value)] : [])}
                  >
                    <option value="">Select section</option>
                    {onlineSectionsForClass.map((o) => <option key={o.id} value={o.id}>{o.section_name}</option>)}
                  </select>
                ) : (
                  <>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      {onlineSectionsForClass.map((o) => {
                        const checked = onlineSectionIds.includes(o.id);
                        return (
                          <button
                            key={o.id} type="button" onClick={() => toggleOnlineSection(o.id)}
                            style={{
                              display: "flex", alignItems: "center", gap: 6, height: 32, padding: "0 12px", borderRadius: 999,
                              fontSize: 12.5, fontWeight: 600, cursor: "pointer",
                              border: `1px solid ${checked ? T.purple : T.borderStrong}`,
                              background: checked ? T.purpleSoft : "#fff", color: checked ? T.purple : T.ink2,
                            }}
                          >
                            {checked && <Check size={11} strokeWidth={3} />} {o.section_name}
                          </button>
                        );
                      })}
                      {onlineClassId && onlineSectionsForClass.length === 0 && (
                        <span style={{ fontSize: 12, color: T.ink3 }}>No sections found for this class.</span>
                      )}
                      {!onlineClassId && <span style={{ fontSize: 12, color: T.ink3 }}>Select a class first.</span>}
                    </div>
                    <p style={{ margin: "6px 0 0", fontSize: 11.5, color: T.ink3 }}>Select one or many — creates the same online exam for every section chosen.</p>
                  </>
                )}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 14, marginBottom: 12 }}>
                <div>
                  <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: T.ink3, textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 6 }}>Date</label>
                  <input type="date" required value={onlineDate} onChange={(e) => setOnlineDate(e.target.value)} style={selectSx} />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: T.ink3, textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 6 }}>Start Time</label>
                  <input type="time" required value={onlineStartTime} onChange={(e) => setOnlineStartTime(e.target.value)} style={selectSx} />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: T.ink3, textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 6 }}>End Time</label>
                  <input type="time" required value={onlineEndTime} onChange={(e) => setOnlineEndTime(e.target.value)} style={selectSx} />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr", gap: 14, marginBottom: 12 }}>
                <div>
                  <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: T.ink3, textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 6 }}>Passing %</label>
                  <input
                    type="text" inputMode="decimal" value={onlinePercentage} placeholder="e.g. 40"
                    onChange={(e) => setOnlinePercentage(e.target.value.replace(/[^0-9.]/g, ""))}
                    style={selectSx}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: T.ink3, textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 6 }}>Instructions</label>
                  <input
                    value={onlineInstruction} onChange={(e) => setOnlineInstruction(e.target.value)}
                    placeholder="Shown to students before they start" style={selectSx}
                  />
                </div>
              </div>

              <Chip label="Auto-mark on submit" checked={onlineAutoMark} onToggle={() => setOnlineAutoMark((v) => !v)} />

              <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 10, marginTop: 18, paddingTop: 16, borderTop: `1px solid ${T.border}` }}>
                {onlineSaved && <span style={{ fontSize: 12, fontWeight: 600, color: T.ok }}>Saved.</span>}
                <button
                  type="submit" disabled={onlineSaving}
                  style={{ height: 40, padding: "0 18px", borderRadius: 10, border: "none", background: T.purple, color: "#fff", fontSize: 13, fontWeight: 700, cursor: onlineSaving ? "default" : "pointer", opacity: onlineSaving ? 0.7 : 1 }}
                >
                  {onlineSaving ? "Saving…" : onlineEditId ? "Save changes" : "Create online exam"}
                </button>
              </div>
            </form>

            <div style={{ background: "#fff", border: `1px solid ${T.border}`, borderRadius: 14, overflow: "hidden" }}>
              <div style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr 0.8fr 1fr 0.8fr 1.3fr", gap: 8, padding: "10px 16px", fontSize: 10, fontWeight: 700, color: T.ink3, textTransform: "uppercase", letterSpacing: "0.04em", borderBottom: `1px solid ${T.border}` }}>
                <span>Title</span><span>Class / Section</span><span>Subject</span><span>Date</span><span>Status</span><span />
              </div>
              {onlineExams.length === 0 && (
                <div style={{ fontSize: 13, color: T.ink2, background: T.hoverSoft, padding: "12px 16px", margin: "16px", borderRadius: 8, display: "flex", alignItems: "center", gap: 8, fontWeight: 600 }}>
                  <AlertTriangle size={16} /> No online exams created yet. Use the form above to add one.
                </div>
              )}
              {onlineExams.map((row) => (
                <div key={row.id} style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr 0.8fr 1fr 0.8fr 1.3fr", gap: 8, alignItems: "center", padding: "10px 16px", fontSize: 12.5, color: T.ink1, borderBottom: `1px solid ${T.border}` }}>
                  <span>{row.title}</span>
                  <span>{row.class_name}-{row.section_name}</span>
                  <span>{row.subject_name}</span>
                  <span>{formatTime(row.start_time)}–{formatTime(row.end_time)} · {row.date}</span>
                  <span>
                    <span style={{
                      fontSize: 11, fontWeight: 700, borderRadius: 999, padding: "3px 10px",
                      color: row.status === 1 ? T.ok : T.ink2, background: row.status === 1 ? T.okSoft : T.hoverSoft,
                    }}>
                      {row.status === 1 ? "Published" : "Draft"}
                    </span>
                  </span>
                  <span style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                    <button type="button" onClick={() => editOnlineExam(row)} style={{ background: "none", border: "none", cursor: "pointer", color: T.ink3, padding: 2, display: "flex" }} title="Edit"><Pencil size={13} /></button>
                    <button type="button" onClick={() => void removeOnlineExam(row.id)} style={{ background: "none", border: "none", cursor: "pointer", color: T.ink3, padding: 2, display: "flex" }} title="Delete"><Trash2 size={13} /></button>
                    <button
                      type="button" onClick={() => void toggleOnlinePublish(row)}
                      style={{ height: 26, padding: "0 10px", borderRadius: 7, border: `1px solid ${T.borderStrong}`, background: "#fff", color: T.ink1, fontSize: 11, fontWeight: 600, cursor: "pointer" }}
                    >
                      {row.status === 1 ? "Unpublish" : "Publish"}
                    </button>
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
