/**
 * Examination module API hooks — uses the project's existing apiRequestWithRefresh
 * pattern (see hooks/useHrApi.ts for the template this mirrors).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequestWithRefresh, apiRequestWithRefreshResponse } from "@/lib/api-auth";
import { ApiError } from "@/lib/api-error";
import type {
  AdmitCardSetting,
  ClassOption,
  CommandCenterSummary,
  ExamAttendanceCriteria,
  ExamAttendanceStudentRow,
  ExamDays,
  ExamDraft,
  ExamDraftStart,
  ExamDraftWishes,
  ExamPaperDay,
  ExamSectionOverview,
  ExamSectionSheet,
  ExamGradeScaleGroup,
  ExamGradeScale,
  ExamMarkRegisterRow,
  ExamMarksCreateStudentRow,
  ExamMarksEntryComponent,
  ExamMarksProgressSummary,
  ExamPlanStudentRecord,
  ExamReportStudentOption,
  ExamResultPublish,
  ExamResultPublishSearchResponse,
  ExamRoomSeats,
  ExamRoutineRow,
  ExamScheduleCriteria,
  ExamSetupCriteria,
  ExamSetupSearchResponse,
  ExamType,
  ExamTypeOption,
  HolidayItem,
  MeritListRow,
  ModerationFlag,
  OnlineExamIndexResponse,
  PaginatedExams,
  ReportCardSetting,
  RoomOption,
  SeatPlanSetting,
  SectionOption,
  StudentReportResponse,
  SubjectOption,
} from "@/types/exams";

import type { ExamPlan, PlanBlock } from "@/lib/exam-plan";

const BASE = "/api/v1/exams";

// ─── Generic fetch hook (same shape as useHrApi.ts::useFetch) ────────────────
function useFetch<T>(url: string, deps: unknown[] = [], fetchOptions?: { silent401?: boolean }) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const asked = useRef(0);

  const fetchData = useCallback(async () => {
    const turn = ++asked.current; // an older, slower answer never replaces a newer one
    if (!url) {
      setData(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await apiRequestWithRefresh<T>(url, { method: "GET", silent401: fetchOptions?.silent401 });
      if (turn === asked.current) setData(result);
    } catch (e) {
      if (turn === asked.current) setError(e instanceof Error ? e.message : "Request failed");
    } finally {
      if (turn === asked.current) setLoading(false);
    }
  }, [url, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void fetchData(); }, [fetchData]);
  return { data, loading, error, refetch: fetchData };
}

export { ApiError as ExamsApiError };

async function throwExamsApiError(res: Response): Promise<never> {
  const text = await res.text();
  let message = text || `Request failed (${res.status})`;
  let errors: Record<string, unknown> | undefined;
  try {
    const parsed = JSON.parse(text) as { message?: string; detail?: string; errors?: Record<string, unknown>; field_errors?: Record<string, unknown> };
    if (parsed && typeof parsed === "object") {
      if (parsed.message) message = parsed.message;
      else if (parsed.detail) message = parsed.detail;
      const fieldErrors = parsed.errors ?? parsed.field_errors;
      if (fieldErrors) {
        errors = fieldErrors;
        if (message === text) {
          const firstKey = Object.keys(fieldErrors)[0];
          const firstVal = fieldErrors[firstKey];
          const firstMsg = Array.isArray(firstVal) ? firstVal[0] : firstVal;
          if (typeof firstMsg === "string") message = firstMsg;
        }
      }
    }
  } catch {
    // Response wasn't JSON — fall back to the raw text as the message.
  }
  throw new ApiError(message, errors);
}

async function postJson<T>(path: string, body: unknown, method: "POST" | "PUT" | "PATCH" = "POST"): Promise<T> {
  const res = await apiRequestWithRefreshResponse(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) await throwExamsApiError(res);
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

async function deleteRequest(path: string): Promise<void> {
  const res = await apiRequestWithRefreshResponse(`${BASE}${path}`, { method: "DELETE" });
  if (!res.ok && res.status !== 204) await throwExamsApiError(res);
}

// ─── Exam Configuration ───────────────────────────────────────────────────────
export function useExamTypes() {
  return useFetch<PaginatedExams<ExamType>>(`${BASE}/types/?page_size=200`);
}

export async function createExamType(body: Partial<ExamType>) {
  return postJson<ExamType>("/types/", body);
}

export async function updateExamType(id: number, body: Partial<ExamType>) {
  return postJson<ExamType>(`/types/${id}/`, body, "PATCH");
}

export async function deleteExamType(id: number) {
  return deleteRequest(`/types/${id}/`);
}

export function useExamGradeScaleGroups() {
  return useFetch<PaginatedExams<ExamGradeScaleGroup>>(`${BASE}/grade-scale-groups/?page_size=200`);
}

export async function createGradeScaleGroup(body: Partial<ExamGradeScaleGroup>) {
  return postJson<ExamGradeScaleGroup>("/grade-scale-groups/", body);
}

export async function updateGradeScaleGroup(id: number, body: Partial<ExamGradeScaleGroup>) {
  return postJson<ExamGradeScaleGroup>(`/grade-scale-groups/${id}/`, body, "PATCH");
}

export async function deleteGradeScaleGroup(id: number) {
  return deleteRequest(`/grade-scale-groups/${id}/`);
}

export function useExamGradeScaleBands(groupId: number | null) {
  return useFetch<PaginatedExams<ExamGradeScale>>(
    groupId ? `${BASE}/grade-scales/?group=${groupId}&page_size=200` : "",
    [groupId],
  );
}

/** Replaces the whole table in one step: it is saved completely or left as it was. */
export async function saveGradeBands(groupId: number, bands: Array<Omit<Partial<ExamGradeScale>, "id" | "group">>) {
  return postJson<ExamGradeScale[]>(`/grade-scale-groups/${groupId}/bands/`, { bands }, "PUT");
}

export async function createGradeScaleBand(body: Partial<ExamGradeScale>) {
  return postJson<ExamGradeScale>("/grade-scales/", body);
}

export async function updateGradeScaleBand(id: number, body: Partial<ExamGradeScale>) {
  return postJson<ExamGradeScale>(`/grade-scales/${id}/`, body, "PATCH");
}

export async function deleteGradeScaleBand(id: number) {
  return deleteRequest(`/grade-scales/${id}/`);
}

// ─── Exam Setup ───────────────────────────────────────────────────────────────
export function useExamSetupCriteria() {
  return useFetch<ExamSetupCriteria>(`${BASE}/exam-setup/index/`);
}

export async function searchExamSetup(params: {
  class_id: number; section: number; subject: number; exam_term_id: number;
}): Promise<ExamSetupSearchResponse> {
  const q = new URLSearchParams({
    class: String(params.class_id),
    section: String(params.section),
    subject: String(params.subject),
    exam_term_id: String(params.exam_term_id),
  });
  return apiRequestWithRefresh<ExamSetupSearchResponse>(`${BASE}/exam-setup/search/?${q.toString()}`, { method: "GET" });
}

export async function storeExamSetup(payload: {
  class_id: number; section: number; subject: number; exam_term_id: number;
  total_exam_mark: string; totalMark: string; exam_title: string[]; exam_mark: string[];
}) {
  return postJson<{ message: string }>("/exam-setup/store/", payload);
}

export async function cloneExamSetup(payload: {
  from_exam_term_id: number; to_exam_term_id: number; class_id: number; section: number; subject?: number;
}) {
  return postJson<{ message: string; cloned_count: number }>("/exam-setup/clone/", payload);
}

export function useExamSetupSubjectsByClass(classId: number | null) {
  return useFetch<SubjectOption[]>(classId ? `${BASE}/exam-setup/subjects/?class_id=${classId}` : "", [classId]);
}

export interface ExamSetupAnalyticsRow {
  class_id: number;
  class_name: string;
  section_id: number;
  section_name: string;
  student_count: number;
  has_teacher: boolean;
}

export function useExamSetupAnalytics() {
  return useFetch<ExamSetupAnalyticsRow[]>(`${BASE}/exam-setup/analytics/`);
}

/** The whole setup of an exam, and a suggestion for every class taken from `like` (0: start afresh). */
export function fetchExamPlan(examId: number, like?: number) {
  return apiRequestWithRefresh<ExamPlan>(`${BASE}/exam-setup/plan/?exam=${examId}${like === undefined ? "" : `&like=${like}`}`, { method: "GET" });
}

export function saveExamPlan(examId: number, token: string, classes: PlanBlock[]) {
  return postJson<ExamPlan>("/exam-setup/plan/", { exam: examId, token, classes });
}

export interface ConfiguredExamRow {
  id: number;
  exam_name: string;
  classes: string;
  status: string;
  class_ids: number[];
}

export async function fetchConfiguredExams() {
  return apiRequestWithRefresh<{ items: ConfiguredExamRow[] }>(`${BASE}/exam-setup/list/`, { method: "GET" });
}

export async function deleteExamSetup(examTermId: number) {
  return deleteRequest(`/exam-setup/delete/${examTermId}/`);
}

export async function openExamForMarksEntry(examTermId: number) {
  return postJson<{ detail?: string }>("/exam-open-marks-entry/", { exam_term_id: examTermId });
}

// ─── Schedule & Logistics ─────────────────────────────────────────────────────
export function useExamScheduleCriteria() {
  return useFetch<ExamScheduleCriteria>(`${BASE}/exam-schedule/index/`);
}

export function useExamHolidays(month?: number, year?: number) {
  const q = month && year ? `?month=${month}&year=${year}` : "";
  return useFetch<HolidayItem[]>(`${BASE}/holidays/${q}`, [month, year]);
}

export function useExamRooms() {
  return useFetch<RoomOption[]>(`${BASE}/exam-rooms/`);
}

export interface ExamRoutineFilters {
  date: string; exam_type_id?: number; class_id?: number; section_id?: number; room_id?: number;
}

export function useExamRoutines(filters: ExamRoutineFilters) {
  const q = new URLSearchParams({ date: filters.date });
  if (filters.exam_type_id) q.set("exam_type_id", String(filters.exam_type_id));
  if (filters.class_id) q.set("class_id", String(filters.class_id));
  if (filters.section_id) q.set("section_id", String(filters.section_id));
  if (filters.room_id) q.set("room_id", String(filters.room_id));
  return useFetch<ExamRoutineRow[]>(
    filters.date ? `${BASE}/exam-command-center/?${q.toString()}` : "",
    [filters.date, filters.exam_type_id, filters.class_id, filters.section_id, filters.room_id],
  );
}

export interface ExamRoutinePayload {
  exam_type_id: number; class_id: number; section_id?: number | null; subject: number;
  teacher_id?: number | null; period?: number | null; exam_date: string;
  start_time: string; end_time: string; room?: string; room_id?: number | null;
}

export async function createExamRoutine(payload: ExamRoutinePayload) {
  return postJson<ExamRoutineRow>("/exam-command-center/", payload);
}

export async function updateExamRoutine(id: number, payload: ExamRoutinePayload) {
  return postJson<ExamRoutineRow>(`/exam-command-center/${id}/`, payload, "PUT");
}

export async function deleteExamRoutine(id: number) {
  return deleteRequest(`/exam-command-center/${id}/`);
}

export function useAdmitCardSetting() {
  return useFetch<{ setting: AdmitCardSetting }>(`${BASE}/exam-plan/admit-card/setting/`);
}

export async function saveAdmitCardSetting(body: Partial<AdmitCardSetting>) {
  return postJson<{ message: string; setting: AdmitCardSetting }>("/exam-plan/admit-card/setting/", body);
}

export function useAdmitCardIndex() {
  return useFetch<{ exams: ExamTypeOption[]; classes: ClassOption[]; sections: SectionOption[] }>(
    `${BASE}/exam-plan/admit-card/`,
  );
}

export async function searchAdmitCard(payload: { exam: number; class_id: number; section: number }) {
  return postJson<{ exam_id: number; class_id: number; section_id: number; records: ExamPlanStudentRecord[]; papers: ExamPaperDay[]; old_admit_ids: number[] }>(
    "/exam-plan/admit-card/search/",
    payload,
  );
}

export async function generateAdmitCard(exam_type_id: number, data: Record<string, unknown>) {
  return postJson<{ message: string; created_count: number }>("/exam-plan/admit-card/generate/", { exam_type_id, data });
}

export function useSeatPlanSetting() {
  return useFetch<{ setting: SeatPlanSetting }>(`${BASE}/exam-plan/seat-plan/setting/`);
}

export async function saveSeatPlanSetting(body: Partial<SeatPlanSetting>) {
  return postJson<{ message: string; setting: SeatPlanSetting }>("/exam-plan/seat-plan/setting/", body);
}

export function useSeatPlanIndex() {
  return useFetch<{ exams: ExamTypeOption[]; classes: ClassOption[]; sections: SectionOption[] }>(
    `${BASE}/exam-plan/seat-plan/`,
  );
}

export async function searchSeatPlan(payload: { exam: number; class_id: number; section: number }) {
  return postJson<{ exam_id: number; class_id: number; section_id: number; records: ExamPlanStudentRecord[]; seat_plan_ids: number[] }>(
    "/exam-plan/seat-plan/search/",
    payload,
  );
}

export async function generateSeatPlan(exam_type_id: number, data: Record<string, unknown>) {
  return postJson<{ message: string; created_count: number }>("/exam-plan/seat-plan/generate/", { exam_type_id, data });
}

export function useOnlineExamIndex() {
  return useFetch<OnlineExamIndexResponse>(`${BASE}/online-exam/`);
}

export interface OnlineExamPayload {
  title: string;
  class_id: number;
  section: number[];
  subject: number;
  date: string;
  start_time: string;
  end_time: string;
  percentage?: string;
  instruction?: string;
  auto_mark: boolean;
}

export async function createOnlineExam(payload: OnlineExamPayload) {
  return postJson<{ message: string }>("/online-exam/store/", payload);
}

export async function updateOnlineExam(payload: OnlineExamPayload & { id: number }) {
  return postJson<{ message: string }>("/online-exam/update/", payload);
}

export async function deleteOnlineExam(id: number) {
  return postJson<{ message: string }>("/online-exam/delete/", { id });
}

export async function publishOnlineExam(id: number) {
  return apiRequestWithRefresh<{ message: string }>(`${BASE}/online-exam/publish/${id}/`, { method: "GET" });
}

export async function cancelPublishOnlineExam(id: number) {
  return apiRequestWithRefresh<{ message: string }>(`${BASE}/online-exam/publish-cancel/${id}/`, { method: "GET" });
}

// ─── Conduct & Marks ──────────────────────────────────────────────────────────
export function useExamAttendanceCriteria() {
  return useFetch<ExamAttendanceCriteria>(`${BASE}/exam-attendance/index/`);
}

export async function searchExamAttendanceCreate(payload: {
  exam: number; subject: number; class_id: number; section?: number; exam_date?: string;
}) {
  return postJson<{ students: ExamAttendanceStudentRow[]; search_info: Record<string, string> }>(
    "/exam-attendance/create-search/",
    { exam: payload.exam, subject: payload.subject, class_id: payload.class_id, section: payload.section, exam_date: payload.exam_date },
  );
}

export async function storeExamAttendance(payload: {
  exam_id: number; subject_id: number; class_id: number; section_id?: number | null;
  attendance: Record<string, { student: number; class?: number; section?: number; attendance_type: "P" | "A" }>;
}) {
  return postJson<{ message: string }>("/exam-attendance/store/", payload);
}

export async function searchExamAttendanceReport(payload: { exam: number; subject: number; class_id: number; section?: number }) {
  return postJson<{ exam_attendance_childs: ExamAttendanceStudentRow[] }>(
    "/exam-attendance/report-search/",
    { exam: payload.exam, subject: payload.subject, class_id: payload.class_id, section: payload.section },
  );
}

export function useExamMarksProgress(examId: number | null, classId?: number, sectionId?: number) {
  const q = new URLSearchParams();
  if (examId) q.set("exam", String(examId));
  if (classId) q.set("class_id", String(classId));
  if (sectionId) q.set("section", String(sectionId));
  return useFetch<ExamMarksProgressSummary>(examId ? `${BASE}/exam-marks/progress-summary/?${q.toString()}` : "", [examId, classId, sectionId]);
}

/** Every class of an exam: roll call, marks, checks and how far its result is. */
export function useExamOverview(examId: number | null) {
  return useFetch<{ sections: ExamSectionOverview[] }>(examId ? `${BASE}/exam-marks/overview/?exam=${examId}` : "", [examId]);
}

/** The same for one class, with every student's marks. */
export function useExamSectionSheet(examId: number | null, classId: number | null, sectionId: number | null) {
  return useFetch<ExamSectionSheet>(
    examId && classId && sectionId ? `${BASE}/exam-marks/overview/?exam=${examId}&class_id=${classId}&section=${sectionId}` : "",
    [examId, classId, sectionId],
  );
}

export async function remindMissingMarks(payload: { exam: number; class_id?: number; section?: number | null; subject?: number }) {
  return postJson<{ reminded: string[]; without_teacher: string[]; closed: boolean }>("/exam-marks/overview/", payload);
}

/** What a timetable draft starts from: classes, subjects and the hours the school usually has. */
export function useDraftStart(examId: number | null) {
  return useFetch<ExamDraftStart>(examId ? `${BASE}/exam-schedule/draft/?exam=${examId}` : "");
}

/** A whole timetable worked out by the server. Nothing is stored. */
export const draftExamTimetable = (wishes: ExamDraftWishes) => postJson<ExamDraft>("/exam-schedule/draft/", wishes);

/** Stores the draft that was shown; `token` says which one that was. */
export const saveExamTimetable = (wishes: ExamDraftWishes, token: string) =>
  postJson<{ saved: number; moved: number }>("/exam-schedule/draft/", { ...wishes, save: true, token });

export function useExamSeating(examId: number, day: string) {
  return useFetch<ExamRoomSeats[]>(day ? `${BASE}/exam-schedule/seating/?exam=${examId}&date=${day}` : "");
}

/** Admit cards for every class of the exam at once. */
export const makeAllAdmitCards = (examId: number) =>
  postJson<{ made: number; already: number; held_back: number; without_days: number }>("/exam-plan/admit-card/make-all/", { exam: examId });

/** The days of an exam, and what is in each other's way from today on. `exam` says whose days they are. */
export function useExamDays(examId: number | null) {
  return useFetch<ExamDays>(examId ? `${BASE}/exam-schedule/clashes/?exam=${examId}` : "", [examId]);
}

export async function settleExamClashes(payload: { id: string; agreed: string } | { all: true; exam: number }) {
  return postJson<{ done: string[] }>("/exam-schedule/clashes/", payload);
}

export async function searchExamMarksReport(payload: { exam: number; subject: number; class_id: number; section?: number }) {
  return postJson<{ marks_registers: ExamMarkRegisterRow[]; marks_entry_form: { id: number; exam_title: string; exam_mark: string }[]; search_info: Record<string, string> }>(
    "/exam-marks/report-search/",
    { exam: payload.exam, subject: payload.subject, class_id: payload.class_id, section: payload.section },
  );
}

export async function searchExamMarksCreate(payload: { exam: number; subject: number; class_id: number; section?: number }) {
  return postJson<{ students: ExamMarksCreateStudentRow[]; is_locked: boolean; marks_entry_form: ExamMarksEntryComponent[]; search_info: Record<string, string> }>(
    "/exam-marks/create-search/",
    { exam: payload.exam, subject: payload.subject, class_id: payload.class_id, section: payload.section },
  );
}

/** One student's row in the `markStore` map read by ExamMarksRegisterStoreAPIView. */
export interface ExamMarksStoreRow {
  student: number;
  section: number | null;
  marks: Record<string, string>;
  teacher_remarks: string;
  absent_students: number[];
}

export async function storeExamMarks(payload: {
  exam_id: number; class_id: number; section_id?: number | null; subject_id: number; markStore: Record<string, ExamMarksStoreRow>;
}) {
  return postJson<{ message: string; saved: number; not_entered: number; partly_entered: number }>("/exam-marks/store/", payload);
}

/** Ready remarks for the marks sheet on the screen; nothing is saved. */
export async function suggestExamRemarks(payload: {
  exam: number; subject: number; class_id: number; section?: number; students: { student: number; marks: Record<string, string>; absent: boolean }[];
}) {
  return postJson<{ remarks: Record<string, string[]> }>("/exam-marks/remarks/", payload);
}

/** Lets the teacher change a handed-in marks sheet again. */
export async function unlockExamMarks(payload: { exam: number; subject: number; class_id: number; section?: number }) {
  return postJson<{ unlocked: number }>("/exam-marks/unlock/", payload);
}

// ─── Results & Reports ─────────────────────────────────────────────────────────
export function useExamResultPublishCriteria() {
  return useFetch<{ exams: ExamTypeOption[]; classes: ClassOption[]; sections: SectionOption[] }>(
    `${BASE}/exam-result-publish/index/`,
  );
}

export async function searchExamResultPublish(payload: { exam: number; class_id: number; section?: number }) {
  return postJson<ExamResultPublishSearchResponse>("/exam-result-publish/search/", {
    exam: payload.exam,
    class_id: payload.class_id,
    section: payload.section,
  });
}

export async function storeExamResultPublish(payload: { exam_id: number; class_id: number; section_id?: number | null }) {
  return postJson<{ message: string }>("/exam-result-publish/store/", payload);
}

export async function signoffExamResultPublish(payload: { exam_id: number; class_id: number; section_id?: number | null }) {
  return postJson<ExamResultPublish>("/exam-result-publish/signoff/", payload);
}

export function useReportCardSetting() {
  return useFetch<{ setting: ReportCardSetting }>(`${BASE}/exam-result-publish/report-card-setting/`);
}

export async function saveReportCardSetting(body: Partial<ReportCardSetting>) {
  return postJson<{ message: string; setting: ReportCardSetting }>("/exam-result-publish/report-card-setting/", body);
}

export interface ModerationFlagFilters {
  exam_term?: number; school_class?: number; section?: number; status?: string;
}

export function useModerationFlags(filters: ModerationFlagFilters = {}) {
  const q = new URLSearchParams({ page_size: "100" });
  if (filters.exam_term) q.set("exam_term", String(filters.exam_term));
  if (filters.school_class) q.set("school_class", String(filters.school_class));
  if (filters.section) q.set("section", String(filters.section));
  if (filters.status) q.set("status", filters.status);
  return useFetch<PaginatedExams<ModerationFlag>>(
    `${BASE}/result-publish-moderation-flags/?${q.toString()}`,
    [filters.exam_term, filters.school_class, filters.section, filters.status],
  );
}

export async function approveModerationFlag(id: number) {
  return postJson<ModerationFlag>(`/result-publish-moderation-flags/${id}/approve/`, {});
}

export async function rejectModerationFlag(id: number) {
  return postJson<ModerationFlag>(`/result-publish-moderation-flags/${id}/reject/`, {});
}

export function useExamReportIndex() {
  return useFetch<{ exams: ExamTypeOption[]; classes: ClassOption[]; sections: SectionOption[]; students: ExamReportStudentOption[] }>(
    `${BASE}/exam-report/index/`,
  );
}

export async function searchExamMerit(payload: { exam: number; class_id: number; section?: number }) {
  return postJson<{ search_info: Record<string, string>; merit_list: MeritListRow[] }>(
    "/exam-report/merit-search/",
    { exam: payload.exam, class_id: payload.class_id, section: payload.section },
  );
}

export async function searchExamStudentReport(payload: { exam: number; class_id: number; section?: number; student: number }) {
  return postJson<StudentReportResponse>("/exam-report/student-search/", {
    exam: payload.exam,
    class_id: payload.class_id,
    section: payload.section,
    student: payload.student,
  });
}

// ─── Command Center ───────────────────────────────────────────────────────────
export function useExamCommandCenterSummary(examId: number | null, ready = true, fresh?: unknown) {
  return useFetch<CommandCenterSummary>(ready ? `${BASE}/exam-command-center/summary/${examId ? `?exam=${examId}` : ""}` : "", [fresh]);
}
