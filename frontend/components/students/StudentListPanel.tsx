"use client";

import Link from "next/link";
import type { HubEvent } from "@/components/competitions/inspireHubStore";
import { useSearchParams } from "next/navigation";
import { Manrope, Playfair_Display } from "next/font/google";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Spinner } from "@/components/common/Spinner";
import { PaginationControls } from "@/components/common/PaginationControls";
import { ConfirmationModal } from "@/components/common/ConfirmationModal";
import { apiRequestWithRefresh, apiRequestWithRefreshResponse } from "@/lib/api-auth";
import { buildPaginationQuery, extractListData, extractPaginationMeta, type ListApiResponse } from "@/lib/pagination";
import { usePersistentPagination } from "@/hooks/usePersistentPagination";
import { pluralize } from "@/lib/utils/pluralize";

const playfairDisplay = Playfair_Display({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-playfair-display",
});

const manrope = Manrope({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-manrope",
});

type StudentRow = {
  id: number;
  admission_no: string;
  roll_no?: string;
  first_name: string;
  last_name?: string;
  date_of_birth?: string | null;
  phone?: string;
  gender?: "male" | "female" | "other";
  current_class?: number | null;
  current_section?: number | null;
  guardian_name?: string;
  guardian_phone?: string;
  guardian_details?: {
    full_name?: string;
    phone?: string;
  } | null;
  guardians?: Array<{ id: number; full_name: string; relation: string; phone: string; is_primary?: boolean }>;
  status?: string;
  is_deleted?: boolean;
  is_active: boolean;
  is_disabled: boolean;
};

type StudentDetail = StudentRow & {
  email?: string;
  address_line?: string;
  city?: string;
  district?: string;
  state?: string;
  pincode?: string;
  academic_year_name?: string;
  admission_type?: string;
  guardian_relation?: string;
};

type StudentSummaryResponse = {
  success?: boolean;
  message?: string;
  data?: {
    total_count?: number;
    active_count?: number;
    inactive_count?: number;
    archived_count?: number;
    new_count?: number;
    new_last_7_days_count?: number;
    docs_pending_count?: number;
  };
};

type SchoolClass = { id: number; name?: string; class_name?: string; total_students?: number; sections?: Array<{ id: number; name?: string; section_name?: string; student_count?: number }> };
type Section = { id: number; school_class: number; name?: string; section_name?: string; student_count?: number };
type StatusFilter = "all" | "active" | "inactive" | "archived" | "new" | "docs";

// Synthetic section id for students who have a class but no section assigned.
// Real section ids are always positive, so -1 never collides with a real one.
const UNASSIGNED_SECTION_ID = -1;

async function apiGet<T>(path: string): Promise<T> {
  // silent401: this page fires several concurrent read calls on mount (classes,
  // sections, summary stats, the list itself). A stray/transient 401 on any one
  // of them shouldn't force-logout the whole session — only a genuinely expired
  // session (surfaced via the inline "Session expired" error below, or hit on an
  // actual submit action elsewhere on this page) should send the user to /login.
  return apiRequestWithRefresh<T>(path, { headers: { "Content-Type": "application/json" }, silent401: true });
}

async function apiPatch<T>(path: string, payload: unknown): Promise<T> {
  return apiRequestWithRefresh<T>(path, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

async function apiPost<T>(path: string, payload?: unknown): Promise<T> {
  return apiRequestWithRefresh<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: payload ? JSON.stringify(payload) : undefined,
  });
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (!error || typeof error !== "object") {
    return fallback;
  }
  const details = (error as { details?: { message?: string } }).details;
  if (details?.message) {
    return details.message;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

function fullName(row: StudentRow) {
  return `${row.first_name || ""} ${row.last_name || ""}`.trim() || "-";
}

function formatDate(value?: string | null) {
  if (!value) return "-";
  // Parse YYYY-MM-DD safely without timezone shift
  const parts = String(value).slice(0, 10).split('-');
  if (parts.length === 3) {
    const [y, m, d] = parts;
    return `${d}/${m}/${y}`;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-GB'); // DD/MM/YYYY
}

function normalizeLabel(label: string, fallback: number) {
  const text = String(label || "").trim();
  return text || String(fallback);
}

/** Prefixes plain section identifiers like "A", "B", "1" with "Section " for display. */
function formatSectionLabel(label: string, fallback: number): string {
  const text = String(label || "").trim() || String(fallback);
  if (/^unassigned$/i.test(text)) return "Unassigned";
  if (/^section\b/i.test(text)) return text;
  return `Section ${text}`;
}

/** Converts class names like "1", "2" → "Grade 1", "Grade 2"; keeps LKG/UKG/etc as-is */
function formatClassLabel(label: string, id: number): string {
  const text = String(label || "").trim();
  if (!text) return `Class ${id}`;
  const num = Number(text);
  if (!isNaN(num) && num > 0 && num <= 12) return `Grade ${num}`;
  return text;
}

function formatCount(value: number) {
  return new Intl.NumberFormat("en-IN").format(Math.max(0, value));
}

function formatAgeFromDob(value?: string | null) {
  if (!value) return "-";
  const dob = new Date(value);
  if (Number.isNaN(dob.getTime())) return "-";
  const now = new Date();
  let age = now.getFullYear() - dob.getFullYear();
  const monthDiff = now.getMonth() - dob.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < dob.getDate())) {
    age -= 1;
  }
  return `${Math.max(0, age)} yrs`;
}

function resolvePrimaryGuardian(row: StudentRow) {
  if (!row.guardians?.length) return undefined;
  return row.guardians.find((g) => g.is_primary) || row.guardians[0];
}

function resolveGuardianName(row: StudentRow) {
  return row.guardian_name || row.guardian_details?.full_name || resolvePrimaryGuardian(row)?.full_name || "Not linked";
}

function resolveGuardianPhone(row: StudentRow) {
  return row.guardian_phone || row.guardian_details?.phone || resolvePrimaryGuardian(row)?.phone || "-";
}

export function StudentListPanel() {
  const searchParams = useSearchParams();
  const { page, pageSize, setPage, setPageSize } = usePersistentPagination("students.list", 1, 25);
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [search, setSearch] = useState(() => searchParams?.get('search') ?? "");
  const [highlightId] = useState<number | null>(() => {
    const v = searchParams?.get('highlight');
    return v ? Number(v) : null;
  });
  const highlightRef = useRef<HTMLDivElement | null>(null);
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [classFilter, setClassFilter] = useState("");
  const [sectionFilter, setSectionFilter] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [exportAllBusy, setExportAllBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [loadingStats, setLoadingStats] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [totalCount, setTotalCount] = useState(0);
  const [totalEnrolledCount, setTotalEnrolledCount] = useState(0);
  const [activeCount, setActiveCount] = useState(0);
  const [inactiveCount, setInactiveCount] = useState(0);
  const [archivedCount, setArchivedCount] = useState(0);
  const [newCount, setNewCount] = useState(0);
  const [newLast7DaysCount, setNewLast7DaysCount] = useState<number | null>(null);
  const [docsPendingCount, setDocsPendingCount] = useState(0);
  const [refreshTick, setRefreshTick] = useState(0);
  const [viewDrawerOpen, setViewDrawerOpen] = useState(false);
  const [viewStudentId, setViewStudentId] = useState<number | null>(null);
  const [viewStudent, setViewStudent] = useState<StudentDetail | null>(null);
  const [viewLoading, setViewLoading] = useState(false);
  const [viewError, setViewError] = useState("");
  const [viewTogglingStatus, setViewTogglingStatus] = useState(false);
  const [filterPanelOpen, setFilterPanelOpen] = useState(true);
  const [browsePanelOpen, setBrowsePanelOpen] = useState(true);
  const [filterApplied, setFilterApplied] = useState(false);
  const [academicYear, setAcademicYear] = useState("2026-27");
  const [specialFilter, setSpecialFilter] = useState<"" | "special" | "allergy" | "meds">("");
  const [openClasses, setOpenClasses] = useState<Set<number>>(new Set());
  const [activeSectionMap, setActiveSectionMap] = useState<Map<number, number>>(new Map());
  const [classSectionStudents, setClassSectionStudents] = useState<Map<string, StudentRow[]>>(new Map());
  const [classSectionLoading, setClassSectionLoading] = useState<Set<string>>(new Set());
  // Classes that have at least one student with no section assigned — these get a
  // synthetic "Unassigned" section so those students still appear in the accordion.
  const [classesWithUnassigned, setClassesWithUnassigned] = useState<Set<number>>(new Set());
  // Per-section page state for the in-accordion student list pagination.
  const [sectionPage, setSectionPage] = useState<Map<string, number>>(new Map());
  const SECTION_PAGE_SIZE = 10;
  const setSecPage = (key: string, p: number) => {
    setSectionPage((prev) => {
      const next = new Map(prev);
      if (p <= 1) next.delete(key); else next.set(key, p);
      return next;
    });
  };
  const [showWholeSchool, setShowWholeSchool] = useState(false);
  const [drawerTab, setDrawerTab] = useState<"profile" | "academic" | "attendance" | "fees" | "achievements">("profile");
  const [drawerAttendance, setDrawerAttendance] = useState<Array<{ id: number; attendance_date: string; status?: string; remarks?: string }>>([]);
  const [drawerAttendanceLoading, setDrawerAttendanceLoading] = useState(false);
  const [drawerAttendanceError, setDrawerAttendanceError] = useState("");
  const [studentEvents, setStudentEvents] = useState<HubEvent[]>([]);
  const [achievementsAiReview, setAchievementsAiReview] = useState("");
  const [achievementsAiBusy, setAchievementsAiBusy] = useState(false);
  const [achievementsAiError, setAchievementsAiError] = useState("");
  const [achievementsAiEditing, setAchievementsAiEditing] = useState(false);
  // Club membership management in drawer
  const [drawerStudentClubs, setDrawerStudentClubs] = useState<Array<{ clubId: number; name: string; emoji: string; color: string; bgColor: string; role: string }>>([]);
  const [drawerAllClubs, setDrawerAllClubs] = useState<Array<{ id: number; name: string; emoji: string; color: string; bgColor: string }>>([]);
  const [drawerClubsLoading, setDrawerClubsLoading] = useState(false);
  const [clubAddOpen, setClubAddOpen] = useState(false);
  const [clubAddTarget, setClubAddTarget] = useState("");
  const [clubSaving, setClubSaving] = useState(false);
  const [attViewYear, setAttViewYear] = useState(() => new Date().getFullYear());
  const [attViewMonth, setAttViewMonth] = useState(() => new Date().getMonth());
  const [attOpenOverall, setAttOpenOverall] = useState(true);
  const [attOpenCalendar, setAttOpenCalendar] = useState(false);
  const [attOpenIncidents, setAttOpenIncidents] = useState(false);
  // Academic year start year for the attendance drawer (e.g. 2025 means 2025-26)
  const [drawerAcYearStartYear, setDrawerAcYearStartYear] = useState(() => {
    const now = new Date();
    return now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  });
  // Build fetch URL for given student + academic year (June–May range)
  const drawerAttFetchUrl = (studentId: number, acStartYear: number) => {
    const from = `${acStartYear}-06-01`;
    const to = `${acStartYear + 1}-05-31`;
    return `/api/v1/attendance/student-attendance/?student_id=${studentId}&date_from=${from}&date_to=${to}&page_size=1000`;
  };

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (statusFilter !== "all") n++;
    if (classFilter) n++;
    if (sectionFilter) n++;
    return n;
  }, [statusFilter, classFilter, sectionFilter]);

  const hasAnyFilter = activeFilterCount > 0 || debouncedSearch.length > 0;

  const applyFiltersGuardRef = useRef(false);

  const clearAllFilters = () => {
    setStatusFilter("all");
    setClassFilter("");
    setSectionFilter("");
    setSearch("");
    setPage(1);
    setSpecialFilter("");
    setAcademicYear("2026-27");
    setFilterApplied(false);
    setClassSectionStudents(new Map());
    setClassesWithUnassigned(new Set());
    setOpenClasses(new Set());
    setActiveSectionMap(new Map());
  };

  const applyFilters = () => {
    setPage(1);
    setClassSectionStudents(new Map()); // bust cache so new filter takes effect
    applyFiltersGuardRef.current = true;
    setFilterApplied(true);
    setRefreshTick((n) => n + 1);
  };

  // When any filter input changes, mark filters as dirty so the accordion is
  // hidden until the user clicks Apply again. The guard ref skips the reset on
  // the render cycle immediately following an applyFilters() call so preset
  // clicks (which change a filter input AND apply in one go) still work.
  useEffect(() => {
    if (applyFiltersGuardRef.current) {
      applyFiltersGuardRef.current = false;
      return;
    }
    setFilterApplied(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch, statusFilter, classFilter, sectionFilter, specialFilter, academicYear]);

  // Confirmation modal — gates destructive actions (Activate / Deactivate)
  // behind a clear "are you sure?" prompt.
  type PendingConfirm = {
    title: string;
    message: string;
    details?: string;
    confirmLabel: string;
    variant: "danger" | "primary";
    execute: () => Promise<void>;
  };
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [confirming, setConfirming] = useState(false);

  // Reason-required confirmation (Deactivate / Archive). Shared by bulk + drawer.
  type PendingReason = {
    title: string;
    message: string;
    details?: string;
    presets: string[];
    confirmLabel: string;
    variant: "danger" | "primary";
    execute: (reason: string) => Promise<void>;
  };
  const DEACTIVATE_REASONS = [
    "Long absence",
    "Medical leave",
    "Disciplinary action",
    "Parent requested",
    "Documents incomplete",
    "Fees pending",
  ];
  const ARCHIVE_REASONS = [
    "Withdrawn permanently",
    "Transferred to another school",
    "Graduated / completed",
    "Duplicate record",
    "Erroneous entry",
    "Long-term inactive",
  ];
  const [pendingReason, setPendingReason] = useState<PendingReason | null>(null);
  const [reasonPick, setReasonPick] = useState<string>("");
  const [reasonText, setReasonText] = useState<string>("");
  const [reasonBusy, setReasonBusy] = useState(false);
  const openReasonModal = (cfg: PendingReason) => {
    setReasonPick("");
    setReasonText("");
    setPendingReason(cfg);
  };
  const finalReason = (reasonPick && reasonText.trim()) ? `${reasonPick} — ${reasonText.trim()}`
    : (reasonPick || reasonText.trim());
  const aiHelpReason = () => {
    if (!reasonPick) {
      setReasonText("Please select a reason chip first so I can draft a concise note for you.");
      return;
    }
    const templates: Record<string, string> = {
      "Long absence": "Marking inactive due to extended unexplained absence beyond the school's allowed limit. Status will be revisited once the student returns and parent communication is restored.",
      "Medical leave": "Inactive on account of medical leave. Documentation has been verified; record will be reactivated upon medical clearance and resumption.",
      "Disciplinary action": "Status changed pursuant to disciplinary committee review. Reactivation conditional on completion of corrective measures and parent meeting.",
      "Parent requested": "Status updated at the explicit request of the parent/guardian. Communication on file; can be reactivated on parent confirmation.",
      "Documents incomplete": "Marking inactive pending submission of mandatory enrollment documents. Account will be reactivated immediately on document verification.",
      "Fees pending": "Inactive due to unresolved outstanding fees beyond the grace window. Will be reactivated on payment confirmation by the accounts team.",
      "Withdrawn permanently": "Student has formally withdrawn from the institution. Record archived for compliance and historical reference.",
      "Transferred to another school": "Student transferred to another institution; transfer certificate issued. Record archived for the academic year.",
      "Graduated / completed": "Student successfully completed the program. Record archived to alumni status for reference and reporting.",
      "Duplicate record": "This entry is a duplicate of an existing student record and is being archived to maintain data integrity. Active record retained.",
      "Erroneous entry": "Record archived as it was created in error. No academic activity recorded against this entry.",
      "Long-term inactive": "Archived after extended period of inactivity with no parent contact or attendance. Eligible for restoration on family re-engagement.",
    };
    setReasonText(templates[reasonPick] ?? `Status update on account of ${reasonPick.toLowerCase()}.`);
  };
  const runPendingReason = async () => {
    if (!pendingReason || !finalReason.trim()) return;
    try {
      setReasonBusy(true);
      await pendingReason.execute(finalReason.trim());
    } finally {
      setReasonBusy(false);
      setPendingReason(null);
      setReasonPick("");
      setReasonText("");
    }
  };

  const runPendingConfirm = async () => {
    if (!pendingConfirm) return;
    try {
      setConfirming(true);
      await pendingConfirm.execute();
    } finally {
      setConfirming(false);
      setPendingConfirm(null);
    }
  };

  const filteredSections = useMemo(
    () => sections.filter((item) => !classFilter || String(item.school_class) === classFilter),
    [sections, classFilter],
  );

  const classMap = useMemo(
    () => new Map(classes.map((item) => [item.id, formatClassLabel(String(item.name || item.class_name || ""), item.id)])),
    [classes],
  );
  const sectionMap = useMemo(
    () => new Map(sections.map((item) => [item.id, formatSectionLabel(String(item.name || item.section_name || ""), item.id)])),
    [sections],
  );

  const classSectionsMap = useMemo(() => {
    const map = new Map<number, Section[]>();
    for (const sec of sections) {
      if (!map.has(sec.school_class)) map.set(sec.school_class, []);
      map.get(sec.school_class)!.push(sec);
    }
    // Append a synthetic "Unassigned" section to any class that has students
    // without a section, so those students remain visible in the accordion.
    classesWithUnassigned.forEach((classId) => {
      if (!map.has(classId)) map.set(classId, []);
      map.get(classId)!.push({ id: UNASSIGNED_SECTION_ID, school_class: classId, name: "Unassigned" });
    });
    return map;
  }, [sections, classesWithUnassigned]);

  const loadClassSection = async (classId: number, sectionId: number) => {
    const key = `${classId}-${sectionId}`;
    if (classSectionStudents.has(key) || classSectionLoading.has(key)) return;
    setClassSectionLoading((prev) => new Set([...prev, key]));
    try {
      // Load the FULL roster for this class+section (across statuses) so the
      // accordion badges (students / active / docs / special) reflect the true
      // class composition. Status / special filters are applied client-side via
      // `matchesFilter` for visibility — they do NOT scope this fetch.
      const unassigned = sectionId === UNASSIGNED_SECTION_ID;
      const query = buildPaginationQuery(1, 200, {
        current_class: String(classId),
        // The synthetic "Unassigned" bucket has no real section id — fetch the
        // whole class and keep only the students with no section client-side.
        current_section: unassigned ? undefined : String(sectionId),
        search: debouncedSearch || undefined,
        include_deleted: "true",
      });
      const payload = await apiGet<ListApiResponse<StudentRow>>(`/api/v1/students/students/?${query}`);
      let items = extractListData(payload);
      if (unassigned) {
        items = items.filter((row) => !row.current_section);
        // Reveal the synthetic "Unassigned" tab for this class once we know it
        // actually has section-less students.
        if (items.length > 0) setClassesWithUnassigned((prev) => new Set(prev).add(classId));
      }
      setClassSectionStudents((prev) => new Map(prev).set(key, items));
    } catch {
      setClassSectionStudents((prev) => new Map(prev).set(key, []));
    } finally {
      setClassSectionLoading((prev) => { const s = new Set(prev); s.delete(key); return s; });
    }
  };

  const toggleClass = (classId: number) => {
    setOpenClasses((prev) => {
      const next = new Set(prev);
      if (next.has(classId)) {
        next.delete(classId);
      } else {
        next.add(classId);
        // Probe for section-less students so the synthetic "Unassigned" tab
        // appears even on the lazy (non-Apply) browse path.
        void loadClassSection(classId, UNASSIGNED_SECTION_ID);
        const secs = classSectionsMap.get(classId) || [];
        if (secs.length > 0) {
          // Prefer the first section that already has loaded students so the
          // class doesn't open on an empty tab when the pupils sit elsewhere
          // (e.g. the synthetic "Unassigned" section).
          const preferred = secs.find((s) => (classSectionStudents.get(`${classId}-${s.id}`) || []).length > 0) ?? secs[0];
          setActiveSectionMap((sm) => {
            if (sm.has(classId)) return sm;
            void loadClassSection(classId, preferred.id);
            return new Map(sm).set(classId, preferred.id);
          });
        }
      }
      return next;
    });
  };

  const switchSection = (classId: number, sectionId: number) => {
    setActiveSectionMap((prev) => new Map(prev).set(classId, sectionId));
    void loadClassSection(classId, sectionId);
  };

  // When filters are applied, fetch ALL students for the eligible classes/sections
  // in a SINGLE request and group client-side by class-section. This is dramatically
  // faster than firing one request per (class, section) pair (was 30+ requests).
  useEffect(() => {
    if (!filterApplied) return;
    if (classes.length === 0 || sections.length === 0) return;
    let cancelled = false;
    (async () => {
      try {
        const eligibleClasses = classFilter ? classes.filter((c) => String(c.id) === classFilter) : classes;
        const eligibleSecs = sectionFilter ? sections.filter((s) => String(s.id) === sectionFilter) : sections;
        // Mark all eligible (class, section) keys as loading
        const allKeys = new Set<string>();
        for (const cls of eligibleClasses) {
          const allSecs = classSectionsMap.get(cls.id) || [];
          const secs = sectionFilter ? allSecs.filter((s) => String(s.id) === sectionFilter) : allSecs;
          for (const sec of secs) allKeys.add(`${cls.id}-${sec.id}`);
        }
        setClassSectionLoading(allKeys);

        const params: Record<string, string | number | boolean | null | undefined> = {
          search: debouncedSearch || undefined,
          include_deleted: "true",
        };
        if (classFilter) params.current_class = classFilter;
        if (sectionFilter) params.current_section = sectionFilter;

        // Page through results until we have everything (backend caps page_size at 1000)
        const items: StudentRow[] = [];
        let pageNum = 1;
        const pageSizeBulk = 500;
        while (true) {
          const query = buildPaginationQuery(pageNum, pageSizeBulk, params);
          const payload = await apiGet<ListApiResponse<StudentRow>>(`/api/v1/students/students/?${query}`);
          if (cancelled) return;
          const batch = extractListData(payload);
          items.push(...batch);
          const next = (payload as unknown as { next?: string | null })?.next;
          if (!next || batch.length === 0) break;
          pageNum += 1;
          if (pageNum > 20) break; // safety
        }

        // Group by class-section
        const grouped = new Map<string, StudentRow[]>();
        for (const k of allKeys) grouped.set(k, []);
        const validClassIds = new Set(eligibleClasses.map((c) => c.id));
        const validSecIds = new Set(eligibleSecs.map((s) => s.id));
        const unassignedClassIds = new Set<number>();
        for (const row of items) {
          const cId = row.current_class;
          const sId = row.current_section;
          if (!cId) continue;
          if (!validClassIds.has(cId)) continue;
          if (!sId) {
            // Student has a class but no section. When a specific section filter
            // is active they can't belong to it, so skip; otherwise bucket them
            // under a synthetic "Unassigned" section so they stay visible.
            if (sectionFilter) continue;
            const k = `${cId}-${UNASSIGNED_SECTION_ID}`;
            if (!grouped.has(k)) grouped.set(k, []);
            grouped.get(k)!.push(row);
            unassignedClassIds.add(cId);
            continue;
          }
          if (!validSecIds.has(sId)) continue;
          const k = `${cId}-${sId}`;
          if (!grouped.has(k)) grouped.set(k, []);
          grouped.get(k)!.push(row);
        }
        setClassSectionStudents(grouped);
        setClassesWithUnassigned(unassignedClassIds);
        setClassSectionLoading(new Set());

        // Auto-open the first eligible class that actually has students, and
        // auto-select the first of its sections that contains students (which
        // may be the synthetic "Unassigned" bucket). (only first time)
        if (openClasses.size === 0) {
          const sectionIdsFor = (classId: number): number[] => {
            const real = classSectionsMap.get(classId) || [];
            const realIds = (sectionFilter ? real.filter((s) => String(s.id) === sectionFilter) : real).map((s) => s.id);
            if (!sectionFilter && unassignedClassIds.has(classId)) realIds.push(UNASSIGNED_SECTION_ID);
            return realIds;
          };
          const firstClass = eligibleClasses.find((c) => sectionIdsFor(c.id).some((sid) => (grouped.get(`${c.id}-${sid}`) || []).length > 0))
            ?? eligibleClasses.find((c) => sectionIdsFor(c.id).length > 0);
          if (firstClass) {
            const secIds = sectionIdsFor(firstClass.id);
            const firstWithStudents = secIds.find((sid) => (grouped.get(`${firstClass.id}-${sid}`) || []).length > 0) ?? secIds[0];
            setOpenClasses(new Set([firstClass.id]));
            setActiveSectionMap(new Map([[firstClass.id, firstWithStudents]]));
          }
        }
      } catch {
        if (!cancelled) {
          setClassSectionLoading(new Set());
        }
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterApplied, classes, sections, refreshTick]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const flash = window.sessionStorage.getItem("students:list:flash");
    if (flash) {
      setSuccess(flash);
      window.sessionStorage.removeItem("students:list:flash");
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  // Auto-open drawer for highlighted student from bot navigation
  useEffect(() => {
    if (!highlightId || students.length === 0) return;
    const match = students.find(s => s.id === highlightId);
    if (match) {
      openViewDrawer(match);
      // Scroll the highlighted row into view
      setTimeout(() => highlightRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 200);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightId, students]);

  useEffect(() => {
    if (sectionFilter && !filteredSections.some((item) => String(item.id) === sectionFilter)) {
      setSectionFilter("");
    }
  }, [filteredSections, sectionFilter]);

  useEffect(() => {
    const loadMeta = async () => {
      try {
        setLoadingMeta(true);
        const [classResult, sectionResult] = await Promise.allSettled([
          apiGet<ListApiResponse<SchoolClass>>("/api/v1/core/classes/?page_size=200"),
          apiGet<ListApiResponse<Section>>("/api/v1/core/sections/?page_size=500"),
        ]);
        const loadedSections = sectionResult.status === "fulfilled" ? extractListData(sectionResult.value) : [];
        setSections(loadedSections);

        if (classResult.status === "fulfilled") {
          const loadedClasses = extractListData(classResult.value);
          setClasses(loadedClasses);
        } else {
          // Classes API failed — log the error and derive stubs from sections
          console.warn("[StudentList] Classes API failed:", classResult.reason);
          if (loadedSections.length > 0) {
            // Build minimal class stubs from unique school_class IDs found in sections
            // so the accordion and dropdown still work. Names will be resolved lazily.
            const uniqueClassIds = [...new Set(loadedSections.map((s) => s.school_class))].sort((a, b) => a - b);
            // Try fetching each class individually as a fallback
            const classFallbacks = await Promise.allSettled(
              uniqueClassIds.map((id) => apiGet<SchoolClass>(`/api/v1/core/classes/${id}/`))
            );
            const resolvedClasses: SchoolClass[] = classFallbacks
              .map((r, i) => r.status === "fulfilled" ? r.value : ({ id: uniqueClassIds[i], name: `Class ${uniqueClassIds[i]}` } as SchoolClass))
              .filter(Boolean);
            setClasses(resolvedClasses.sort((a, b) => a.id - b.id));
          }
        }
      } catch {
        setError("Unable to load lookup data.");
      } finally {
        setLoadingMeta(false);
      }
    };

    void loadMeta();
  }, []);

  useEffect(() => {
    const loadStats = async () => {
      try {
        setLoadingStats(true);
        // KPI cards always show global totals — not affected by current filters
        const summaryQuery = buildPaginationQuery(1, 1, {});
        const payload = await apiGet<StudentSummaryResponse>(`/api/v1/students/students/summary/?${summaryQuery}`);
        const summary = payload.data || {};
        setTotalEnrolledCount(summary.total_count ?? 0);
        setActiveCount(summary.active_count ?? 0);
        setInactiveCount(summary.inactive_count ?? 0);
        setArchivedCount(summary.archived_count ?? 0);
        setNewCount(summary.new_count ?? 0);
        setNewLast7DaysCount(typeof summary.new_last_7_days_count === "number" ? summary.new_last_7_days_count : null);
        setDocsPendingCount(summary.docs_pending_count ?? 0);
      } catch {
        setNewLast7DaysCount(null);
        setTotalEnrolledCount(totalCount);
        setActiveCount(students.filter((row) => row.is_active && !row.is_disabled).length);
        setInactiveCount(students.filter((row) => !row.is_active).length);
        setArchivedCount(students.filter((row) => row.is_deleted || row.status === "deleted").length);
        setNewCount(students.length);
        setDocsPendingCount(students.filter((row) => !row.phone || !row.date_of_birth || row.is_disabled).length);
      } finally {
        setLoadingStats(false);
      }
    };

    void loadStats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick]);

  useEffect(() => {
    if (!filterApplied) return; // Only load when filter is applied
    const loadStudents = async () => {
      try {
        setLoading(true);
        setError("");
        const query = buildPaginationQuery(page, pageSize, {
          search: debouncedSearch || undefined,
          is_active: statusFilter === "active" ? true : statusFilter === "inactive" ? false : undefined,
          include_deleted: "true",
          deleted_only: statusFilter === "archived" ? "true" : undefined,
          current_class: classFilter || undefined,
          current_section: sectionFilter || undefined,
        });
        const payload = await apiGet<ListApiResponse<StudentRow>>(`/api/v1/students/students/?${query}`);
        const items = extractListData(payload);
        const meta = extractPaginationMeta(payload);
        setStudents(items);
        setTotalCount(meta?.count ?? items.length);
        setSelectedIds([]);
      } catch (err) {
        const message = err instanceof Error ? err.message : "";
        if (message.includes("401")) {
          setError("Session expired. Please login again.");
        } else if (message.includes("500")) {
          setError("Server error while loading students.");
        } else {
          setError("Failed to load student records.");
        }
        setStudents([]);
        setTotalCount(0);
      } finally {
        setLoading(false);
      }
    };

    void loadStudents();
  }, [filterApplied, debouncedSearch, page, pageSize, statusFilter, classFilter, sectionFilter, refreshTick]);

  const selectedRows = useMemo(() => students.filter((row) => selectedIds.includes(row.id)), [students, selectedIds]);

  // Bug #2: "Showing X students" must reflect the same data the tree renders.
  // Derive from the per-section maps that drive the accordion view.
  const treeLoadedStudentCount = useMemo(() => {
    let total = 0;
    classSectionStudents.forEach((rows) => { total += rows.length; });
    return total;
  }, [classSectionStudents]);

  // Bug #3: NEW THIS MONTH should reflect the current calendar month, not all-time.
  const currentMonthLabel = useMemo(() => {
    const now = new Date();
    return now.toLocaleString("en-US", { month: "long", year: "numeric" });
  }, []);
  const newThisMonthCount = useMemo(() => {
    const now = new Date();
    const month = now.getMonth();
    const year = now.getFullYear();
    return students.filter((row) => {
      const raw = (row as { created_at?: string; admission_date?: string }).created_at
        || (row as { created_at?: string; admission_date?: string }).admission_date;
      if (!raw) return false;
      const d = new Date(raw);
      if (Number.isNaN(d.getTime())) return false;
      return d.getMonth() === month && d.getFullYear() === year;
    }).length;
  }, [students]);

  const allVisibleSelected = students.length > 0 && students.every((row) => selectedIds.includes(row.id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) => prev.filter((id) => !students.some((row) => row.id === id)));
      return;
    }
    setSelectedIds((prev) => Array.from(new Set([...prev, ...students.map((row) => row.id)])));
  };

  const toggleRow = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((rowId) => rowId !== id) : [...prev, id]));
  };

  const openViewDrawer = (row: StudentRow) => {
    setViewStudentId(row.id);
    setViewStudent({
      ...row,
      guardian_relation: "Guardian",
      admission_type: row.is_active ? "New admission" : "Inactive profile",
    });
    setViewError("");
    setDrawerTab("profile");
    setViewDrawerOpen(true);
    setDrawerAttendance([]); // reset on student change
    // Reset academic year to current year when opening a new student
    const now = new Date();
    setDrawerAcYearStartYear(now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1);
  };

  const closeViewDrawer = () => {
    setViewDrawerOpen(false);
    setViewStudentId(null);
    setViewError("");
    setDrawerAttendance([]);
    setDrawerAttendanceError("");
    setAchievementsAiReview("");
    setAchievementsAiError("");
    setAchievementsAiEditing(false);
  };

  // Lazily fetch attendance when its tab is opened or academic year changes
  useEffect(() => {
    if (!viewDrawerOpen || drawerTab !== "attendance" || !viewStudentId) return;
    if (drawerAttendanceLoading) return;
    let cancelled = false;
    (async () => {
      setDrawerAttendanceLoading(true);
      setDrawerAttendanceError("");
      try {
        // Fetch academic year June–May range. Backend `attendance_type` is letter codes P/A/L.
        const url = drawerAttFetchUrl(viewStudentId, drawerAcYearStartYear);
        const data = await apiGet<unknown>(url);
        if (cancelled) return;
        const raw = Array.isArray(data)
          ? data
          : Array.isArray((data as { results?: unknown[] })?.results)
            ? (data as { results: unknown[] }).results
            : Array.isArray((data as { data?: unknown[] })?.data)
              ? (data as { data: unknown[] }).data
              : [];
        // Normalise: backend field is `attendance_type` (letter codes P/A/L),
        // map to full-word status so all downstream comparisons work
        const ATT_TYPE_MAP: Record<string, string> = { P: 'present', A: 'absent', L: 'late', F: 'absent', H: 'holiday' };
        const list = (raw as Record<string, unknown>[]).map(r => {
          const rawType = String(r.attendance_type ?? r.status ?? '').toUpperCase();
          const resolvedStatus = ATT_TYPE_MAP[rawType] ?? String(r.status ?? '').toLowerCase();
          return { ...r, status: resolvedStatus };
        });
        setDrawerAttendance(list as Array<{ id: number; attendance_date: string; status?: string; remarks?: string }>);
      } catch {
        if (!cancelled) setDrawerAttendanceError("Could not load attendance for this student.");
      } finally {
        if (!cancelled) setDrawerAttendanceLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewDrawerOpen, drawerTab, viewStudentId, drawerAcYearStartYear]);

  const toggleStudentStatus = async (reason: string = "") => {
    if (!viewStudentId || !viewStudent || viewTogglingStatus) return;
    try {
      setViewTogglingStatus(true);
      setViewError("");
      const nextActive = !viewStudent.is_active;
      await apiPost(`/api/v1/students/students/${viewStudentId}/set-status/`, {
        is_active: nextActive,
        reason,
      });
      setViewStudent((prev) => (prev ? { ...prev, is_active: nextActive, is_disabled: false, status: nextActive ? "active" : "inactive" } : prev));
      setStudents((prev) =>
        prev.map((row) =>
          row.id === viewStudentId
            ? {
                ...row,
                is_active: nextActive,
                is_disabled: false,
                status: nextActive ? "active" : "inactive",
              }
            : row,
        ),
      );
      // Keep the row in the class accordion in place — only flip the flags so
      // the row stays visible at the same position with an updated status pill.
      setClassSectionStudents((prev) => {
        const next = new Map(prev);
        for (const [k, list] of next) {
          const idx = list.findIndex((r) => r.id === viewStudentId);
          if (idx !== -1) {
            const copy = list.slice();
            copy[idx] = { ...copy[idx], is_active: nextActive, is_disabled: false, status: nextActive ? "active" : "inactive" };
            next.set(k, copy);
          }
        }
        return next;
      });
      setSuccess(nextActive ? "Student activated successfully." : "Student deactivated successfully.");
      setError("");
      // Close the profile drawer + clear selected student so the now-stale
      // profile isn't left sitting on the right. Also drops the stuck backdrop.
      setViewDrawerOpen(false);
      setViewStudentId(null);
      setViewStudent(null);
      setViewError("");
      // Trigger a re-fetch (updates Active/Inactive/All counts and filter tabs).
      refreshList();
    } catch {
      setViewError("Unable to change student status.");
    } finally {
      setViewTogglingStatus(false);
    }
  };

  const refreshList = () => {
    setRefreshTick((prev) => prev + 1);
  };

  // Build a lookup of every student row currently visible in the page,
  // including the accordion cache (`classSectionStudents`) and the
  // filter-tab list (`students`). The accordion view never populates the
  // `students` array, so bulk handlers must consult both pools.
  const getSelectedRows = (): StudentRow[] => {
    const map = new Map<number, StudentRow>();
    classSectionStudents.forEach((rows) => rows.forEach((r) => map.set(r.id, r)));
    students.forEach((r) => { if (!map.has(r.id)) map.set(r.id, r); });
    return selectedIds
      .map((id) => map.get(id))
      .filter((r): r is StudentRow => !!r);
  };

  // Apply an in-place patch to a set of student ids in both `students` and
  // every cached section list, so the UI updates immediately without
  // waiting for the network refresh.
  const patchRows = (
    ids: number[],
    patch: (row: StudentRow) => StudentRow,
  ) => {
    const idSet = new Set(ids);
    setStudents((prev) => prev.map((row) => (idSet.has(row.id) ? patch(row) : row)));
    setClassSectionStudents((prev) => {
      const next = new Map<string, StudentRow[]>();
      prev.forEach((rows, key) => {
        next.set(key, rows.map((row) => (idSet.has(row.id) ? patch(row) : row)));
      });
      return next;
    });
  };

  const handleBulkActiveState = async (nextActive: boolean, reason: string = "") => {
    if (selectedIds.length === 0 || bulkBusy) return;

    const selectedOnPage = getSelectedRows();
    const actionable = selectedOnPage.filter((row) => !(row.is_deleted || row.status === "deleted") && row.is_active !== nextActive);
    const alreadyInState = selectedOnPage.filter((row) => !(row.is_deleted || row.status === "deleted") && row.is_active === nextActive);
    const archivedRows = selectedOnPage.filter((row) => row.is_deleted || row.status === "deleted");

    if (actionable.length === 0) {
      if (archivedRows.length > 0 && alreadyInState.length === 0) {
        setError("Selected records are archived. Please unarchive first.");
      } else {
        setError(`Selected records are already in ${nextActive ? "active" : "inactive"} status.`);
      }
      return;
    }

    try {
      setBulkBusy(true);
      setError("");
      setSuccess("");
      for (const row of actionable) {
        await apiPost(`/api/v1/students/students/${row.id}/set-status/`, {
          is_active: nextActive,
          reason,
        });
      }
      patchRows(actionable.map((r) => r.id), (row) => ({
        ...row,
        is_active: nextActive,
        is_disabled: false,
        status: nextActive ? "active" : "inactive",
      }));
      const updatedCount = actionable.length;
      const alreadyCount = alreadyInState.length;
      const archivedCount = archivedRows.length;
      let message = `${updatedCount} student${updatedCount > 1 ? "s" : ""} ${nextActive ? "activated" : "deactivated"} successfully.`;
      if (alreadyCount > 0) {
        message += ` ${alreadyCount} already in ${nextActive ? "active" : "inactive"} status.`;
      }
      if (archivedCount > 0) {
        message += ` ${archivedCount} archived record${archivedCount > 1 ? "s were" : " was"} skipped.`;
      }
      setSuccess(message);
      setSelectedIds([]);
      refreshList();
    } catch (err) {
      setError(getErrorMessage(err, nextActive ? "Unable to activate selected students." : "Unable to deactivate selected students."));
    } finally {
      setBulkBusy(false);
    }
  };

  const archiveStudent = async (studentId: number, reason: string) => {
    try {
      setBulkBusy(true);
      await apiPost(`/api/v1/students/students/${studentId}/soft-delete/`, { reason });
      setStudents((prev) =>
        prev.map((row) =>
          row.id === studentId
            ? { ...row, is_deleted: true, is_active: false, is_disabled: true, status: "deleted" }
            : row,
        ),
      );
      setSuccess("Student archived successfully.");
      refreshList();
    } catch (err) {
      setError(getErrorMessage(err, "Unable to archive student."));
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkArchive = async (reason: string = "") => {
    if (selectedIds.length === 0 || bulkBusy) {
      if (selectedIds.length === 0) {
        setError("Select at least one student to archive.");
      }
      return;
    }

    const selectedOnPage = getSelectedRows();
    const actionable = selectedOnPage.filter((row) => !(row.is_deleted || row.status === "deleted"));
    const alreadyArchived = selectedOnPage.filter((row) => row.is_deleted || row.status === "deleted");

    if (actionable.length === 0) {
      setError("Selected records are already in archived status.");
      return;
    }

    try {
      setBulkBusy(true);
      setError("");
      setSuccess("");
      for (const row of actionable) {
        await apiPost(`/api/v1/students/students/${row.id}/soft-delete/`, { reason });
      }
      patchRows(actionable.map((r) => r.id), (row) => ({
        ...row,
        is_deleted: true,
        is_active: false,
        is_disabled: true,
        status: "deleted",
      }));
      const archivedNow = actionable.length;
      const alreadyCount = alreadyArchived.length;
      setSuccess(
        alreadyCount > 0
          ? `${archivedNow} student${archivedNow > 1 ? "s" : ""} archived successfully. ${alreadyCount} already in archived status.`
          : `${archivedNow} student${archivedNow > 1 ? "s" : ""} archived successfully.`,
      );
      setSelectedIds([]);
      refreshList();
    } catch (err) {
      setError(getErrorMessage(err, "Unable to archive selected students."));
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkUnarchive = async () => {
    if (selectedIds.length === 0 || bulkBusy) {
      if (selectedIds.length === 0) {
        setError("Select at least one student to unarchive.");
      }
      return;
    }

    const selectedOnPage = getSelectedRows();
    const actionable = selectedOnPage.filter((row) => row.is_deleted || row.status === "deleted");
    const alreadyActive = selectedOnPage.filter((row) => !(row.is_deleted || row.status === "deleted"));

    if (actionable.length === 0) {
      setError("Selected records are already active (not archived).");
      return;
    }

    try {
      setBulkBusy(true);
      setError("");
      setSuccess("");
      for (const row of actionable) {
        await apiPost(`/api/v1/students/students/${row.id}/restore/`);
      }
      patchRows(actionable.map((r) => r.id), (row) => ({
        ...row,
        is_deleted: false,
        is_active: true,
        is_disabled: false,
        status: "active",
      }));
      const restoredCount = actionable.length;
      const alreadyCount = alreadyActive.length;
      setSuccess(
        alreadyCount > 0
          ? `${restoredCount} student${restoredCount > 1 ? "s" : ""} unarchived successfully. ${alreadyCount} already active.`
          : `${restoredCount} student${restoredCount > 1 ? "s" : ""} unarchived successfully.`,
      );
      setSelectedIds([]);
      refreshList();
    } catch (err) {
      setError(getErrorMessage(err, "Unable to unarchive selected students."));
    } finally {
      setBulkBusy(false);
    }
  };

  const buildCsvAndDownload = (rowsToExport: StudentRow[], filePrefix: string) => {
    if (rowsToExport.length === 0) {
      setError("No student records available to export.");
      return;
    }

    const headers = ["Admission No", "Student", "Class", "Section", "Guardian", "Phone", "DOB", "Status"];
    const rows = rowsToExport.map((row) => {
      const status = row.is_deleted || row.status === "deleted" ? "Archived" : row.is_active ? (row.is_disabled ? "Docs pending" : "Active") : "Inactive";
      return [
        row.admission_no || "-",
        fullName(row),
        row.current_class ? String(classMap.get(row.current_class) || row.current_class) : "-",
        row.current_section ? String(sectionMap.get(row.current_section) || row.current_section) : "-",
        resolveGuardianName(row),
        row.phone || "-",
        formatDate(row.date_of_birth),
        status,
      ];
    });

    const csvText = [headers, ...rows]
      .map((line) => line.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${filePrefix}-${Date.now()}.csv`;
    document.body.appendChild(link);
    link.click();
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
      link.remove();
    }, 0);
  };

  const downloadXlsxBlob = async (queryString: string, filename: string) => {
    const response = await apiRequestWithRefreshResponse(
      `/api/v1/students/students/export-xlsx/?${queryString}`,
    );
    if (!response.ok) throw new Error(`Export failed: ${response.status}`);
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    window.setTimeout(() => { URL.revokeObjectURL(url); link.remove(); }, 0);
  };

  const buildFilterParams = () => {
    const params = new URLSearchParams();
    if (debouncedSearch) params.set("search", debouncedSearch);
    if (statusFilter === "active") params.set("is_active", "true");
    else if (statusFilter === "inactive") params.set("is_active", "false");
    params.set("include_deleted", "true");
    if (statusFilter === "archived") params.set("deleted_only", "true");
    if (classFilter) params.set("current_class", classFilter);
    if (sectionFilter) params.set("current_section", sectionFilter);
    return params;
  };

  const handleExportAll = async () => {
    if (exportAllBusy) return;
    setExportAllBusy(true);
    try {
      const params = buildFilterParams();
      await downloadXlsxBlob(params.toString(), `students-all-${Date.now()}.xlsx`);
      setSuccess("All students exported to Excel.");
    } catch {
      setError("Failed to export students. Please try again.");
    } finally {
      setExportAllBusy(false);
    }
  };

  const handleExportSelected = () => {
    if (selectedRows.length === 0) {
      setError("Select at least one student to export.");
      return;
    }
    // Select All checked and there are more students on other pages → export all filtered
    if (allVisibleSelected && selectedIds.length >= students.length && totalCount > students.length) {
      void handleExportAll();
      return;
    }
    // Specific students selected → pass their IDs to backend
    if (exportAllBusy) return;
    setExportAllBusy(true);
    const params = buildFilterParams();
    params.set("ids", selectedIds.join(","));
    downloadXlsxBlob(params.toString(), `students-selected-${Date.now()}.xlsx`)
      .then(() => setSuccess(`${selectedRows.length} student${selectedRows.length !== 1 ? "s" : ""} exported to Excel.`))
      .catch(() => setError("Failed to export selected students. Please try again."))
      .finally(() => setExportAllBusy(false));
  };

  const handleExportVisible = () => {
    if (exportAllBusy) return;
    setExportAllBusy(true);
    const params = buildFilterParams();
    params.set("ids", students.map((s) => s.id).join(","));
    downloadXlsxBlob(params.toString(), `students-list-${Date.now()}.xlsx`)
      .then(() => setSuccess("Student list exported to Excel."))
      .catch(() => setError("Failed to export student list. Please try again."))
      .finally(() => setExportAllBusy(false));
  };

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  useEffect(() => {
    if (!viewDrawerOpen || !viewStudentId) return;

    const loadStudentDetail = async () => {
      try {
        setViewLoading(true);
        const detail = await apiGet<StudentDetail>(`/api/v1/students/students/${viewStudentId}/`);
        setViewStudent(detail);
        setViewError("");
      } catch {
        setViewError("Unable to load full student profile.");
      } finally {
        setViewLoading(false);
      }
    };

    void loadStudentDetail();
  }, [viewDrawerOpen, viewStudentId]);

  // Competition results of this student, from the server
  useEffect(() => {
    setStudentEvents([]);
    setAchievementsAiError("");
    if (!viewDrawerOpen || !viewStudentId || drawerTab !== "achievements") return;
    let stale = false;
    void import("@/components/competitions/inspireHubStore")
      .then(({ inspireHubStore }) => inspireHubStore.forStudent(viewStudentId))
      .then((list) => { if (!stale) setStudentEvents(list); })
      .catch(() => { if (!stale) setAchievementsAiError("Could not load the competitions of this student."); });
    return () => { stale = true; };
  }, [viewDrawerOpen, viewStudentId, drawerTab]);

  // Fetch student's club memberships + all available clubs when drawer opens
  useEffect(() => {
    if (!viewDrawerOpen || !viewStudentId) {
      setDrawerStudentClubs([]);
      return;
    }
    const loadClubs = async () => {
      setDrawerClubsLoading(true);
      try {
        const [membershipRes, allClubsRes] = await Promise.all([
          apiRequestWithRefreshResponse(`/api/v1/students/groups/student-clubs/?studentId=${viewStudentId}`),
          apiRequestWithRefreshResponse('/api/v1/students/groups/?type=CLUB&page_size=1000'),
        ]);
        if (membershipRes.ok) {
          const data = await membershipRes.json() as Array<{ clubId: number; name: string; emoji: string; color: string; bgColor: string; role: string }>;
          setDrawerStudentClubs(Array.isArray(data) ? data : []);
        }
        if (allClubsRes.ok) {
          const body = await allClubsRes.json();
          const all = (Array.isArray(body) ? body : body?.results ?? []) as Array<{ id: number; name: string; emoji: string; color: string; bgColor: string; type?: string }>;
          const clubs = Array.isArray(all) ? all.filter((g: any) => (g.type || '').toUpperCase() === 'CLUB') : [];
          setDrawerAllClubs(clubs);
        }
      } catch { /* silent fail */ }
      finally { setDrawerClubsLoading(false); }
    };
    void loadClubs();
  }, [viewDrawerOpen, viewStudentId]);

  useEffect(() => {
    if (!viewDrawerOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [viewDrawerOpen]);

  return (
    <div className={`${manrope.variable} ${playfairDisplay.variable} student-list-panel`}>
      <main className="page">
        <div className="page-head">
          <div>
            <h1 style={{ margin: 0, fontFamily: 'var(--font-playfair), Georgia, "Times New Roman", serif', fontSize: '32px', fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1.15, color: '#0f172a' }}>
              Student <em style={{ fontFamily: 'var(--font-playfair), Georgia, "Times New Roman", serif', fontStyle: 'italic', fontSize: '32px', fontWeight: 400, color: '#6c3ce1' }}>List</em>
            </h1>
            <p>Browse, search, and manage every enrolled student · Click any row to see full profile.</p>
          </div>
          <div className="actions">
            <button className="btn btn-ghost" type="button" title="Export student list" onClick={handleExportVisible} disabled={exportAllBusy}>
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width="12" height="12" aria-hidden="true"><path d="M8 2v8m0 0l-3-3m3 3l3-3M3 13h10"/></svg>
              Export
            </button>
           <Link href="/students/add">
  <button className="btn btn-primary enroll-btn">
    Enroll Student
  </button>
</Link>
          </div>
        </div>

        <div className="stats-grid">
          <article className="stat-card">
            <p className="stat-label">Total enrolled</p>
            <p className="stat-value">{loadingStats ? "..." : formatCount(totalEnrolledCount)}</p>
            <p className="stat-hint">
              {loadingStats || newLast7DaysCount === null
                ? "\u00A0"
                : newLast7DaysCount > 0
                  ? `+${formatCount(newLast7DaysCount)} in the last 7 days`
                  : "No new students in the last 7 days"}
            </p>
          </article>
          <article className="stat-card">
            <p className="stat-label">Active</p>
            <p className="stat-value">{loadingStats ? "..." : formatCount(activeCount)}</p>
            <p className="stat-hint">{totalEnrolledCount > 0 ? `${Math.round((activeCount / totalEnrolledCount) * 100)}% of total` : "No data"}</p>
          </article>
          <article className="stat-card">
            <p className="stat-label">New this month</p>
            <p className="stat-value">{formatCount(newThisMonthCount)}</p>
            <p className="stat-hint">Enrolled in {currentMonthLabel}</p>
          </article>
          <article className={docsPendingCount > 0 ? "stat-card attention" : "stat-card"}>
            <p className="stat-label">Docs pending</p>
            <p className="stat-value">{formatCount(docsPendingCount)}</p>
            <p className="stat-hint">
              {docsPendingCount === 0
                ? "All documents up to date"
                : `${pluralize(docsPendingCount, "document")} need review`}
            </p>
          </article>
        </div>

        {success ? <div className="flash success">{success}</div> : null}
        {error ? <div className="flash error">{error}</div> : null}

        <section className="list-shell">

          {/* ═══════════════════════════════════════
              Panel 01 — Smart Filters
          ═══════════════════════════════════════ */}
          <div className="sl-panel">
            <div
              className="sl-panel-hd"
              onClick={() => setFilterPanelOpen((v) => !v)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setFilterPanelOpen((v) => !v); }}
              aria-expanded={filterPanelOpen}
            >
              <span className="sl-panel-num">01</span>
              <svg className="sl-panel-icon" viewBox="0 0 16 16" fill="none" stroke="#5b4fcf" strokeWidth="1.5" width="14" height="14" aria-hidden="true">
                <path d="M2 4h12M4 8h8M6 12h4"/>
              </svg>
              <div className="sl-panel-title-block">
                <span className="sl-panel-title">Smart filters</span>
                <span className="sl-panel-desc">Filter by status · academic year · class · section · special needs</span>
              </div>
              <div className="sl-panel-tags">
                {academicYear !== "all" && <span className="sl-atag p-blue">{academicYear}</span>}
                {statusFilter !== "all" && <span className="sl-atag p-purple">{statusFilter}</span>}
                {specialFilter && <span className="sl-atag p-amber">{specialFilter === "special" ? "special needs" : specialFilter === "allergy" ? "has allergy" : "on medication"}</span>}
                {classFilter && <span className="sl-atag p-gray">{classMap.get(Number(classFilter)) || "Class"}</span>}
                {debouncedSearch && <span className="sl-atag p-blue">&ldquo;{debouncedSearch}&rdquo;</span>}
              </div>
              <svg
                className={filterPanelOpen ? "sl-chevron open" : "sl-chevron"}
                viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
                width="14" height="14" aria-hidden="true" style={{ marginLeft: "auto", flexShrink: 0 }}
              >
                <path d="M4 6l4 4 4-4"/>
              </svg>
            </div>

            {filterPanelOpen && (
              <div className="sl-panel-body">
                <div className="sl-filter-body">
                  {/* Row 1: Search · Academic Year · Class · Section */}
                  <div className="sl-filter-row1">
                    <div className="sl-fg sl-fg-search">
                      <span className="sl-fg-label">Search</span>
                      <div className="sl-search-wrap">
                        <svg className="sl-search-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                          <circle cx="6.5" cy="6.5" r="4.5"/>
                          <path d="M10.5 10.5 14 14"/>
                        </svg>
                        <input
                          className="sl-search"
                          type="search"
                          value={search}
                          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                          placeholder="Name, admission no, phone…"
                        />
                      </div>
                    </div>
                    <div className="sl-fg">
                      <span className="sl-fg-label">Academic year</span>
                      <select
                        className="sl-fsel"
                        value={academicYear}
                        onChange={(e) => setAcademicYear(e.target.value)}
                      >
                        <option value="all">All years</option>
                        <option value="2026-27">2026 – 27</option>
                        <option value="2025-26">2025 – 26</option>
                        <option value="2024-25">2024 – 25</option>
                      </select>
                    </div>
                    <div className="sl-fg">
                      <span className="sl-fg-label">Class</span>
                      <select
                        className="sl-fsel"
                        value={classFilter}
                        onChange={(e) => { setClassFilter(e.target.value); setSectionFilter(""); setPage(1); }}
                      >
                        <option value="">All classes</option>
                        {classes.map((row) => (
                          <option key={row.id} value={row.id}>
                            {formatClassLabel(String(row.name || row.class_name || ""), row.id)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sl-fg">
                      <span className="sl-fg-label">Section</span>
                      <select
                        className="sl-fsel"
                        value={sectionFilter}
                        onChange={(e) => { setSectionFilter(e.target.value); setPage(1); }}
                        disabled={!classFilter || filteredSections.length === 0}
                      >
                        <option value="">{!classFilter ? "Select a class first" : "All sections"}</option>
                        {filteredSections.map((row) => (
                          <option key={row.id} value={row.id}>
                            {formatSectionLabel(String(row.name || row.section_name || ""), row.id)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="sl-filter-divider" />

                  {/* Row 2: Status pills (left) + Special & Medical (right) */}
                  <div className="sl-filter-row2">
                    <div className="sl-fg" style={{ flex: 1 }}>
                      <span className="sl-fg-label">Status</span>
                      <div className="sl-pills">
                        {([
                          { v: "all", label: "All", n: totalEnrolledCount },
                          { v: "active", label: "Active", n: activeCount },
                          { v: "inactive", label: "Inactive", n: inactiveCount },
                          { v: "new", label: "New", n: newCount },
                          { v: "docs", label: "Docs pending", n: docsPendingCount },
                          { v: "archived", label: "Archived", n: archivedCount },
                        ] as const).map((p) => (
                          <button
                            key={p.v}
                            type="button"
                            className={statusFilter === p.v ? "sl-pill on" : "sl-pill"}
                            onClick={() => { setStatusFilter(p.v as StatusFilter); setPage(1); }}
                          >
                            {p.label}<span className="sl-pill-ct">{formatCount(p.n)}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="sl-fg" style={{ flexShrink: 0 }}>
                      <span className="sl-fg-label">Special &amp; medical</span>
                      <div className="sl-pills">
                        {([
                          { v: "special", label: "Special needs" },
                          { v: "allergy", label: "Has allergy" },
                          { v: "meds", label: "On medication" },
                        ] as const).map((p) => (
                          <button
                            key={p.v}
                            type="button"
                            className={specialFilter === p.v ? "sl-pill on-amber" : "sl-pill"}
                            onClick={() => setSpecialFilter(specialFilter === p.v ? "" : p.v)}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Filter footer: count + saved presets + reset + apply */}
                <div className="sl-filter-foot">
                  <div className="sl-filter-foot-left">
                    <span className="sl-filter-count">
                      {filterApplied ? (
                        <>Showing <strong>{formatCount(treeLoadedStudentCount)}</strong> {treeLoadedStudentCount === 1 ? "student" : "students"}</>
                      ) : (
                        <em style={{ color: "#9a9db4", fontStyle: "normal" }}>Click <strong style={{ color: "#4f39f6" }}>Apply</strong> to load students</em>
                      )}
                    </span>
                  </div>
                  <div className="sl-presets">
                    <span className="sl-presets-label">Saved presets:</span>
                    <button type="button" className="sl-ptag saved" onClick={() => { clearAllFilters(); setStatusFilter("active"); applyFilters(); }}>All active</button>
                    <button type="button" className="sl-ptag saved" onClick={() => { clearAllFilters(); setSpecialFilter("special"); applyFilters(); }}>Special needs</button>
                    <button type="button" className="sl-ptag saved" onClick={() => { clearAllFilters(); setStatusFilter("docs"); applyFilters(); }}>Docs pending</button>
                    <button type="button" className="sl-ptag" onClick={() => setSuccess("Preset saved!")}>+ Save current</button>
                    <button type="button" className="sl-reset-btn" onClick={clearAllFilters}>Reset all</button>
                    <button type="button" className="sl-apply-btn" onClick={applyFilters}>Apply</button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* ═══════════════════════════════════════
              Panel 02 — Browse by Class
          ═══════════════════════════════════════ */}
          <div className="sl-panel">
            <div
              className="sl-panel-hd"
              onClick={() => setBrowsePanelOpen((v) => !v)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setBrowsePanelOpen((v) => !v); }}
              aria-expanded={browsePanelOpen}
            >
              <span className="sl-panel-num">02</span>
              <svg className="sl-panel-icon" viewBox="0 0 16 16" fill="none" stroke="#5b4fcf" strokeWidth="1.5" width="14" height="14" aria-hidden="true">
                <rect x="1" y="1" width="6" height="6" rx="1"/>
                <rect x="9" y="1" width="6" height="6" rx="1"/>
                <rect x="1" y="9" width="6" height="6" rx="1"/>
                <rect x="9" y="9" width="6" height="6" rx="1"/>
              </svg>
              <div className="sl-panel-title-block">
                <span className="sl-panel-title">Browse &amp; edit by class</span>
                <span className="sl-panel-desc">Expand a class → pick section → view &amp; manage students</span>
              </div>
              {!loadingMeta && (
                <div className="sl-panel-tags">
                  <span className="sl-atag p-blue">{classes.length} class{classes.length !== 1 ? "es" : ""}</span>
                  <span className="sl-atag p-gray">{pluralize(sections.length, "section")}</span>
                </div>
              )}
              <svg
                className={browsePanelOpen ? "sl-chevron open" : "sl-chevron"}
                viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
                width="14" height="14" aria-hidden="true" style={{ marginLeft: "auto", flexShrink: 0 }}
              >
                <path d="M4 6l4 4 4-4"/>
              </svg>
            </div>

            {browsePanelOpen && (
              <div className="sl-browse-body">
                {loadingMeta ? (
                  <div className="sl-loading-row">Loading classes…</div>
                ) : classes.length === 0 ? (
                  <div className="sl-empty">No classes configured.</div>
                ) : (() => {
                  // Predicate: does a student row match the currently-applied secondary filter?
                  // (status / special). Class & section filters are already honoured by the
                  // load query; here we narrow per-class visibility further.
                  const matchesFilter = (r: StudentRow): boolean => {
                    if (statusFilter === "active" && !(r.is_active && !r.is_disabled && !(r.is_deleted || r.status === "deleted"))) return false;
                    if (statusFilter === "inactive" && !(!r.is_active && !(r.is_deleted || r.status === "deleted"))) return false;
                    if (statusFilter === "archived" && !(r.is_deleted || r.status === "deleted")) return false;
                    if (statusFilter === "docs" && !r.is_disabled) return false;
                    if (statusFilter === "new") {
                      const created = (r as { created_at?: string }).created_at;
                      const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
                      if (!created || new Date(created).getTime() < cutoff) return false;
                    }
                    if (specialFilter === "special" && !(r as { has_special_needs?: boolean }).has_special_needs) return false;
                    if (specialFilter === "allergy" && !(r as { has_allergy?: boolean }).has_allergy) return false;
                    if (specialFilter === "meds" && !(r as { on_medication?: boolean }).on_medication) return false;
                    return true;
                  };

                  const baseClasses = classFilter ? classes.filter((c) => String(c.id) === classFilter) : classes;
                  const hasStudentFilter = statusFilter !== "all" || specialFilter !== "";
                  const classesToRender = (!hasStudentFilter || showWholeSchool)
                    ? baseClasses
                    : baseClasses.filter((cls) => {
                        const secs = classSectionsMap.get(cls.id) || [];
                        return secs.some((s) => (classSectionStudents.get(`${cls.id}-${s.id}`) || []).some(matchesFilter));
                      });
                  const hiddenCount = baseClasses.length - classesToRender.length;
                  return (
                    <>
                      {hasStudentFilter && (
                        <div className="sl-school-toggle">
                          <span>
                            {showWholeSchool
                              ? <>Showing all {baseClasses.length} classes (whole school view)</>
                              : <>Showing only classes with matching students{hiddenCount > 0 ? ` (${hiddenCount} hidden)` : ""}</>}
                          </span>
                          <button type="button" className="sl-school-toggle-btn" onClick={() => setShowWholeSchool((v) => !v)}>
                            {showWholeSchool ? "Hide empty classes" : "View whole school"}
                          </button>
                        </div>
                      )}
                      {classesToRender.length === 0 ? (
                        <div className="sl-empty">No classes have students matching the current filter.</div>
                      ) : classesToRender.map((cls) => {
                    const clsSections = classSectionsMap.get(cls.id) || [];
                    const isOpen = openClasses.has(cls.id);
                    const activeSec = activeSectionMap.get(cls.id);
                    const clsLabel = formatClassLabel(String(cls.name || cls.class_name || ""), cls.id);
                    const clsFullName = String((cls as { full_name?: string }).full_name || "");
                    const allClsStudents = clsSections.flatMap((s) => classSectionStudents.get(`${cls.id}-${s.id}`) || []);
                    const loadedStudentCount = allClsStudents.length;
                    const activeStudentCount = allClsStudents.filter((r) => r.is_active && !(r.is_deleted || r.status === "deleted")).length;
                    const docsPendingClsCount = allClsStudents.filter((r) => r.is_disabled).length;
                    const specialNeedsClsCount = allClsStudents.filter((r) => (r as { has_special_needs?: boolean }).has_special_needs).length;
                    const hasLoadedAny = clsSections.some((s) => classSectionStudents.has(`${cls.id}-${s.id}`));
                    // Use API-supplied total_students before student rows are fetched
                    const displayStudentCount = hasLoadedAny ? loadedStudentCount : (cls.total_students ?? 0);
                    const progressPct = loadedStudentCount > 0 ? Math.round((activeStudentCount / loadedStudentCount) * 100) : 0;
                    return (
                      <div key={cls.id} className={isOpen ? "sl-cls-acc open" : "sl-cls-acc"}>
                        <div className="sl-cls-hd" onClick={() => toggleClass(cls.id)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") toggleClass(cls.id); }}>
                          <svg
                            className={isOpen ? "sl-cls-chev open" : "sl-cls-chev"}
                            viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"
                            width="13" height="13" aria-hidden="true"
                          >
                            <path d="M6 4l4 4-4 4"/>
                          </svg>
                          <div className="sl-cls-name-wrap">
                            <span className="sl-cls-name">{clsLabel}</span>
                            {clsFullName && clsFullName !== clsLabel && <span className="sl-cls-full">{clsFullName}</span>}
                          </div>
                          <div className="sl-cls-badges">
                            <span className="sl-badge p-blue">{pluralize(displayStudentCount, "student")}</span>
                            {hasLoadedAny && (
                              <>
                                <span className="sl-badge p-green">{activeStudentCount} active</span>
                                <span className="sl-badge p-amber">{specialNeedsClsCount} special needs</span>
                                <span className="sl-badge p-red">{docsPendingClsCount} docs pending</span>
                              </>
                            )}
                            <span className="sl-badge p-gray">{pluralize(clsSections.length, "section")}</span>
                          </div>
                          {hasLoadedAny && loadedStudentCount > 0 && (
                            <div className="sl-cls-progress">
                              <div className="sl-cls-progress-bar">
                                <div className="sl-cls-progress-fill" style={{ width: `${progressPct}%` }} />
                              </div>
                              <span className="sl-cls-progress-pct">{progressPct}%</span>
                            </div>
                          )}
                        </div>

                        {isOpen && (
                          <div className="sl-cls-body">
                            {clsSections.length === 0 ? (
                              <div className="sl-sec-empty">No sections configured for this class.</div>
                            ) : (
                              <>
                                {/* Section tabs */}
                                <div className="sl-sec-tabs">
                                  {clsSections.map((sec) => {
                                    const secLabel = formatSectionLabel(String(sec.name || sec.section_name || ""), sec.id);
                                    const secKey = `${cls.id}-${sec.id}`;
                                    const secCount = classSectionStudents.get(secKey)?.length;
                                    return (
                                      <button
                                        key={sec.id}
                                        type="button"
                                        className={activeSec === sec.id ? "sl-stab active" : "sl-stab"}
                                        onClick={() => switchSection(cls.id, sec.id)}
                                      >
                                        {secLabel}
                                        {secCount !== undefined && (
                                          <span className="sl-stab-ct">{secCount}</span>
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>

                                {/* Section panes */}
                                {clsSections.map((sec) => {
                                  if (activeSec !== sec.id) return null;
                                  const secKey = `${cls.id}-${sec.id}`;
                                  const isLoadingSec = classSectionLoading.has(secKey);
                                  const rawSecStudents = classSectionStudents.get(secKey);
                                  // Always show ALL students in the section (active + inactive + archived)
                                  // so editing status doesn't make a row disappear from the list.
                                  const secStudents = rawSecStudents;
                                  const secLabel = formatSectionLabel(String(sec.name || sec.section_name || ""), sec.id);
                                  // ── Pagination (client-side) ────────────────────
                                  const secTotal = secStudents ? secStudents.length : 0;
                                  const secTotalPages = Math.max(1, Math.ceil(secTotal / SECTION_PAGE_SIZE));
                                  const rawSecPage = sectionPage.get(secKey) ?? 1;
                                  const secSafePage = Math.min(Math.max(1, rawSecPage), secTotalPages);
                                  const secStartIdx = (secSafePage - 1) * SECTION_PAGE_SIZE;
                                  const secEndIdx = Math.min(secStartIdx + SECTION_PAGE_SIZE, secTotal);
                                  const secVisibleStudents = secStudents ? secStudents.slice(secStartIdx, secEndIdx) : [];
                                  return (
                                    <div key={sec.id} className="sl-sec-pane">
                                      {isLoadingSec ? (
                                        <div className="sl-loading-row">Loading {clsLabel} — {secLabel}…</div>
                                      ) : !secStudents ? (
                                        <div className="sl-sec-empty">
                                          Click the section tab to load students.
                                        </div>
                                      ) : secStudents.length === 0 ? (
                                        <div className="sl-sec-empty">No matching students in {clsLabel} — {secLabel}</div>
                                      ) : (
                                        <>
                                          {(() => {
                                            const secStudentIds = secStudents.map((r) => r.id);
                                            const secSelectedIds = secStudentIds.filter((id) => selectedIds.includes(id));
                                            const allSecSelected = secStudentIds.length > 0 && secSelectedIds.length === secStudentIds.length;
                                            const someSecSelected = secSelectedIds.length > 0 && !allSecSelected;
                                            const toggleSecAll = () => {
                                              setSelectedIds((prev) => {
                                                if (allSecSelected) return prev.filter((id) => !secStudentIds.includes(id));
                                                const merged = new Set(prev);
                                                secStudentIds.forEach((id) => merged.add(id));
                                                return Array.from(merged);
                                              });
                                            };
                                            return (
                                              <>
                                                {/* Mini bulk bar — selection + count + export */}
                                                <div className="sl-sec-bar">
                                                  <label className="sl-sec-check">
                                                    <input
                                                      type="checkbox"
                                                      checked={allSecSelected}
                                                      ref={(el) => { if (el) el.indeterminate = someSecSelected; }}
                                                      onChange={toggleSecAll}
                                                      aria-label={`Select all students in ${clsLabel} ${secLabel}`}
                                                    />
                                                    <span className="sl-sec-count">
                                                      {secSelectedIds.length > 0 ? (
                                                        <><strong>{secSelectedIds.length}</strong> of {secStudents.length} selected</>
                                                      ) : (
                                                        <><strong>{secStudents.length}</strong> student{secStudents.length !== 1 ? "s" : ""} in {clsLabel} · {secLabel}</>
                                                      )}
                                                    </span>
                                                  </label>
                                                  <button
                                                    type="button"
                                                    className="sl-sec-export"
                                                    onClick={() => buildCsvAndDownload(secStudents, `${clsLabel}-${secLabel}`)}
                                                  >
                                                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width="12" height="12"><path d="M8 3v7M5 7l3 3 3-3M3 13h10"/></svg>
                                                    Export
                                                  </button>
                                                </div>

                                                {/* Bulk actions bar — appears when at least one student in this section is selected */}
                                                {secSelectedIds.length > 0 ? (() => {
                                                  // Build a lookup across the whole accordion cache + the
                                                  // (filter-tab) students list so we can resolve the
                                                  // status of every selected row.
                                                  const rowMap = new Map<number, StudentRow>();
                                                  classSectionStudents.forEach((rows) => {
                                                    rows.forEach((r) => rowMap.set(r.id, r));
                                                  });
                                                  students.forEach((r) => { if (!rowMap.has(r.id)) rowMap.set(r.id, r); });
                                                  const selectedRowsAll = selectedIds
                                                    .map((id) => rowMap.get(id))
                                                    .filter((r): r is StudentRow => !!r);
                                                  const anyInactive = selectedRowsAll.some((r) => !r.is_active && !(r.is_deleted || r.status === "deleted"));
                                                  const anyActive = selectedRowsAll.some((r) => r.is_active && !(r.is_deleted || r.status === "deleted"));
                                                  return (
                                                  <div className="sl-sec-bulk">
                                                    <strong>{selectedIds.length} selected</strong>
                                                    <div className="sl-sec-bulk-actions">
                                                      {statusFilter === "archived" ? (
                                                        <button type="button" className="bulk-btn" title="Unarchive selected students" onClick={() => void handleBulkUnarchive()} disabled={bulkBusy}>Unarchive</button>
                                                      ) : (
                                                        <>
                                                          {anyInactive ? (
                                                            <button
                                                              type="button"
                                                              className="bulk-btn"
                                                              title="Activate selected students"
                                                              onClick={() => {
                                                                if (bulkBusy) return;
                                                                const n = selectedIds.length;
                                                                setPendingConfirm({
                                                                  title: "Confirm Activation",
                                                                  message: `Are you sure you want to activate ${n} selected student${n > 1 ? "s" : ""}?`,
                                                                  details: "Activated students will appear in default lists.",
                                                                  confirmLabel: "Activate",
                                                                  variant: "primary",
                                                                  execute: async () => { await handleBulkActiveState(true); },
                                                                });
                                                              }}
                                                              disabled={bulkBusy}
                                                            >Activate</button>
                                                          ) : null}
                                                          {anyActive ? (
                                                            <button
                                                              type="button"
                                                              className="bulk-btn"
                                                              title="Deactivate selected students"
                                                              onClick={() => {
                                                                if (bulkBusy) return;
                                                                const n = selectedIds.length;
                                                                openReasonModal({
                                                                  title: "Deactivate students",
                                                                  message: `You're about to deactivate ${n} selected student${n > 1 ? "s" : ""}. Pick a reason — they can be reactivated later.`,
                                                                  presets: DEACTIVATE_REASONS,
                                                                  confirmLabel: "Deactivate",
                                                                  variant: "danger",
                                                                  execute: async (reason) => { await handleBulkActiveState(false, reason); },
                                                                });
                                                              }}
                                                              disabled={bulkBusy}
                                                            >Deactivate</button>
                                                          ) : null}
                                                        </>
                                                      )}
                                                      <button type="button" className="bulk-btn" title="Message selected guardians (coming soon)" disabled>Message parents</button>
                                                      <button type="button" className="bulk-btn" title="Export selected students" onClick={handleExportSelected} disabled={bulkBusy || exportAllBusy}>{exportAllBusy ? "Exporting…" : "Export selected"}</button>
                                                      {statusFilter !== "archived" ? (
                                                        <button
                                                          type="button"
                                                          className="bulk-btn danger"
                                                          title="Archive selected students"
                                                          onClick={() => {
                                                            if (bulkBusy) return;
                                                            const n = selectedIds.length;
                                                            openReasonModal({
                                                              title: "Archive students",
                                                              message: `Archiving will remove ${n} student${n > 1 ? "s" : ""} from default lists. Pick a reason for the audit log.`,
                                                              presets: ARCHIVE_REASONS,
                                                              confirmLabel: "Archive",
                                                              variant: "danger",
                                                              execute: async (reason) => { await handleBulkArchive(reason); },
                                                            });
                                                          }}
                                                          disabled={bulkBusy}
                                                        >Archive</button>
                                                      ) : null}
                                                      <button type="button" className="bulk-btn" onClick={() => setSelectedIds([])} title="Clear selection" disabled={bulkBusy}>Clear</button>
                                                    </div>
                                                  </div>
                                                  );
                                                })() : null}
                                              </>
                                            );
                                          })()}

                                          {/* Table */}
                                          <div className="table-wrap">
                                            <table>
                                              <thead>
                                                <tr>
                                                  <th style={{ width: 36 }}>
                                                    <span className="sr-only">Select</span>
                                                  </th>
                                                  <th>Student</th>
                                                  <th>Admission No</th>
                                                  <th>Guardian</th>
                                                  <th>DOB</th>
                                                  <th>Roll No</th>
                                                  <th>Status</th>
                                                  <th style={{ minWidth: 130, textAlign: "right" }}>Actions</th>
                                                </tr>
                                              </thead>
                                              <tbody>
                                                {secVisibleStudents.map((row) => {
                                                  const isRowSelected = selectedIds.includes(row.id);
                                                  const isArchived = row.is_deleted || row.status === "deleted";
                                                  const rowCls = [isRowSelected ? "row-selected" : "", isArchived ? "row-archived" : ""].filter(Boolean).join(" ") || undefined;
                                                  return (
                                                  <tr key={row.id} onClick={() => openViewDrawer(row)} style={{ cursor: "pointer", borderLeft: row.is_disabled ? "3px solid #ef4444" : undefined }} className={rowCls}>
                                                    <td onClick={(e) => e.stopPropagation()} style={{ width: 36 }}>
                                                      <input
                                                        type="checkbox"
                                                        checked={isRowSelected}
                                                        onChange={() => {
                                                          setSelectedIds((prev) => prev.includes(row.id) ? prev.filter((id) => id !== row.id) : [...prev, row.id]);
                                                        }}
                                                        aria-label={`Select ${fullName(row)}`}
                                                      />
                                                    </td>
                                                    <td>
                                                      <div className="student-cell">
                                                        <div className="avatar">{fullName(row).slice(0, 2).toUpperCase()}</div>
                                                        <div>
                                                          <p className="primary">{fullName(row)}</p>
                                                          <p className="secondary">{row.gender ? row.gender.charAt(0).toUpperCase() + row.gender.slice(1) : "-"} · Roll {row.roll_no || "-"}</p>
                                                        </div>
                                                      </div>
                                                    </td>
                                                    <td>{row.admission_no || "-"}</td>
                                                    <td>
                                                      <p className="primary">{resolveGuardianName(row)}</p>
                                                      <p className="secondary">{resolveGuardianPhone(row)}</p>
                                                    </td>
                                                    <td>
                                                      <p className="primary">{formatDate(row.date_of_birth)}</p>
                                                      <p className="secondary">{formatAgeFromDob(row.date_of_birth)}</p>
                                                    </td>
                                                    <td>{row.roll_no || "-"}</td>
                                                    <td onClick={(e) => e.stopPropagation()}>
                                                      <button
                                                        type="button"
                                                        className={row.is_deleted || row.status === "deleted" ? "status archived" : row.is_active && !row.is_disabled ? "status active" : row.is_disabled ? "status pending" : "status inactive"}
                                                        onClick={() => openViewDrawer(row)}
                                                      >
                                                        {row.is_deleted || row.status === "deleted" ? "Archived" : row.is_active ? (row.is_disabled ? "Docs pending" : "Active") : "Inactive"}
                                                      </button>
                                                    </td>
                                                    <td onClick={(e) => e.stopPropagation()}>
                                                      <div className="row-actions">
                                                        <button type="button" className="icon-action icon-view" title="View student profile" onClick={() => openViewDrawer(row)}>
                                                          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width="14" height="14"><circle cx="8" cy="6" r="3"/><path d="M2 13c0-3.314 2.686-5 6-5s6 1.686 6 5"/></svg>
                                                        </button>
                                                        <Link href={`/students/add?mode=edit&id=${row.id}`} className="icon-action icon-edit" title="Edit student">
                                                          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width="14" height="14"><path d="M11 2l3 3-8 8H3v-3L11 2z"/></svg>
                                                        </Link>
                                                        <button type="button" className="icon-action icon-msg" title="Message parent" onClick={(e) => e.stopPropagation()} disabled>
                                                          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width="14" height="14"><path d="M14 3H2a1 1 0 00-1 1v7a1 1 0 001 1h5l2 2 2-2h3a1 1 0 001-1V4a1 1 0 00-1-1z"/></svg>
                                                        </button>
                                                        {!(row.is_deleted || row.status === "deleted") && (
                                                          <button type="button" className="icon-action icon-archive" title="Archive student" onClick={(e) => {
                                                            e.stopPropagation();
                                                            openReasonModal({
                                                              title: `Archive ${fullName(row)}`,
                                                              message: "Archiving removes this student from default lists. Pick a reason for the audit log.",
                                                              presets: ARCHIVE_REASONS,
                                                              confirmLabel: "Archive",
                                                              variant: "danger",
                                                              execute: async (reason) => { await archiveStudent(row.id, reason); },
                                                            });
                                                          }}>
                                                            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width="14" height="14"><rect x="1" y="3" width="14" height="3" rx="1"/><path d="M2 6v7a1 1 0 001 1h10a1 1 0 001-1V6M6 9h4"/></svg>
                                                          </button>
                                                        )}
                                                      </div>
                                                    </td>
                                                  </tr>
                                                  );
                                                })}
                                              </tbody>
                                            </table>
                                          </div>

                                          {/* Table footer */}
                                          <div className="sl-tbl-foot">
                                            <span>
                                              {secTotal === 0
                                                ? `0 students in ${secLabel}`
                                                : `${secStartIdx + 1}–${secEndIdx} of ${secTotal} students in ${secLabel}`}
                                            </span>
                                            <div className="sl-foot-right">
                                              {secTotalPages > 1 && (
                                                <div className="sl-pager" onClick={(e) => e.stopPropagation()}>
                                                  <button
                                                    type="button"
                                                    className="sl-pager-btn"
                                                    disabled={secSafePage <= 1}
                                                    onClick={() => setSecPage(secKey, secSafePage - 1)}
                                                    aria-label="Previous page"
                                                  >‹</button>
                                                  {(() => {
                                                    const pages: (number | "…")[] = [];
                                                    if (secTotalPages <= 7) {
                                                      for (let i = 1; i <= secTotalPages; i++) pages.push(i);
                                                    } else {
                                                      pages.push(1);
                                                      const left = Math.max(2, secSafePage - 1);
                                                      const right = Math.min(secTotalPages - 1, secSafePage + 1);
                                                      if (left > 2) pages.push("…");
                                                      for (let p = left; p <= right; p++) pages.push(p);
                                                      if (right < secTotalPages - 1) pages.push("…");
                                                      pages.push(secTotalPages);
                                                    }
                                                    return pages.map((p, i) => p === "…"
                                                      ? <span key={`e${i}`} className="sl-pager-ellipsis">…</span>
                                                      : <button
                                                          key={p}
                                                          type="button"
                                                          className={`sl-pager-btn${p === secSafePage ? " sl-pager-btn-active" : ""}`}
                                                          onClick={() => setSecPage(secKey, p as number)}
                                                          aria-current={p === secSafePage ? "page" : undefined}
                                                        >{p}</button>);
                                                  })()}
                                                  <button
                                                    type="button"
                                                    className="sl-pager-btn"
                                                    disabled={secSafePage >= secTotalPages}
                                                    onClick={() => setSecPage(secKey, secSafePage + 1)}
                                                    aria-label="Next page"
                                                  >›</button>
                                                </div>
                                              )}
                                              <Link href="/students/add" className="sl-add-link">+ Add student</Link>
                                            </div>
                                          </div>
                                        </>
                                      )}
                                    </div>
                                  );
                                })}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                    </>
                  );
                })()}
              </div>
            )}
          </div>

        </section>
      </main>
      {viewDrawerOpen ? (
        <div className="view-overlay" onClick={closeViewDrawer} role="presentation">
          <aside className="view-drawer" role="dialog" aria-modal="true" aria-label="Student profile preview" onClick={(event) => event.stopPropagation()}>
            <div className="drawer-head">
              <div className="drawer-id">
                <span className="drawer-avatar">{viewStudent ? fullName(viewStudent).slice(0, 2).toUpperCase() : "ST"}</span>
                <div>
                  <h3>{viewStudent ? fullName(viewStudent) : "Loading..."}</h3>
                  <p>{viewStudent?.admission_no || "-"} · {viewStudent?.current_class ? classMap.get(viewStudent.current_class) || viewStudent.current_class : "-"} · {viewStudent?.current_section ? sectionMap.get(viewStudent.current_section) || viewStudent.current_section : "-"}</p>
                </div>
              </div>
              <button type="button" className="drawer-close" onClick={closeViewDrawer} title="Close profile drawer">X</button>
            </div>

            <div className="drawer-tabs">
              <button type="button" className={drawerTab === "profile" ? "tab active" : "tab"} onClick={() => setDrawerTab("profile")}>Profile</button>
              <button type="button" className={drawerTab === "academic" ? "tab active" : "tab"} onClick={() => setDrawerTab("academic")}>Academic</button>
              <button type="button" className={drawerTab === "attendance" ? "tab active" : "tab"} onClick={() => setDrawerTab("attendance")}>Attendance</button>
              <button type="button" className={drawerTab === "fees" ? "tab active" : "tab"} onClick={() => setDrawerTab("fees")}>Fees</button>
              <button type="button" className={drawerTab === "achievements" ? "tab active" : "tab"} onClick={() => setDrawerTab("achievements")}>Achievements</button>
            </div>

            <div className="drawer-body">
              {viewLoading ? (
                <p className="drawer-note">Loading student profile...</p>
              ) : viewError ? (
                <p className="drawer-error">{viewError}</p>
              ) : !viewStudent ? (
                <p className="drawer-note">No profile data available.</p>
              ) : (
                <>
              {drawerTab === "profile" && (
                <>
                  <div className="drawer-section">
                    <p className="drawer-section-title">Identity</p>
                    <div className="drawer-row"><span>Admission no</span><strong>{viewStudent?.admission_no || "-"}</strong></div>
                    <div className="drawer-row"><span>Date of birth</span><strong>{formatDate(viewStudent?.date_of_birth)}</strong></div>
                    <div className="drawer-row"><span>Gender</span><strong>{viewStudent?.gender ? viewStudent.gender.charAt(0).toUpperCase() + viewStudent.gender.slice(1) : "-"}</strong></div>
                    <div className="drawer-row">
                      <span>Status</span>
                      <span className={
                        viewStudent?.is_deleted || viewStudent?.status === "deleted" ? "status archived" :
                        viewStudent?.is_active && !viewStudent?.is_disabled ? "status active" :
                        viewStudent?.is_disabled ? "status pending" : "status inactive"
                      }>
                        {viewStudent?.is_deleted || viewStudent?.status === "deleted" ? "Archived" :
                         viewStudent?.is_active ? (viewStudent?.is_disabled ? "Docs pending" : "Active") : "Inactive"}
                      </span>
                    </div>
                  </div>
                  <div className="drawer-section">
                    <p className="drawer-section-title">Contact</p>
                    <div className="drawer-row"><span>Guardian</span><strong>{viewStudent ? resolveGuardianName(viewStudent) : "-"}</strong></div>
                    <div className="drawer-row"><span>Phone</span><strong>{viewStudent ? resolveGuardianPhone(viewStudent) : "-"}</strong></div>
                    <div className="drawer-row"><span>Email</span><strong>{viewStudent?.email || "-"}</strong></div>
                    <div className="drawer-row"><span>Address</span><strong>{[viewStudent?.address_line, viewStudent?.city, viewStudent?.district, viewStudent?.state, viewStudent?.pincode].filter(Boolean).join(", ") || "-"}</strong></div>
                  </div>
                </>
              )}

              {drawerTab === "academic" && (
                <div className="drawer-section">
                  <p className="drawer-section-title">Academic</p>
                  <div className="drawer-row"><span>Class &amp; Section</span><strong>{viewStudent?.current_class ? classMap.get(viewStudent.current_class) || viewStudent.current_class : "-"} / {viewStudent?.current_section ? sectionMap.get(viewStudent.current_section) || viewStudent.current_section : "-"}</strong></div>
                  <div className="drawer-row"><span>Roll no</span><strong>{viewStudent?.roll_no || "-"}</strong></div>
                  <div className="drawer-row"><span>Academic year</span><strong>{viewStudent?.academic_year_name || "2026–27"}</strong></div>
                  <div className="drawer-row"><span>Admission type</span><strong>{viewStudent?.admission_type || "New admission"}</strong></div>
                </div>
              )}

              {drawerTab === "attendance" && (() => {
                const ATT_MONTH_NAMES = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
                const attMap: Record<string, string> = {};
                drawerAttendance.forEach(a => { attMap[a.attendance_date] = (a.status || '').toLowerCase(); });
                const firstDay = new Date(attViewYear, attViewMonth, 1).getDay();
                const daysInMonth = new Date(attViewYear, attViewMonth + 1, 0).getDate();
                const startOffset = (firstDay + 6) % 7;
                const monthPrefix = `${attViewYear}-${String(attViewMonth + 1).padStart(2, '0')}`;
                const monthRecs = drawerAttendance.filter(a => a.attendance_date.startsWith(monthPrefix));
                const mPresent = monthRecs.filter(a => (a.status || '').toLowerCase() === 'present').length;
                const mAbsent = monthRecs.filter(a => (a.status || '').toLowerCase() === 'absent').length;
                const mLate = monthRecs.filter(a => ['late', 'late_arrival'].includes((a.status || '').toLowerCase())).length;
                const total = drawerAttendance.length;
                const present = drawerAttendance.filter(a => (a.status || '').toLowerCase() === 'present').length;
                const absent = drawerAttendance.filter(a => (a.status || '').toLowerCase() === 'absent').length;
                const late = drawerAttendance.filter(a => ['late', 'late_arrival'].includes((a.status || '').toLowerCase())).length;
                const pct = total > 0 ? Math.round((present / total) * 100) : 0;
                const circumference = 2 * Math.PI * 24;
                /* Build monthly data for ALL recorded months (not just last 6) */
                const allMonthKeys = Array.from(new Set(drawerAttendance.map(a => a.attendance_date.slice(0, 7)))).sort();
                const allMonthData = allMonthKeys.map(key => {
                  const [y, m] = key.split('-').map(Number);
                  const recs = drawerAttendance.filter(a => a.attendance_date.startsWith(key));
                  const p = recs.filter(a => (a.status || '').toLowerCase() === 'present').length;
                  return { label: ATT_MONTH_NAMES[m - 1], pct: recs.length > 0 ? Math.round((p / recs.length) * 100) : -1, key, year: y, monthIdx: m - 1, total: recs.length };
                });
                /* Full academic year for trend chart — Jun→May, driven by drawerAcYearStartYear */
                const acYearStartYear = drawerAcYearStartYear;
                const acYearEndYear = acYearStartYear + 1;
                const acYearLabel = `${acYearStartYear}-${String(acYearEndYear).slice(-2)}`;
                const acYearStart = `${acYearStartYear}-06`;
                const acYearMonthData = Array.from({ length: 12 }, (_, i) => {
                  // months: Jun(5)…May(4) of next year
                  const mo = (5 + i) % 12; // 5=Jun,6=Jul,...,4=May
                  const yr = mo >= 5 ? acYearStartYear : acYearEndYear;
                  const prefix = `${yr}-${String(mo + 1).padStart(2, '0')}`;
                  const recs = drawerAttendance.filter(a => a.attendance_date.startsWith(prefix));
                  const p = recs.filter(a => (a.status || '').toLowerCase() === 'present').length;
                  const isFuture = prefix > new Date().toISOString().slice(0, 7);
                  return { label: ATT_MONTH_NAMES[mo], pct: recs.length > 0 ? Math.round((p / recs.length) * 100) : (isFuture ? -2 : -1), key: prefix, isFuture };
                });
                // Backwards-compat alias used below
                const monthData = acYearMonthData;
                const STATUS_STYLE: Record<string, { bg: string; color: string; dot: string }> = {
                  present: { bg: '#f0fdf4', color: '#16a34a', dot: '#22c55e' },
                  absent: { bg: '#fef2f2', color: '#dc2626', dot: '#ef4444' },
                  late: { bg: '#fffbeb', color: '#d97706', dot: '#f59e0b' },
                  late_arrival: { bg: '#fffbeb', color: '#d97706', dot: '#f59e0b' },
                  early_pickup: { bg: '#f0f9ff', color: '#0284c7', dot: '#38bdf8' },
                  early_departure: { bg: '#f0f9ff', color: '#0284c7', dot: '#38bdf8' },
                  medical: { bg: '#fdf4ff', color: '#9333ea', dot: '#c084fc' },
                  permission: { bg: '#f0f9ff', color: '#0369a1', dot: '#38bdf8' },
                };
                const INCIDENT_STATUS_SET = new Set(['absent', 'late', 'late_arrival', 'early_pickup', 'early_departure', 'medical', 'permission']);
                const today = new Date().toISOString().split('T')[0];
                const todayPrefix = today.slice(0, 7);
                const canGoNext = new Date(attViewYear, attViewMonth + 1, 1) <= new Date();
                /* All incident records grouped by month for the academic year, no future months */
                const incidentMonths = allMonthData
                  .filter(md => md.key >= acYearStart && md.key <= todayPrefix)
                  .map(md => {
                    const recs = drawerAttendance
                      .filter(a => a.attendance_date.startsWith(md.key) && INCIDENT_STATUS_SET.has((a.status || '').toLowerCase()))
                      .sort((a, b) => b.attendance_date.localeCompare(a.attendance_date));
                    return { ...md, incidents: recs };
                  })
                  .filter(md => md.incidents.length > 0)
                  .sort((a, b) => b.key.localeCompare(a.key));

                const AccordionHeader = ({ title, open, onToggle, badge }: { title: string; open: boolean; onToggle: () => void; badge?: string }) => (
                  <button type="button" onClick={onToggle} style={{
                    width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    background: open ? '#f5f3ff' : '#f8f9ff', border: '1px solid', borderColor: open ? '#c4b5fd' : '#eceef6',
                    borderRadius: open ? '10px 10px 0 0' : 10, padding: '10px 14px', cursor: 'pointer',
                    transition: 'background 0.2s', userSelect: 'none',
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: 13, fontWeight: 700, color: open ? '#4f39f6' : '#374151' }}>{title}</span>
                      {badge && <span style={{ fontSize: 10, background: open ? '#ede9fe' : '#e5e7eb', color: open ? '#5b21b6' : '#6b7280', borderRadius: 20, padding: '1px 7px', fontWeight: 700 }}>{badge}</span>}
                    </div>
                    <span style={{ fontSize: 14, color: open ? '#4f39f6' : '#9ca3af', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s', lineHeight: 1 }}>▾</span>
                  </button>
                );

                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {drawerAttendanceLoading ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 8 }}>
                        <div style={{ height: 80, borderRadius: 12, background: 'linear-gradient(90deg,#e2e8f0 0%,#f1f5f9 40%,#e2e8f0 80%)', animation: 'inspireShimmer 1.4s linear infinite' }} />
                        <div style={{ height: 60, borderRadius: 10, background: 'linear-gradient(90deg,#e2e8f0 0%,#f1f5f9 40%,#e2e8f0 80%)', animation: 'inspireShimmer 1.4s linear infinite' }} />
                        <div style={{ height: 180, borderRadius: 10, background: 'linear-gradient(90deg,#e2e8f0 0%,#f1f5f9 40%,#e2e8f0 80%)', animation: 'inspireShimmer 1.4s linear infinite' }} />
                        <p style={{ textAlign: 'center', fontSize: 12, color: '#9ca3af', margin: 0 }}>Loading attendance data…</p>
                      </div>
                    ) : drawerAttendanceError ? (
                      <div style={{ textAlign: 'center', padding: '24px 12px' }}>
                        <div style={{ fontSize: 32, marginBottom: 8 }}>⚠️</div>
                        <p style={{ margin: 0, fontSize: 13, color: '#b91c1c', fontWeight: 600 }}>{drawerAttendanceError}</p>
                        <p style={{ margin: '4px 0 0', fontSize: 12, color: '#9ca3af' }}>Check that the student has attendance records in the system.</p>
                      </div>
                    ) : (
                      <>
                        {/* ════ ACCORDION A: Overview & Trends ════ */}
                        <div style={{ borderRadius: 10, overflow: 'hidden', boxShadow: attOpenOverall ? '0 2px 8px rgba(79,57,246,0.08)' : 'none' }}>
                          {/* Academic year switcher row */}
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 2 }}>
                            <button type="button" onClick={() => { setDrawerAcYearStartYear(y => y - 1); setDrawerAttendance([]); }}
                              style={{ background: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: 6, padding: '2px 8px', cursor: 'pointer', fontSize: 13, color: '#374151', lineHeight: 1.5 }}>‹</button>
                            <span style={{ fontSize: 13, fontWeight: 700, color: '#374151', minWidth: 60, textAlign: 'center' }}>{acYearLabel}</span>
                            <button type="button"
                              onClick={() => {
                                const currAcStart = new Date().getMonth() >= 5 ? new Date().getFullYear() : new Date().getFullYear() - 1;
                                if (drawerAcYearStartYear < currAcStart) { setDrawerAcYearStartYear(y => y + 1); setDrawerAttendance([]); }
                              }}
                              disabled={(new Date().getMonth() >= 5 ? new Date().getFullYear() : new Date().getFullYear() - 1) <= drawerAcYearStartYear}
                              style={{ background: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: 6, padding: '2px 8px', cursor: 'pointer', fontSize: 13, color: '#374151', lineHeight: 1.5, opacity: (new Date().getMonth() >= 5 ? new Date().getFullYear() : new Date().getFullYear() - 1) <= drawerAcYearStartYear ? 0.4 : 1 }}>›</button>
                          </div>
                          <AccordionHeader title="Overview & Trends" open={attOpenOverall} onToggle={() => { setAttOpenOverall(o => !o); setAttOpenCalendar(false); setAttOpenIncidents(false); }} badge={total > 0 ? `${pct}%` : undefined} />
                          {attOpenOverall && (
                            <div style={{ border: '1px solid #c4b5fd', borderTop: 'none', borderRadius: '0 0 10px 10px', background: '#fff', padding: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
                              {total > 0 ? (
                                <>
                                  {/* Professional attendance summary card */}
                                  <div style={{ background: '#f8f9ff', border: '1px solid #e0e4f2', borderRadius: 12, padding: '14px 16px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                                      <div>
                                        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#9ca3af', marginBottom: 2 }}>Overall Attendance</div>
                                        <div style={{ fontSize: 22, fontWeight: 800, color: pct >= 90 ? '#16a34a' : pct >= 75 ? '#d97706' : '#dc2626', lineHeight: 1 }}>{pct}%</div>
                                        <div style={{ fontSize: 10, color: '#9ca3af', marginTop: 3 }}>{total} school days recorded</div>
                                      </div>
                                      <div style={{ position: 'relative', width: 54, height: 54, flexShrink: 0 }}>
                                        <svg width="54" height="54" viewBox="0 0 54 54">
                                          <circle cx="27" cy="27" r="22" fill="none" stroke="#e5e7eb" strokeWidth="5" />
                                          <circle cx="27" cy="27" r="22" fill="none"
                                            stroke={pct >= 90 ? '#22c55e' : pct >= 75 ? '#f59e0b' : '#ef4444'}
                                            strokeWidth="5" strokeLinecap="round"
                                            strokeDasharray={`${2 * Math.PI * 22}`}
                                            strokeDashoffset={`${2 * Math.PI * 22 * (1 - pct / 100)}`}
                                            transform="rotate(-90 27 27)" style={{ transition: 'stroke-dashoffset 0.6s ease' }} />
                                        </svg>
                                        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 11, color: pct >= 90 ? '#16a34a' : pct >= 75 ? '#d97706' : '#dc2626' }}>{pct}%</div>
                                      </div>
                                    </div>
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 6 }}>
                                      {[
                                        { label: 'Present', count: present, color: '#16a34a', bg: '#f0fdf4', border: '#bbf7d0' },
                                        { label: 'Absent', count: absent, color: '#dc2626', bg: '#fef2f2', border: '#fecaca' },
                                        { label: 'Late', count: late, color: '#d97706', bg: '#fffbeb', border: '#fde68a' },
                                      ].map(s => (
                                        <div key={s.label} style={{ background: s.bg, border: `1px solid ${s.border}`, borderRadius: 8, padding: '6px 8px', textAlign: 'center' }}>
                                          <div style={{ fontWeight: 800, fontSize: 16, color: s.color, lineHeight: 1 }}>{s.count}</div>
                                          <div style={{ fontSize: 10, color: s.color, fontWeight: 600, marginTop: 2, opacity: 0.85 }}>{s.label}</div>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                  {/* Academic year bar chart */}
                                  {monthData.some(m => m.pct >= 0) && (
                                    <div style={{ background: '#f8f9ff', border: '1px solid #eceef6', borderRadius: 10, padding: '10px 12px' }}>
                                      <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#747896', marginBottom: 8 }}>Academic Year {acYearLabel} · click to navigate</div>
                                      <div style={{ display: 'flex', gap: 2, alignItems: 'flex-end', height: 56 }}>
                                        {monthData.map(md => {
                                          const barH = md.pct >= 0 ? Math.max(4, md.pct * 0.42) : 4;
                                          const barColor = md.isFuture ? '#f3f4f6' : md.pct < 0 ? '#e5e7eb' : md.pct >= 90 ? '#22c55e' : md.pct >= 75 ? '#f59e0b' : '#ef4444';
                                          const isActive = md.key === `${attViewYear}-${String(attViewMonth + 1).padStart(2, '0')}`;
                                          return (
                                            <div key={md.key} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, cursor: md.isFuture ? 'default' : 'pointer' }}
                                              onClick={() => { if (!md.isFuture) { const [y, mo] = md.key.split('-').map(Number); setAttViewYear(y); setAttViewMonth(mo - 1); setAttOpenCalendar(true); setAttOpenOverall(false); setAttOpenIncidents(false); } }}>
                                              <div style={{ fontSize: 8, color: isActive ? '#4f39f6' : '#9ca3af', fontWeight: isActive ? 800 : 600, minHeight: 12 }}>{!md.isFuture && md.pct >= 0 ? `${md.pct}%` : ''}</div>
                                              <div style={{ width: '100%', background: barColor, borderRadius: '3px 3px 0 0', height: md.isFuture ? 3 : barH, outline: isActive ? '2px solid #4f39f6' : 'none', transition: 'height 0.4s ease' }} />
                                              <div style={{ fontSize: 8, color: isActive ? '#4f39f6' : '#9ca3af', fontWeight: isActive ? 700 : 400 }}>{md.label}</div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                      <div style={{ marginTop: 8, display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                                        {[{ color: '#22c55e', label: '≥90%' }, { color: '#f59e0b', label: '75–89%' }, { color: '#ef4444', label: '<75%' }, { color: '#e5e7eb', label: 'No data' }].map(l => (
                                          <div key={l.label} style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                                            <div style={{ width: 8, height: 8, borderRadius: 2, background: l.color }} />
                                            <span style={{ fontSize: 9, color: '#6b7280' }}>{l.label}</span>
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                  {/* Per-month summary table */}
                                  {allMonthData.length > 0 && (
                                    <div style={{ background: '#f8f9ff', border: '1px solid #eceef6', borderRadius: 10, overflow: 'hidden' }}>
                                      <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#747896', padding: '8px 12px', borderBottom: '1px solid #eceef6' }}>Month-wise Summary</div>
                                      <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr auto auto', fontSize: 11, color: '#374151' }}>
                                        {allMonthData.slice().reverse().map((md) => {
                                          const pctColor = md.pct < 0 ? '#9ca3af' : md.pct >= 90 ? '#16a34a' : md.pct >= 75 ? '#d97706' : '#dc2626';
                                          return (
                                            <Fragment key={md.key}>
                                              <div style={{ padding: '6px 12px', borderBottom: '1px solid #f1f5f9', fontWeight: 600, whiteSpace: 'nowrap' }}>{md.label} {md.year}</div>
                                              <div style={{ padding: '6px 4px', borderBottom: '1px solid #f1f5f9' }}>
                                                <div style={{ height: 6, borderRadius: 3, background: '#e5e7eb', overflow: 'hidden' }}>
                                                  {md.pct >= 0 && <div style={{ height: '100%', width: `${md.pct}%`, background: pctColor, borderRadius: 3, transition: 'width 0.4s' }} />}
                                                </div>
                                              </div>
                                              <div style={{ padding: '6px 8px', borderBottom: '1px solid #f1f5f9', fontWeight: 700, color: pctColor, textAlign: 'right', whiteSpace: 'nowrap' }}>{md.pct >= 0 ? `${md.pct}%` : '—'}</div>
                                              <div style={{ padding: '6px 12px', borderBottom: '1px solid #f1f5f9', color: '#9ca3af', textAlign: 'right', fontSize: 10 }}>{md.total}d</div>
                                            </Fragment>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  )}
                                </>
                              ) : (
                                <div style={{ textAlign: 'center', padding: '24px 12px', color: '#9ca3af' }}>
                                  <div style={{ fontSize: 36, marginBottom: 8 }}>📅</div>
                                  <p style={{ margin: 0, fontWeight: 600, color: '#6b7280', fontSize: 13 }}>No attendance records found</p>
                                  <p style={{ margin: '4px 0 0', fontSize: 12 }}>Records will appear once attendance is marked in the system.</p>
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {/* ════ ACCORDION B: Monthly Calendar ════ */}
                        <div style={{ borderRadius: 10, overflow: 'hidden', boxShadow: attOpenCalendar ? '0 2px 8px rgba(79,57,246,0.08)' : 'none' }}>
                          <AccordionHeader title="Monthly Calendar" open={attOpenCalendar} onToggle={() => { setAttOpenCalendar(o => !o); setAttOpenOverall(false); setAttOpenIncidents(false); }} badge={`${ATT_MONTH_NAMES[attViewMonth]} ${attViewYear}`} />
                          {attOpenCalendar && (
                            <div style={{ border: '1px solid #c4b5fd', borderTop: 'none', borderRadius: '0 0 10px 10px', background: '#fff', overflow: 'hidden' }}>
                              {/* Nav header */}
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 14px', background: '#f8f9ff', borderBottom: '1px solid #eceef6' }}>
                                <button type="button" onClick={() => { const d = new Date(attViewYear, attViewMonth - 1, 1); setAttViewYear(d.getFullYear()); setAttViewMonth(d.getMonth()); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#4f39f6', fontSize: 18, lineHeight: 1, padding: '0 2px' }}>‹</button>
                                <div style={{ fontWeight: 700, fontSize: 13, color: '#1a1d33' }}>{ATT_MONTH_NAMES[attViewMonth]} {attViewYear}</div>
                                <button type="button" onClick={() => { const d = new Date(attViewYear, attViewMonth + 1, 1); setAttViewYear(d.getFullYear()); setAttViewMonth(d.getMonth()); }} disabled={!canGoNext} style={{ background: 'none', border: 'none', cursor: canGoNext ? 'pointer' : 'default', color: '#4f39f6', fontSize: 18, lineHeight: 1, padding: '0 2px', opacity: canGoNext ? 1 : 0.25 }}>›</button>
                              </div>
                              {/* Month mini-stats */}
                              {monthRecs.length > 0 && (
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', borderBottom: '1px solid #eceef6' }}>
                                  {[{ label: 'Present', count: mPresent, color: '#16a34a', bg: '#f0fdf4' }, { label: 'Absent', count: mAbsent, color: '#dc2626', bg: '#fef2f2' }, { label: 'Late', count: mLate, color: '#d97706', bg: '#fffbeb' }].map((s, idx) => (
                                    <div key={s.label} style={{ textAlign: 'center', padding: '7px 4px', background: s.bg, borderRight: idx < 2 ? '1px solid #eceef6' : 'none' }}>
                                      <div style={{ fontWeight: 800, fontSize: 15, color: s.color, lineHeight: 1 }}>{s.count}</div>
                                      <div style={{ fontSize: 10, color: s.color, opacity: 0.8, fontWeight: 600, marginTop: 2 }}>{s.label}</div>
                                    </div>
                                  ))}
                                </div>
                              )}
                              {/* Calendar grid */}
                              <div style={{ padding: '10px 8px 12px' }}>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 2, marginBottom: 4 }}>
                                  {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
                                    <div key={i} style={{ textAlign: 'center', fontSize: 10, fontWeight: 700, color: i === 6 ? '#dc2626' : i === 5 ? '#9ca3af' : '#9ca3af', padding: '2px 0' }}>{d}</div>
                                  ))}
                                </div>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 2 }}>
                                  {Array(startOffset).fill(null).map((_, i) => <div key={`e${i}`} />)}
                                  {Array(daysInMonth).fill(null).map((_, i) => {
                                    const day = i + 1;
                                    const dateStr = `${attViewYear}-${String(attViewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                                    const st = attMap[dateStr];
                                    const sc = st ? (STATUS_STYLE[st] || null) : null;
                                    const isToday = dateStr === today;
                                    const isFuture = dateStr > today;
                                    const colIdx = (startOffset + i) % 7;
                                    const isSunday = colIdx === 6;
                                    const isSaturday = colIdx === 5;
                                    const isWeekend = isSaturday || isSunday;
                                    return (
                                      <div key={day} title={`${dateStr}${st ? ` — ${st}` : ''}`} style={{
                                        aspectRatio: '1', display: 'flex', alignItems: 'center', justifyContent: 'center',
                                        borderRadius: 5, fontSize: 10, fontWeight: isToday ? 800 : 500,
                                        background: isToday ? '#4f39f6' : sc ? sc.bg : isFuture ? 'transparent' : isWeekend ? '#fafafa' : '#f3f4f6',
                                        color: isToday ? '#fff' : sc ? sc.color : isFuture ? '#d1d5db' : isSunday ? '#dc2626' : isSaturday ? '#9ca3af' : '#9ca3af',
                                        border: isToday ? '2px solid #4f39f6' : sc ? `1px solid ${sc.dot}50` : isSunday && !isFuture ? '1px solid #fecaca' : '1px solid transparent',
                                      }}>{day}</div>
                                    );
                                  })}
                                </div>
                                <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
                                  {[{ color: '#22c55e', bg: '#f0fdf4', label: 'Present' }, { color: '#ef4444', bg: '#fef2f2', label: 'Absent' }, { color: '#f59e0b', bg: '#fffbeb', label: 'Late' }, { color: '#9ca3af', bg: '#f3f4f6', label: 'No data' }].map(l => (
                                    <div key={l.label} style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                                      <div style={{ width: 10, height: 10, borderRadius: 3, background: l.bg, border: `1px solid ${l.color}60` }} />
                                      <span style={{ fontSize: 9, color: '#6b7280' }}>{l.label}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* ════ ACCORDION C: Leave & Incident Log ════ */}
                        <div style={{ borderRadius: 10, overflow: 'hidden', boxShadow: attOpenIncidents ? '0 2px 8px rgba(79,57,246,0.08)' : 'none' }}>
                          <AccordionHeader title="Leave & Incident Log" open={attOpenIncidents} onToggle={() => { setAttOpenIncidents(o => !o); setAttOpenOverall(false); setAttOpenCalendar(false); }} badge={incidentMonths.reduce((s, m) => s + m.incidents.length, 0) > 0 ? String(incidentMonths.reduce((s, m) => s + m.incidents.length, 0)) : undefined} />
                          {attOpenIncidents && (
                            <div style={{ border: '1px solid #c4b5fd', borderTop: 'none', borderRadius: '0 0 10px 10px', background: '#fff', padding: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
                              <p style={{ margin: 0, fontSize: 11, color: '#6b7280' }}>Absences, late arrivals, early pick-ups, medical & permission records for the current academic year.</p>
                              {incidentMonths.length === 0 ? (
                                <div style={{ textAlign: 'center', padding: '20px 12px' }}>
                                  <div style={{ fontSize: 30, marginBottom: 6 }}>🌟</div>
                                  <p style={{ margin: 0, fontWeight: 600, color: '#16a34a', fontSize: 13 }}>Perfect record this year!</p>
                                  <p style={{ margin: '4px 0 0', fontSize: 12, color: '#9ca3af' }}>No absences or incidents recorded for the academic year.</p>
                                </div>
                              ) : incidentMonths.map(md => (
                                <div key={md.key}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                                    <div style={{ flex: 1, height: 1, background: '#e5e7eb' }} />
                                    <span style={{ fontSize: 10, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em', whiteSpace: 'nowrap' }}>{md.label} {md.year} · {md.incidents.length} record{md.incidents.length !== 1 ? 's' : ''}</span>
                                    <div style={{ flex: 1, height: 1, background: '#e5e7eb' }} />
                                  </div>
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                    {md.incidents.map(rec => {
                                      const st = (rec.status || '').toLowerCase();
                                      const c = STATUS_STYLE[st] || { bg: '#f3f4f6', color: '#6b7280', dot: '#9ca3af' };
                                      const icon = st === 'absent' ? '❌' : st.includes('early') ? '🔔' : st === 'medical' ? '🏥' : st === 'permission' ? '📋' : '⏰';
                                      const label = (rec.status || '').replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
                                      return (
                                        <div key={rec.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, background: c.bg, border: `1px solid ${c.dot}35`, borderRadius: 8, padding: '7px 10px' }}>
                                          <span style={{ fontSize: 13, flexShrink: 0, marginTop: 1 }}>{icon}</span>
                                          <div style={{ flex: 1, minWidth: 0 }}>
                                            <div style={{ fontSize: 12, fontWeight: 700, color: c.color }}>{label}</div>
                                            {rec.remarks && <div style={{ fontSize: 11, color: '#6b7280', marginTop: 2, lineHeight: 1.4 }}>{rec.remarks}</div>}
                                          </div>
                                          <div style={{ fontSize: 11, color: '#9ca3af', whiteSpace: 'nowrap', flexShrink: 0, paddingTop: 1 }}>{formatDate(rec.attendance_date)}</div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                );
              })()}

              {drawerTab === "fees" && (
                <div className="drawer-section">
                  <p className="drawer-section-title">Fees</p>
                  <p className="drawer-note">Fee module integration is coming soon.</p>
                </div>
              )}

              {drawerTab === "achievements" && (() => {
                const allComps = studentEvents;

                const sid = viewStudent?.id;
                // Collect this student's results across all finalized competitions
                const myResults: Array<{comp: typeof allComps[0]; result: NonNullable<typeof allComps[0]['results']>[0]}> = [];
                allComps.forEach(comp => {
                  if (comp.status !== 'final') return;
                  (comp.results || []).forEach(r => {
                    const rid = String(r.student_id ?? '');
                    if (rid && String(sid) === rid) {
                      myResults.push({ comp, result: r });
                    }
                  });
                });

                const totalPts = myResults.reduce((s, x) => s + Number(x.result.points || 0), 0);
                const medals = { '1st': 0, '2nd': 0, '3rd': 0 };
                myResults.forEach(x => { const p = x.result.position as string; if (p in medals) medals[p as keyof typeof medals]++; });

                const MEDAL_ICONS: Record<string, string> = { '1st': '🥇', '2nd': '🥈', '3rd': '🥉' };
                const POS_COLOR: Record<string, string> = { '1st': '#d97706', '2nd': '#6b7280', '3rd': '#92400e', 'Participation': '#3b82f6', 'Consolation': '#8b5cf6', 'Not Participated': '#9ca3af' };

                const generateAiReview = async () => {
                  if (achievementsAiBusy) return;
                  setAchievementsAiBusy(true);
                  setAchievementsAiError('');
                  try {
                    const name = viewStudent ? `${viewStudent.first_name} ${viewStudent.last_name || ''}`.trim() : 'the student';
                    const className = viewStudent?.current_class ? (classMap.get(viewStudent.current_class) || String(viewStudent.current_class)) : '';
                    if (myResults.length === 0) {
                      setAchievementsAiReview(`Performance Review\n\nCompliment: ${name} is a valued member of our school community.\n\nPerformance Summary: ${name} has not yet participated in any finalised competitions. Every big journey begins with a single step.\n\nEncouragement: We look forward to seeing ${name} shine on stage soon!\n\nPractical Tips: Look out for upcoming events. Try a beginner-friendly category. Cheer for classmates to build confidence.`);
                    } else {
                      const topComp = [...myResults].sort((a, b) => Number(b.result.points||0) - Number(a.result.points||0))[0];
                      const eventsStr = myResults.map(x => `${x.comp.name} (${x.result.position || 'Participated'}${x.result.points ? ', '+x.result.points+' pts' : ''})`).join('; ');
                      let text = '';
                      try {
                        const { competitionsApi } = await import('@/lib/competitionsApi');
                        const payload = {
                          items: [{
                            student_id: sid,
                            student_name: name,
                            student_class: className,
                            competition_name: topComp.comp.name,
                            competition_type: topComp.comp.comp_type,
                            competition_level: topComp.comp.level,
                            position: topComp.result.position,
                            points: topComp.result.points,
                            personal_contribution: `Participated in ${myResults.length} event(s): ${eventsStr}. Total ${totalPts} points.`,
                          }],
                        };
                        const data = await competitionsApi.generateReviews(payload);
                        const first = data?.results?.[0] || data?.[0] || data;
                        text = first?.review || first?.ai_response || first?.text || '';
                      } catch {}
                      if (!text) {
                        const best = topComp.result.position;
                        const medal = best === '1st' ? 'gold' : best === '2nd' ? 'silver' : best === '3rd' ? 'bronze' : 'recognition';
                        text = `Performance Review\n\nCompliment: A remarkable showcase of talent, ${name}! Participating in ${myResults.length} competition${myResults.length>1?'s':''} and earning ${totalPts} point${totalPts!==1?'s':''} speaks volumes.\n\nPerformance Summary: ${name} has competed across ${myResults.length} event${myResults.length>1?'s':''}, achieving ${medal} in ${topComp.comp.name}. Consistent participation builds both skill and confidence.\n\nEncouragement: Keep this momentum going — every competition is a chance to grow!\n\nPractical Tips: Review your best performance. Set a specific goal for the next event. Mentor a junior student to deepen your own mastery.`;
                      }
                      setAchievementsAiReview(text);
                    }
                  } catch {
                    setAchievementsAiError('Could not generate review. Try again.');
                  } finally {
                    setAchievementsAiBusy(false);
                  }
                };

                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>

                    {/* ── Clubs Section ── */}
                    <div style={{ background: '#f5f0ff', border: '1px solid #e0d7f8', borderRadius: 10, padding: '12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                        <span style={{ fontSize: 16 }}>🏛️</span>
                        <span style={{ fontSize: 12, fontWeight: 700, color: '#5b21b6' }}>Club Memberships</span>
                        <button type="button" onClick={() => { setClubAddOpen(v => !v); setClubAddTarget(''); }}
                          style={{ marginLeft: 'auto', fontSize: 11, fontWeight: 700, background: '#7c3aed', color: '#fff', border: 'none', borderRadius: 6, padding: '3px 10px', cursor: 'pointer' }}>
                          + Add Club
                        </button>
                      </div>
                      {clubAddOpen && (
                        <div style={{ display: 'flex', gap: 6, marginBottom: 10, alignItems: 'center' }}>
                          <select value={clubAddTarget} onChange={e => setClubAddTarget(e.target.value)}
                            style={{ flex: 1, fontSize: 12, padding: '4px 8px', borderRadius: 6, border: '1px solid #ddd6fe', background: '#fff' }}>
                            <option value="">Choose a club…</option>
                            {drawerAllClubs
                              .filter(c => !drawerStudentClubs.some(m => m.clubId === c.id))
                              .map(c => (
                                <option key={c.id} value={c.id}>{c.emoji || '🏛️'} {c.name}</option>
                              ))}
                          </select>
                          <button type="button" disabled={!clubAddTarget || clubSaving}
                            onClick={async () => {
                              if (!clubAddTarget || !viewStudentId) return;
                              setClubSaving(true);
                              try {
                                const res = await apiRequestWithRefreshResponse('/api/v1/students/groups/club-assign/', {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ studentId: viewStudentId, clubId: Number(clubAddTarget) }),
                                });
                                if (res.ok) {
                                  const club = drawerAllClubs.find(c => c.id === Number(clubAddTarget));
                                  if (club) {
                                    setDrawerStudentClubs(prev => [...prev, { clubId: club.id, name: club.name, emoji: club.emoji, color: club.color, bgColor: club.bgColor, role: 'member' }]);
                                  }
                                  setClubAddOpen(false);
                                  setClubAddTarget('');
                                }
                              } catch { /* silent */ }
                              finally { setClubSaving(false); }
                            }}
                            style={{ fontSize: 11, fontWeight: 700, background: clubAddTarget ? '#7c3aed' : '#e5e7eb', color: clubAddTarget ? '#fff' : '#9ca3af', border: 'none', borderRadius: 6, padding: '4px 12px', cursor: clubAddTarget ? 'pointer' : 'not-allowed', whiteSpace: 'nowrap' }}>
                            {clubSaving ? '…' : 'Join'}
                          </button>
                          <button type="button" onClick={() => { setClubAddOpen(false); setClubAddTarget(''); }}
                            style={{ fontSize: 11, fontWeight: 600, background: 'transparent', color: '#9ca3af', border: 'none', cursor: 'pointer', padding: '4px 6px' }}>✕</button>
                        </div>
                      )}
                      {drawerClubsLoading ? (
                        <div style={{ fontSize: 12, color: '#9ca3af', padding: '6px 0' }}>Loading clubs…</div>
                      ) : drawerStudentClubs.length === 0 ? (
                        <div style={{ fontSize: 12, color: '#9ca3af', padding: '6px 0', fontStyle: 'italic' }}>Not a member of any club yet.</div>
                      ) : (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {drawerStudentClubs.map(m => (
                            <div key={m.clubId} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: m.bgColor || '#f0effe', border: `1px solid ${m.color || '#7c3aed'}30`, borderRadius: 20, padding: '3px 10px 3px 8px', fontSize: 12 }}>
                              <span>{m.emoji || '🏛️'}</span>
                              <span style={{ fontWeight: 600, color: m.color || '#5b21b6' }}>{m.name}</span>
                              {m.role && m.role !== 'member' && (
                                <span style={{ fontSize: 10, color: m.color, background: `${m.color}20`, borderRadius: 8, padding: '1px 5px', fontWeight: 700 }}>{m.role}</span>
                              )}
                              <button type="button" title="Leave club"
                                onClick={async () => {
                                  if (!viewStudentId) return;
                                  setClubSaving(true);
                                  try {
                                    const res = await apiRequestWithRefreshResponse('/api/v1/students/groups/club-remove/', {
                                      method: 'POST',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({ studentId: viewStudentId, clubId: m.clubId }),
                                    });
                                    if (res.ok) {
                                      setDrawerStudentClubs(prev => prev.filter(x => x.clubId !== m.clubId));
                                    }
                                  } catch { /* silent */ }
                                  finally { setClubSaving(false); }
                                }}
                                style={{ fontSize: 10, color: '#9ca3af', background: 'none', border: 'none', cursor: 'pointer', padding: '0 0 0 2px', lineHeight: 1 }}>✕</button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* ── Stats row ── */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8 }}>
                      {[
                        { label: 'Events', value: myResults.length, icon: '🎯', color: '#4f39f6', bg: '#f0effe' },
                        { label: 'Total Pts', value: totalPts, icon: '⭐', color: '#d97706', bg: '#fffbeb' },
                        { label: 'Gold Medals', value: medals['1st'], icon: '🥇', color: '#b45309', bg: '#fef3c7' },
                      ].map(s => (
                        <div key={s.label} style={{ background: s.bg, border: `1px solid ${s.color}25`, borderRadius: 10, padding: '10px 8px', textAlign: 'center' }}>
                          <div style={{ fontSize: 18, lineHeight: 1, marginBottom: 2 }}>{s.icon}</div>
                          <div style={{ fontWeight: 800, fontSize: 18, color: s.color, lineHeight: 1.1 }}>{s.value}</div>
                          <div style={{ fontSize: 9, color: s.color, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', marginTop: 3, opacity: 0.75 }}>{s.label}</div>
                        </div>
                      ))}
                    </div>

                    {/* ── Medal badges ── */}
                    {(medals['1st'] + medals['2nd'] + medals['3rd']) > 0 && (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {medals['1st'] > 0 && <span style={{ background: '#fef3c7', border: '1px solid #fde68a', borderRadius: 20, padding: '3px 10px', fontSize: 11, fontWeight: 700, color: '#92400e' }}>🥇 {medals['1st']}× Gold</span>}
                        {medals['2nd'] > 0 && <span style={{ background: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: 20, padding: '3px 10px', fontSize: 11, fontWeight: 700, color: '#374151' }}>🥈 {medals['2nd']}× Silver</span>}
                        {medals['3rd'] > 0 && <span style={{ background: '#fdf2e9', border: '1px solid #f5c6a0', borderRadius: 20, padding: '3px 10px', fontSize: 11, fontWeight: 700, color: '#7c3100' }}>🥉 {medals['3rd']}× Bronze</span>}
                      </div>
                    )}

                    {/* ── Competition results ── */}
                    <div>
                      <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#747896', marginBottom: 8 }}>Competition Results</div>
                      {myResults.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '20px 12px', background: '#f8f9ff', borderRadius: 10, border: '1px solid #eceef6' }}>
                          <div style={{ fontSize: 32, marginBottom: 6 }}>🏆</div>
                          <p style={{ margin: 0, fontWeight: 600, color: '#6b7280', fontSize: 12 }}>No competition results yet</p>
                          <p style={{ margin: '4px 0 0', fontSize: 11, color: '#9ca3af', fontStyle: 'italic' }}>Results appear once competitions are finalised in InspireHub.</p>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          {myResults.map(({ comp, result }, i) => (
                            <div key={i} style={{ background: '#fafafa', border: '1px solid #eceef6', borderRadius: 10, padding: '10px 12px', display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                              <div style={{ fontSize: 20, lineHeight: 1, marginTop: 2, flexShrink: 0 }}>{MEDAL_ICONS[result.position as string] || '🏅'}</div>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontWeight: 600, fontSize: 13, color: '#1a1d33', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{comp.name}</div>
                                <div style={{ display: 'flex', gap: 5, marginTop: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                                  <span style={{ background: (POS_COLOR[result.position || ''] || '#6b7280'), color: '#fff', borderRadius: 20, padding: '1px 8px', fontSize: 10, fontWeight: 700 }}>{result.position || '–'}</span>
                                  {result.points ? <span style={{ fontSize: 11, color: '#6b7280' }}>⭐ {result.points} pts</span> : null}
                                  {comp.date ? <span style={{ fontSize: 11, color: '#9ca3af' }}>{new Date(comp.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</span> : null}
                                  {comp.comp_type ? <span style={{ fontSize: 10, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{comp.comp_type}</span> : null}
                                </div>
                                {result.personal_contribution && (
                                  <div style={{ fontSize: 11, color: '#6b7280', marginTop: 4, fontStyle: 'italic' }}>{result.personal_contribution}</div>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* ── AI Performance Review ── */}
                    <div style={{ background: '#fafafa', border: '1px solid #eceef6', borderRadius: 10, padding: '12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 20, height: 20, borderRadius: 6, background: 'linear-gradient(135deg,#7c3aed,#ec4899)', color: '#fff', fontSize: 9, fontWeight: 900 }}>AI</span>
                        <span style={{ fontSize: 12, fontWeight: 700, color: '#374151' }}>Performance Review</span>
                        {achievementsAiReview && (
                          <button type="button" onClick={() => setAchievementsAiEditing(v => !v)}
                            style={{ marginLeft: 'auto', fontSize: 11, fontWeight: 700, color: '#6b7280', background: '#f3f4f6', border: '1px solid #e5e7eb', borderRadius: 6, padding: '3px 9px', cursor: 'pointer' }}>
                            {achievementsAiEditing ? '👁 Preview' : '✏ Edit'}
                          </button>
                        )}
                        <button type="button" onClick={generateAiReview} disabled={achievementsAiBusy}
                          style={{ marginLeft: achievementsAiReview ? 4 : 'auto', display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 12px', background: 'linear-gradient(135deg,#7c3aed,#ec4899)', color: '#fff', border: 'none', borderRadius: 8, fontSize: 11.5, fontWeight: 700, cursor: achievementsAiBusy ? 'not-allowed' : 'pointer', opacity: achievementsAiBusy ? 0.6 : 1, whiteSpace: 'nowrap' }}>
                          {achievementsAiBusy ? '◌ Generating…' : achievementsAiReview ? '✨ Regenerate' : '✨ Generate AI Review'}
                        </button>
                      </div>
                      {achievementsAiError && (
                        <p style={{ fontSize: 12, color: '#b91c1c', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 6, padding: '6px 10px', marginBottom: 8, margin: '0 0 8px' }}>⚠ {achievementsAiError}</p>
                      )}
                      {achievementsAiBusy && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          {[0, 1, 2].map(i => <div key={i} style={{ height: 32, borderRadius: 8, background: 'linear-gradient(90deg,#f1f5f9 0%,#e2e8f0 40%,#f1f5f9 80%)', backgroundSize: '800px 100%', animation: 'inspireShimmer 1.4s linear infinite' }} />)}
                        </div>
                      )}
                      {!achievementsAiBusy && achievementsAiReview && (
                        achievementsAiEditing ? (
                          <textarea value={achievementsAiReview} onChange={e => setAchievementsAiReview(e.target.value)} rows={8}
                            style={{ width: '100%', borderRadius: 8, border: '1px solid #e5e7eb', padding: '10px 12px', fontSize: 12.5, color: '#374151', fontFamily: 'Georgia,serif', lineHeight: 1.7, resize: 'vertical', outline: 'none', boxSizing: 'border-box' }} />
                        ) : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            {[
                              { key: 'Compliment', icon: '💬', bg: '#fffbeb', border: '#fde68a', bar: '#f59e0b' },
                              { key: 'Performance Summary', icon: '🎯', bg: '#f5f3ff', border: '#ddd6fe', bar: '#7c3aed' },
                              { key: 'Encouragement', icon: '🚀', bg: '#f0fdf4', border: '#bbf7d0', bar: '#16a34a' },
                              { key: 'Practical Tips', icon: '💡', bg: '#f0f9ff', border: '#bae6fd', bar: '#0284c7' },
                            ].map(s => {
                              const matches = [...achievementsAiReview.matchAll(new RegExp('(' + ['Compliment', 'Performance Summary', 'Encouragement', 'Practical Tips'].map(h => h.replace(/ /g, '\\s+')).join('|') + ')\\s*:', 'gi'))];
                              const idx = matches.findIndex(m => new RegExp(s.key.replace(/ /g, '\\s+'), 'i').test(m[1]));
                              if (idx < 0) return null;
                              const start = matches[idx].index! + matches[idx][0].length;
                              const end = idx + 1 < matches.length ? matches[idx + 1].index! : achievementsAiReview.length;
                              const body = achievementsAiReview.slice(start, end).trim();
                              if (!body) return null;
                              return (
                                <div key={s.key} style={{ position: 'relative', background: s.bg, border: `1px solid ${s.border}`, borderRadius: 10, padding: '10px 10px 10px 14px', overflow: 'hidden' }}>
                                  <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, background: s.bar, borderRadius: '4px 0 0 4px' }} />
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 4 }}>
                                    <span style={{ fontSize: 12 }}>{s.icon}</span>
                                    <span style={{ fontSize: 10, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.08em', color: '#374151' }}>{s.key}</span>
                                  </div>
                                  <p style={{ margin: 0, fontSize: 12, color: '#374151', lineHeight: 1.7, fontFamily: 'Georgia,serif' }}>{body}</p>
                                </div>
                              );
                            }).filter(Boolean)}
                            {!['Compliment', 'Performance Summary', 'Encouragement', 'Practical Tips'].some(h => new RegExp(h, 'i').test(achievementsAiReview)) && (
                              <p style={{ fontSize: 12, color: '#374151', lineHeight: 1.7, whiteSpace: 'pre-wrap', fontFamily: 'Georgia,serif' }}>{achievementsAiReview}</p>
                            )}
                          </div>
                        )
                      )}
                    </div>
                  </div>
                );
              })()}
                </>
              )}
            </div>

            <div className="drawer-footer">
              <button type="button" className="outline-btn drawer-msg-btn" disabled title="Message parent (coming soon)">
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width="13" height="13" style={{marginRight:5}}><path d="M14 3H2a1 1 0 00-1 1v7a1 1 0 001 1h5l2 2 2-2h3a1 1 0 001-1V4a1 1 0 00-1-1z"/></svg>
                Message parent
              </button>
              <button
                type="button"
                className={viewStudent?.is_active ? "outline-btn" : "solid-btn"}
                onClick={() => {
                  if (!viewStudent) return;
                  const willDeactivate = viewStudent.is_active;
                  if (willDeactivate) {
                    openReasonModal({
                      title: `Deactivate ${fullName(viewStudent)}`,
                      message: "Pick a reason for deactivating this student. They can be reactivated later.",
                      presets: DEACTIVATE_REASONS,
                      confirmLabel: "Deactivate",
                      variant: "danger",
                      execute: async (reason) => { await toggleStudentStatus(reason); },
                    });
                  } else {
                    setPendingConfirm({
                      title: "Confirm Activation",
                      message: "Are you sure you want to activate this student?",
                      details: "The student will be marked active and visible in default lists.",
                      confirmLabel: "Activate",
                      variant: "primary",
                      execute: async () => { await toggleStudentStatus(); },
                    });
                  }
                }}
                disabled={viewTogglingStatus}
                title={viewStudent?.is_active ? "Deactivate this student" : "Activate this student"}
              >
                {viewTogglingStatus ? "Updating..." : viewStudent?.is_active ? "Deactivate" : "Activate"}
              </button>
              <Link
                href={viewStudentId ? `/students/add?mode=edit&id=${viewStudentId}` : "/students/add"}
                className="solid-btn drawer-edit-btn"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  height: 36,
                  padding: "0 16px",
                  borderRadius: 10,
                  background: "#4f39f6",
                  border: "1px solid #4f39f6",
                  color: "#fff",
                  fontSize: 13,
                  fontWeight: 600,
                  textDecoration: "none",
                  boxShadow: "0 8px 16px rgba(79, 57, 246, 0.18)",
                  whiteSpace: "nowrap",
                }}
              >
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" width="13" height="13"><path d="M11 2l3 3-8 8H3v-3L11 2z"/></svg>
                Edit profile
              </Link>
            </div>
          </aside>
        </div>
      ) : null}

      <ConfirmationModal
        isOpen={pendingConfirm !== null}
        title={pendingConfirm?.title ?? ""}
        message={pendingConfirm?.message ?? ""}
        details={pendingConfirm?.details}
        confirmLabel={pendingConfirm?.confirmLabel ?? "Confirm"}
        variant={pendingConfirm?.variant ?? "danger"}
        isConfirming={confirming}
        onConfirm={() => void runPendingConfirm()}
        onCancel={() => { if (!confirming) setPendingConfirm(null); }}
      />

      {pendingReason !== null && (
        <div className="reason-overlay" role="dialog" aria-modal="true" onClick={() => { if (!reasonBusy) setPendingReason(null); }}>
          <div className="reason-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="reason-head">
              <h3>{pendingReason.title}</h3>
              <button type="button" className="reason-x" aria-label="Close" disabled={reasonBusy} onClick={() => setPendingReason(null)}>×</button>
            </div>
            <p className="reason-msg">{pendingReason.message}</p>
            <div className="reason-chips">
              {pendingReason.presets.map((p) => (
                <button
                  key={p}
                  type="button"
                  className="reason-chip"
                  data-active={reasonPick === p}
                  onClick={() => setReasonPick(p)}
                  disabled={reasonBusy}
                >
                  {p}
                </button>
              ))}
            </div>
            <div className="reason-textarea-row">
              <textarea
                className="reason-textarea"
                placeholder="Add an optional note for the audit log…"
                value={reasonText}
                onChange={(e) => setReasonText(e.target.value)}
                rows={3}
                disabled={reasonBusy}
              />
              <button type="button" className="reason-ai-btn" onClick={aiHelpReason} disabled={reasonBusy} title="Draft a suggested note based on the selected reason">
                ✨ Draft with AI
              </button>
            </div>
            <div className="reason-footer">
              <button type="button" className="outline-btn" disabled={reasonBusy} onClick={() => setPendingReason(null)}>Cancel</button>
              <button
                type="button"
                className={pendingReason.variant === "danger" ? "danger-btn" : "solid-btn"}
                disabled={!finalReason.trim() || reasonBusy}
                onClick={() => void runPendingReason()}
                title={!finalReason.trim() ? "Pick or type a reason first" : undefined}
              >
                {reasonBusy ? "Saving…" : pendingReason.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      <style jsx>{`
        .student-list-panel {
          --ink: #0b0b14;
          --muted: #66677b;
          --line: #dfdfea;
          --card: #ffffff;
          --brand: #4f39f6;
          --soft: #f4f5fa;
          font-family: var(--font-manrope), "DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          color: #0b0b14;
          padding: 8px;
        }

        .page {
          background: #f8f8fc;
          border: 1px solid var(--line);
          border-radius: 16px;
          padding: 18px;
        }

        .page-head {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          flex-wrap: wrap;
          padding: 14px 24px;
          background: #ffffff;
          border: 1px solid rgba(0, 0, 0, 0.08);
          border-radius: 12px;
        }

        h1 {
          margin: 0;
          font-size: 32px;
          font-weight: 700;
          line-height: 1.15;
          letter-spacing: -0.02em;
          color: #0f172a;
          font-family: var(--font-playfair), Georgia, "Times New Roman", serif;
        }

        h1 em {
          color: #6c3ce1;
          font-family: var(--font-playfair), Georgia, "Times New Roman", serif;
          font-style: italic;
          font-weight: 400;
          font-size: 32px;
        }

        .page-head > div:first-child p {
          margin: 2px 0 0;
          font-size: 11px;
          color: #6B6A65;
        }

        .actions {
          display: flex;
          gap: 8px;
        }

        .btn {
          border-radius: 8px;
          padding: 7px 14px;
          font-size: 12px;
          text-decoration: none;
          border: 1px solid rgba(0, 0, 0, 0.12);
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          transition: all 0.12s;
          line-height: 1.4;
        }

        .btn-ghost {
          background: #fff;
          color: #181817;
        }
        .btn-ghost:hover {
          background: #F7F7F6;
        }

        .btn-primary {
          background: #5b4fcf;
          color: #fff;
          border-color: #5b4fcf;
        }
        .btn-primary:hover {
          background: #4a3fb8;
          border-color: #4a3fb8;
        }

        .enroll-btn {
          min-height: unset;
          padding: 7px 14px;
          font-weight: 500;
          border-radius: 8px;
          box-shadow: none;
          color: #fff;
        }

        .enroll-btn:hover {
          background: #4a3fb8;
          border-color: #4a3fb8;
          color: #fff;
        }

        .stats-grid {
          margin-top: 16px;
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 12px;
        }

        .stat-card {
          background: var(--card);
          border: 1px solid var(--line);
          border-radius: 14px;
          padding: 14px 16px;
        }

        .stat-card.attention {
          border-color: #f2d6a6;
          background: #fffdf8;
        }

        .stat-label {
          margin: 0;
          text-transform: uppercase;
          letter-spacing: 0.06em;
          font-size: 11px;
          color: #72758b;
          font-weight: 700;
        }

        .stat-value {
          margin: 10px 0 6px;
          color: #10122b;
          font-size: 44px;
          line-height: 1;
          font-family: var(--font-playfair-display), "Instrument Serif", Georgia, "Times New Roman", serif;
          font-weight: 500;
          letter-spacing: -0.02em;
          font-feature-settings: "lnum" 1, "pnum" 1;
        }

        .stat-hint {
          margin: 0;
          color: #72758b;
          font-size: 13px;
        }

        .flash {
          margin-top: 16px;
          border-radius: 10px;
          padding: 12px 14px;
          font-size: 14px;
          font-weight: 600;
        }

        .flash.success {
          background: #eff6ff;
          color: #1d4ed8;
          border: 1px solid #bfdbfe;
        }

        .flash.error {
          background: #fef2f2;
          color: #b91c1c;
          border: 1px solid #fecaca;
        }

        .list-shell {
          margin-top: 16px;
          background: transparent;
        }

        .sl-panel + .sl-panel {
          margin-top: 14px;
        }

        .toolbar {
          display: none;
        }

        /* ── Smart Filter Panel ── */
        .sf-panel {
          border-bottom: 1px solid #ececf4;
          background: #fbfbff;
        }

        .sf-searchbar {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 10px 14px;
          flex-wrap: nowrap;
        }

        .sf-search-wrap {
          position: relative;
          flex: 1;
          min-width: 180px;
        }

        .sf-search-icon {
          position: absolute;
          left: 10px;
          top: 50%;
          transform: translateY(-50%);
          color: #9a9db4;
          pointer-events: none;
          width: 13px;
          height: 13px;
        }

        .sf-search {
          width: 100%;
          height: 36px;
          border: 1px solid #dfe0eb;
          border-radius: 8px;
          padding: 0 12px 0 32px;
          background: #fff;
          font-size: 13px;
          color: #1a1d33;
          transition: border-color 0.15s;
        }

        .sf-search:focus {
          outline: none;
          border-color: #4f39f6;
          background: #fff;
          box-shadow: 0 0 0 3px rgba(79, 57, 246, 0.08);
        }

        .sf-toggle {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 0 12px;
          height: 36px;
          border: 1px solid #dfe0eb;
          border-radius: 8px;
          background: #fff;
          font-size: 12px;
          font-weight: 500;
          color: #42455d;
          cursor: pointer;
          white-space: nowrap;
          transition: all 0.15s;
          flex-shrink: 0;
        }

        .sf-toggle:hover {
          background: #f4f4fb;
          border-color: #c8cbf2;
        }

        .sf-toggle.open {
          background: #f0eeff;
          border-color: #c8c1f8;
          color: #3d33b2;
        }

        .sf-toggle.has-filters {
          background: #f0eeff;
          border-color: #c8c1f8;
          color: #3d33b2;
        }

        .sf-chevron {
          transition: transform 0.2s;
        }

        .sf-toggle.open .sf-chevron {
          transform: rotate(180deg);
        }

        .sf-badge {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-width: 18px;
          height: 18px;
          padding: 0 5px;
          border-radius: 20px;
          background: #4f39f6;
          color: #fff;
          font-size: 10px;
          font-weight: 700;
        }

        .sf-clear-all {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          padding: 0 10px;
          height: 30px;
          border: none;
          background: none;
          font-size: 11px;
          color: #9a9db4;
          cursor: pointer;
          white-space: nowrap;
          border-radius: 6px;
          transition: all 0.12s;
          flex-shrink: 0;
        }

        .sf-clear-all:hover {
          color: #b91c1c;
          background: #fef2f2;
        }

        .sf-body {
          border-top: 1px solid #ececf4;
          padding: 12px 14px 0;
          animation: sf-slide-in 0.15s ease;
        }

        @keyframes inspireShimmer {
          0%   { background-position: -400px 0; }
          100% { background-position:  400px 0; }
        }

        @keyframes sf-slide-in {
          from { opacity: 0; transform: translateY(-4px); }
          to   { opacity: 1; transform: translateY(0); }
        }

        .sf-row {
          display: flex;
          align-items: flex-start;
          gap: 10px;
          flex-wrap: wrap;
          margin-bottom: 10px;
        }

        .sf-label {
          font-size: 10px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.06em;
          color: #747896;
          padding-top: 6px;
          white-space: nowrap;
          min-width: 80px;
          flex-shrink: 0;
        }

        .sf-pills {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 6px;
          flex: 1;
        }

        .sf-pill {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          height: 30px;
          padding: 0 10px;
          border-radius: 20px;
          border: 1px solid #e8e8f0;
          background: #f7f7fb;
          color: #4b4d64;
          font-size: 12px;
          cursor: pointer;
          transition: all 0.12s;
          white-space: nowrap;
        }

        .sf-pill:hover {
          background: #f0eefd;
          border-color: #c8c1f8;
          color: #3d33b2;
        }

        .sf-pill.on {
          background: #4f39f6;
          border-color: #4f39f6;
          color: #fff;
        }

        .sf-pill.on span {
          background: rgba(255,255,255,0.2);
          color: #fff;
        }

        .sf-pill span {
          font-size: 10px;
          background: #ececf6;
          color: #3e4052;
          border-radius: 20px;
          padding: 1px 6px;
        }

        .sf-pill-info {
          font-size: 11px;
          color: #9a9db4;
          padding: 0 6px;
          border-left: 1px solid #e8e8f0;
          line-height: 30px;
        }

        .sf-pill-info strong {
          color: #4b4d64;
          font-weight: 600;
        }

        .sf-selects {
          display: flex;
          gap: 8px;
          flex-wrap: wrap;
          flex: 1;
        }

        .sf-select {
          height: 32px;
          border: 1px solid #dfe0eb;
          border-radius: 7px;
          padding: 0 10px;
          background: #fff;
          font-size: 12px;
          color: #42455d;
          min-width: 130px;
          transition: border-color 0.15s;
        }

        .sf-select:focus {
          outline: none;
          border-color: #4f39f6;
        }

        .sf-select:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        .sf-divider {
          height: 1px;
          background: #ececf4;
          margin: 2px 0 10px;
        }

        .sf-foot {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 8px 0 10px;
          gap: 8px;
          flex-wrap: wrap;
        }

        .sf-count {
          font-size: 11px;
          color: #747896;
        }

        .sf-count strong {
          color: #1a1d33;
          font-weight: 600;
        }

        .sf-reset {
          padding: 4px 10px;
          border-radius: 6px;
          border: 1px solid #dfe0eb;
          background: #fff;
          font-size: 11px;
          color: #6b6e8a;
          cursor: pointer;
          transition: all 0.12s;
        }

        .sf-reset:hover {
          background: #fef2f2;
          color: #b91c1c;
          border-color: #fecaca;
        }

        .sf-active-chips {
          display: flex;
          align-items: center;
          gap: 6px;
          flex-wrap: wrap;
          padding: 6px 14px 8px;
          border-top: 1px solid #ececf4;
        }

        .sf-atag {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          padding: 3px 8px;
          border-radius: 20px;
          background: #f0eeff;
          border: 1px solid #c8c1f8;
          color: #3d33b2;
          font-size: 11px;
          font-weight: 500;
        }

        .sf-atag button {
          border: none;
          background: none;
          color: #8b87cc;
          cursor: pointer;
          font-size: 10px;
          padding: 0;
          line-height: 1;
          margin-left: 2px;
          transition: color 0.1s;
        }

        .sf-atag button:hover {
          color: #b91c1c;
        }

        .sf-result-count {
          font-size: 11px;
          color: #9a9db4;
          margin-left: auto;
        }

        .bulk-bar {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          background: #090b1f;
          color: #fff;
          padding: 10px 14px;
          flex-wrap: wrap;
        }

        .bulk-bar strong {
          font-size: 14px;
        }

        .bulk-actions {
          display: flex;
          gap: 8px;
          flex-wrap: wrap;
        }

        .bulk-btn {
          border: 1px solid #252945;
          background: #1a1f38;
          color: #f8f8fe;
          border-radius: 9px;
          padding: 6px 12px;
          font-size: 12px;
          cursor: pointer;
        }

        .bulk-btn:disabled {
          opacity: 0.55;
          cursor: not-allowed;
        }

        .bulk-btn.danger {
          border-color: #6f2437;
          background: #b01948;
        }

        .table-card {
          overflow: hidden;
        }

        .loading-row,
        .empty-state {
          min-height: 220px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 10px;
          color: #6b6b7b;
        }

        .empty-state a {
          color: #4729f4;
          text-decoration: none;
          font-weight: 600;
        }

        .table-wrap {
          overflow-x: auto;
        }

        table {
          width: 100%;
          border-collapse: collapse;
          min-width: 880px;
          table-layout: auto;
        }

        th,
        td {
          padding: 10px 10px;
          border-bottom: 1px solid #ebebf3;
          text-align: left;
          font-size: 12.5px;
          vertical-align: middle;
        }

        th:last-child,
        td:last-child {
          text-align: right;
          padding-right: 14px;
        }

        th {
          background: #fbfbff;
          color: #6d7086;
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 0.04em;
          font-weight: 700;
        }

        tbody tr:hover {
          background: #faf9ff;
        }

        .student-cell {
          display: flex;
          align-items: center;
          gap: 10px;
        }

        .avatar {
          width: 34px;
          height: 34px;
          border-radius: 50%;
          background: #ece8ff;
          color: #4738ca;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          font-size: 12px;
          font-weight: 700;
          flex-shrink: 0;
        }

        .primary {
          margin: 0;
          color: #121529;
          font-size: 14px;
          font-weight: 600;
        }

        .secondary {
          margin: 2px 0 0;
          color: #7a7d94;
          font-size: 12px;
        }

        .tiny-chip {
          margin-left: 8px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-width: 20px;
          height: 20px;
          border-radius: 5px;
          background: #ecebff;
          color: #5045cf;
          font-size: 11px;
          padding: 0 6px;
        }

        .status {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          border-radius: 999px;
          padding: 5px 10px;
          font-size: 12px;
          font-weight: 700;
          border: none;
          background: none;
          cursor: pointer;
          transition: all 0.2s ease;
        }

        .status.active {
          background: #ecfdf3;
          color: #047857;
        }

        .status.active:hover {
          background: #d1fae5;
          color: #065f46;
        }

        .status.inactive {
          background: #f3f4f6;
          color: #4b5563;
        }

        .status.inactive:hover {
          background: #e5e7eb;
          color: #1f2937;
        }

        .status.pending {
          background: #fff7e8;
          color: #a16207;
        }

        .status.pending:hover {
          background: #fef3c7;
          color: #92400e;
        }

        .status.archived {
          background: #fee2e2;
          color: #b91c1c;
        }

        .status.archived:hover {
          background: #fecaca;
          color: #991b1b;
        }

        .row-actions {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          opacity: 1;
          pointer-events: auto;
        }

        tbody tr:hover .row-actions,
        .row-selected .row-actions {
          opacity: 1;
          pointer-events: auto;
        }

        .icon-action {
          position: relative;
          border: 1px solid #E5E7F0;
          background: #fff;
          color: #5b5f7a;
          text-decoration: none;
          font-size: 12px;
          font-weight: 600;
          border-radius: 7px;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 28px;
          height: 28px;
          padding: 0;
          transition: background 0.12s, color 0.12s, border-color 0.12s;
        }

        /* Tooltip — uses native title attribute via ::after for nicer styling */
        .icon-action[title] {
          /* hide default browser title delay by suppressing it; show CSS tip */
        }

        .icon-action::after {
          content: attr(title);
          position: absolute;
          bottom: calc(100% + 6px);
          left: 50%;
          transform: translateX(-50%);
          background: #1f2330;
          color: #fff;
          font-size: 10.5px;
          font-weight: 500;
          padding: 4px 8px;
          border-radius: 4px;
          white-space: nowrap;
          pointer-events: none;
          opacity: 0;
          transition: opacity 0.12s;
          z-index: 50;
        }

        .icon-action:hover::after {
          opacity: 1;
        }

        .icon-glyph {
          font-size: 14px;
          line-height: 1;
          display: inline-flex;
          align-items: center;
          justify-content: center;
        }

        .icon-action:hover {
          color: var(--brand);
          border-color: #c8cbf2;
          background: #f4f3ff;
        }

        .icon-action.icon-archive:hover {
          color: #dc2626;
          border-color: #fca5a5;
          background: #fff1f1;
        }

        .icon-action.icon-view:hover {
          color: #0891b2;
          border-color: #a5d8e8;
          background: #f0f9ff;
        }

        .icon-action.icon-msg:hover {
          color: #059669;
          border-color: #6ee7b7;
          background: #f0fdf4;
        }

        .icon-action:disabled {
          opacity: 0.45;
          cursor: not-allowed;
        }
        
        .row-actions:empty {
          display: none;
        }

        .row-actions a {
          color: #5b5f7a;
          text-decoration: none;
          font-size: 12px;
          font-weight: 600;
        }

        .sr-only {
          position: absolute;
          width: 1px;
          height: 1px;
          padding: 0;
          margin: -1px;
          overflow: hidden;
          clip: rect(0, 0, 0, 0);
          white-space: nowrap;
          border: 0;
        }

        .row-actions a:hover {
          color: var(--brand);
        }

        .meta-row {
          padding: 8px 14px 0;
          color: #6f7287;
          font-size: 12px;
        }

        .view-overlay {
          position: fixed;
          inset: 0;
          background: rgba(7, 10, 26, 0.36);
          backdrop-filter: blur(2px);
          z-index: 1100;
          display: flex;
          justify-content: flex-end;
        }

        .view-drawer {
          width: min(420px, 100vw);
          height: 100%;
          background: #ffffff;
          border-left: 1px solid #e5e7f3;
          display: flex;
          flex-direction: column;
        }

        .drawer-head {
          padding: 16px 18px;
          border-bottom: 1px solid #eceef6;
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 10px;
        }

        .drawer-id {
          display: flex;
          gap: 10px;
          align-items: center;
        }

        .drawer-avatar {
          width: 44px;
          height: 44px;
          border-radius: 50%;
          background: #ece8ff;
          color: #4f39f6;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          font-weight: 700;
        }

        .drawer-head h3 {
          margin: 0;
          font-size: 20px;
          font-family: var(--font-playfair-display), "Instrument Serif", Georgia, "Times New Roman", serif;
          letter-spacing: -0.01em;
          color: #1a1d33;
        }

        .drawer-head p {
          margin: 4px 0 0;
          font-size: 13px;
          color: #70728a;
        }

        .drawer-close {
          width: 30px;
          height: 30px;
          border-radius: 8px;
          border: 1px solid #dfe2f0;
          background: #f7f8fc;
          cursor: pointer;
        }

        .drawer-tabs {
          padding: 10px 18px;
          display: grid;
          grid-template-columns: repeat(5, minmax(0, 1fr));
          gap: 6px;
          border-bottom: 1px solid #eceef6;
        }


        .tab {
          height: 30px;
          border: 1px solid #e1e4f2;
          border-radius: 8px;
          background: #f8f9ff;
          color: #666b84;
          font-size: 11px;
          cursor: pointer;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          padding: 0 4px;
        }

        .tab.active {
          background: #fff;
          border-color: #d3d7ef;
          color: #1a1e37;
          font-weight: 600;
        }

        .drawer-body {
          flex: 1;
          overflow: auto;
          padding: 14px 18px;
        }

        .drawer-note,
        .drawer-error {
          margin: 0 0 12px;
          font-size: 13px;
        }

        .drawer-error {
          color: #b91c1c;
        }

        .drawer-section {
          border-top: 1px solid #eceef6;
          padding-top: 12px;
          margin-top: 10px;
        }

        .drawer-section-title {
          margin: 0 0 8px;
          text-transform: uppercase;
          letter-spacing: 0.06em;
          font-size: 11px;
          color: #747896;
          font-weight: 700;
        }

        .drawer-row {
          display: grid;
          grid-template-columns: 110px 1fr;
          gap: 10px;
          align-items: start;
          padding: 8px 0;
          border-bottom: 1px dashed #eceef6;
          font-size: 14px;
        }

        .drawer-row span {
          color: #6f7289;
        }

        .drawer-row strong {
          color: #1f2237;
          font-weight: 600;
        }

        .drawer-footer {
          border-top: 1px solid #eceef6;
          padding: 12px 18px;
          display: flex;
          justify-content: flex-end;
          gap: 10px;
          flex-wrap: wrap;
        }

        .outline-btn,
        .solid-btn {
          height: 36px;
          border-radius: 10px;
          padding: 0 14px;
          font-size: 13px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          text-decoration: none;
        }

        .outline-btn {
          border: 1px solid #d8daea;
          background: #fff;
          color: #575b76;
          cursor: pointer;
        }

        .outline-btn:disabled {
          opacity: 0.55;
          cursor: not-allowed;
        }

        .solid-btn {
          border: 1px solid #4f39f6;
          background: #4f39f6;
          color: #fff;
          font-weight: 600;
          box-shadow: 0 8px 16px rgba(79, 57, 246, 0.18);
          cursor: pointer;
        }

        .drawer-edit-btn {
          min-width: 120px;
          color: #fff !important;
          text-decoration: none;
          gap: 6px;
          display: inline-flex !important;
          align-items: center;
          justify-content: center;
          height: 36px;
          padding: 0 14px;
          font-weight: 600;
        }

        .drawer-edit-btn:hover {
          background: #422fe8;
          border-color: #422fe8;
          color: #fff !important;
          text-decoration: none;
        }

        .drawer-deactivate-btn {
          border-color: #fca5a5;
          color: #b91c1c;
        }

        .drawer-deactivate-btn:hover {
          background: #fff1f1;
          border-color: #f87171;
        }

        .drawer-activate-btn {
          border-color: #86efac;
          color: #15803d;
        }

        .drawer-activate-btn:hover {
          background: #f0fdf4;
          border-color: #4ade80;
        }

        .drawer-msg-btn {
          gap: 4px;
        }

        @media (max-width: 1200px) {
          .stats-grid {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
        }

        @media (max-width: 860px) {
          .stats-grid {
            grid-template-columns: 1fr;
          }

          .filter-row {
            margin-left: 0;
            width: 100%;
          }

          .field {
            flex: 1;
            min-width: 120px;
          }
        }

        /* ═══════════════════════════════════════════
           sl-* — Two-panel accordion layout
        ═══════════════════════════════════════════ */

        .sl-panel {
          border: 1px solid var(--line);
          border-radius: 14px;
          background: #fff;
          overflow: hidden;
        }

        .sl-panel:last-child {
          border-bottom: 1px solid var(--line);
        }

        /* Panel header */
        .sl-panel-hd {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 13px 16px;
          cursor: pointer;
          user-select: none;
          transition: background 0.12s;
        }

        .sl-panel-hd:hover {
          background: #f8f8fc;
        }

        .sl-panel-hd:focus-visible {
          outline: 2px solid #4f39f6;
          outline-offset: -2px;
        }

        /* Numbered badge */
        .sl-panel-num {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 22px;
          height: 22px;
          border-radius: 50%;
          background: #EEEDFE;
          color: #3C3489;
          font-size: 10px;
          font-weight: 700;
          flex-shrink: 0;
        }

        /* Panel icon */
        .sl-panel-icon {
          flex-shrink: 0;
          opacity: 0.8;
        }

        /* Title block */
        .sl-panel-title-block {
          display: flex;
          flex-direction: column;
          gap: 1px;
        }

        .sl-panel-title {
          font-size: 13px;
          font-weight: 600;
          color: #1a1d33;
          line-height: 1.2;
        }

        .sl-panel-desc {
          font-size: 11px;
          color: #8b8ea8;
          line-height: 1;
        }

        /* Active filter tag row */
        .sl-panel-tags {
          display: flex;
          align-items: center;
          gap: 5px;
          flex-wrap: wrap;
          margin-left: 4px;
        }

        /* Tag pill */
        .sl-atag {
          display: inline-flex;
          align-items: center;
          gap: 3px;
          padding: 2px 8px;
          border-radius: 20px;
          font-size: 11px;
          font-weight: 500;
          white-space: nowrap;
        }

        .sl-atag.p-purple {
          background: #f0eeff;
          border: 1px solid #c8c1f8;
          color: #3d33b2;
        }

        .sl-atag.p-blue {
          background: #eff6ff;
          border: 1px solid #bfdbfe;
          color: #1d4ed8;
        }

        .sl-atag.p-amber {
          background: #fffbeb;
          border: 1px solid #fde68a;
          color: #92400e;
        }

        .sl-atag.p-gray {
          background: #f3f4f6;
          border: 1px solid #d1d5db;
          color: #374151;
        }

        .sl-atag-count {
          font-size: 11px;
          color: #9a9db4;
          white-space: nowrap;
          padding: 0 4px;
        }

        /* Chevron */
        .sl-chevron {
          transition: transform 0.2s;
          color: #9a9db4;
          flex-shrink: 0;
        }

        .sl-chevron.open {
          transform: rotate(180deg);
        }

        /* Panel body (expanded) */
        .sl-panel-body {
          border-top: 1px solid #ececf4;
          animation: sl-expand 0.15s ease;
        }

        @keyframes sl-expand {
          from { opacity: 0; transform: translateY(-4px); }
          to   { opacity: 1; transform: translateY(0); }
        }

        /* Filter body */
        .sl-filter-body {
          padding: 14px 16px 0;
        }

        /* Row 1: search + selects */
        .sl-filter-row1 {
          display: flex;
          align-items: flex-end;
          gap: 12px;
          flex-wrap: wrap;
          margin-bottom: 12px;
        }

        /* Row 2: status pills */
        .sl-filter-row2 {
          display: flex;
          align-items: flex-start;
          gap: 12px;
          flex-wrap: wrap;
          margin-bottom: 12px;
        }

        /* Field group */
        .sl-fg {
          display: flex;
          flex-direction: column;
          gap: 4px;
        }

        .sl-fg-search {
          flex: 0 0 220px;
          min-width: 200px;
        }

        .sl-fg-label {
          font-size: 10px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.06em;
          color: #747896;
          white-space: nowrap;
        }

        /* Search input */
        .sl-search-wrap {
          position: relative;
        }

        .sl-search-icon {
          position: absolute;
          left: 10px;
          top: 50%;
          transform: translateY(-50%);
          color: #9a9db4;
          pointer-events: none;
          width: 13px;
          height: 13px;
        }

        .sl-search {
          width: 100%;
          height: 36px;
          border: 1px solid #dfe0eb;
          border-radius: 8px;
          padding: 0 12px 0 32px;
          background: #fff;
          font-size: 13px;
          color: #1a1d33;
          transition: border-color 0.15s;
          box-sizing: border-box;
        }

        .sl-search:focus {
          outline: none;
          border-color: #4f39f6;
          box-shadow: 0 0 0 3px rgba(79, 57, 246, 0.08);
        }

        /* Select */
        .sl-fsel {
          height: 36px;
          border: 1px solid #dfe0eb;
          border-radius: 8px;
          padding: 0 10px;
          background: #fff;
          font-size: 12px;
          color: #42455d;
          min-width: 140px;
          transition: border-color 0.15s;
          cursor: pointer;
        }

        .sl-fsel:focus {
          outline: none;
          border-color: #4f39f6;
        }

        .sl-fsel:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        /* Status pills */
        .sl-pills {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 6px;
        }

        .sl-pill {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          height: 30px;
          padding: 0 10px;
          border-radius: 20px;
          border: 1px solid #e8e8f0;
          background: #f7f7fb;
          color: #4b4d64;
          font-size: 12px;
          cursor: pointer;
          transition: all 0.12s;
          white-space: nowrap;
        }

        .sl-pill:hover {
          background: #f0eefd;
          border-color: #c8c1f8;
          color: #3d33b2;
        }

        .sl-pill.on {
          background: #4f39f6;
          border-color: #4f39f6;
          color: #fff;
        }

        .sl-pill.on span {
          background: rgba(255,255,255,0.2);
          color: #fff;
        }

        .sl-pill span {
          font-size: 10px;
          background: #ececf6;
          color: #3e4052;
          border-radius: 20px;
          padding: 1px 6px;
        }

        .sl-pill-sep {
          font-size: 11px;
          color: #9a9db4;
          padding: 0 6px;
          border-left: 1px solid #e8e8f0;
          line-height: 30px;
          white-space: nowrap;
        }

        .sl-pill-sep strong {
          color: #4b4d64;
          font-weight: 600;
        }

        /* Divider between filter rows */
        .sl-filter-divider {
          height: 1px;
          background: #ececf4;
          margin: 0 0 12px;
        }

        /* Filter footer */
        .sl-filter-foot {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 10px 16px 12px;
          gap: 8px;
          flex-wrap: wrap;
          border-top: 1px solid #ececf4;
          background: #fafbff;
        }

        .sl-filter-foot-left {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-wrap: wrap;
        }

        .sl-filter-count {
          font-size: 11px;
          color: #747896;
        }

        .sl-filter-count strong {
          color: #1a1d33;
          font-weight: 600;
        }

        .sl-reset-btn {
          padding: 4px 10px;
          border-radius: 6px;
          border: 1px solid #dfe0eb;
          background: #fff;
          font-size: 11px;
          color: #6b6e8a;
          cursor: pointer;
          transition: all 0.12s;
        }

        .sl-reset-btn:hover {
          background: #fef2f2;
          color: #b91c1c;
          border-color: #fecaca;
        }

        /* Apply button */
        .sl-apply-btn {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          height: 34px;
          padding: 0 16px;
          border-radius: 8px;
          border: none;
          background: #4f39f6;
          color: #fff;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          transition: background 0.12s;
          box-shadow: 0 4px 12px rgba(79, 57, 246, 0.25);
        }

        .sl-apply-btn:hover {
          background: #3d2ed6;
        }

        /* Pill count badge (e.g., "All 83") */
        .sl-pill-ct {
          display: inline-block;
          margin-left: 5px;
          padding: 1px 6px;
          background: rgba(0, 0, 0, 0.06);
          color: inherit;
          border-radius: 20px;
          font-size: 10px;
          font-weight: 500;
          line-height: 1.4;
        }
        .sl-pill.on .sl-pill-ct {
          background: rgba(255, 255, 255, 0.22);
          color: #fff;
        }
        .sl-pill.on-amber {
          background: #FAEEDA;
          color: #633806;
          border-color: #EF9F27;
        }
        .sl-pill.on-amber .sl-pill-ct {
          background: rgba(99, 56, 6, 0.15);
          color: #633806;
        }

        /* Saved presets footer area */
        .sl-presets {
          display: flex;
          align-items: center;
          gap: 6px;
          flex-wrap: wrap;
        }
        .sl-presets-label {
          font-size: 10px;
          color: #9a9db4;
          text-transform: uppercase;
          letter-spacing: 0.06em;
          margin-right: 2px;
        }
        .sl-ptag {
          padding: 3px 9px;
          border-radius: 20px;
          font-size: 11px;
          font-weight: 500;
          border: 1px solid #dfe0eb;
          background: #fff;
          color: #6b6e8a;
          cursor: pointer;
          transition: all 0.12s;
          white-space: nowrap;
        }
        .sl-ptag:hover {
          background: #f3f4fb;
          color: #1a1d33;
        }
        .sl-ptag.saved {
          background: #EEEDFE;
          color: #3C3489;
          border-color: #AFA9EC;
        }
        .sl-ptag.saved:hover {
          background: #DEDBFE;
        }

        /* Class accordion: full-name and progress */
        .sl-cls-full {
          font-size: 11px;
          color: #747896;
          margin-left: 6px;
          font-weight: 400;
        }
        .sl-cls-progress {
          display: flex;
          align-items: center;
          gap: 6px;
          flex-shrink: 0;
          margin-left: 6px;
        }
        .sl-cls-progress-bar {
          width: 56px;
          height: 4px;
          background: #ececf4;
          border-radius: 4px;
          overflow: hidden;
        }
        .sl-cls-progress-fill {
          height: 100%;
          background: #4f39f6;
          transition: width 0.25s ease;
        }
        .sl-cls-progress-pct {
          font-size: 11px;
          color: #747896;
          min-width: 30px;
          text-align: right;
        }

        .sl-atag.p-green {
          background: #E1F5EE;
          color: #085041;
        }

        .sl-school-toggle {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 8px 14px;
          margin: 0 0 10px;
          background: #F5F6FB;
          border: 1px solid #E5E7F0;
          border-radius: 8px;
          font-size: 12px;
          color: #4B4A45;
        }

        .sl-school-toggle-btn {
          appearance: none;
          background: #fff;
          border: 1px solid #D4D6E0;
          color: #5b4fcf;
          font-size: 11.5px;
          font-weight: 600;
          padding: 5px 12px;
          border-radius: 6px;
          cursor: pointer;
          transition: background 0.15s, border-color 0.15s;
        }

        .sl-school-toggle-btn:hover {
          background: #ECEEFE;
          border-color: #5b4fcf;
        }

        .sl-apply-cta {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 8px;
          padding: 40px 16px;
          text-align: center;
          background: linear-gradient(180deg, #fafbff, #f3f4ff);
          border: 1px dashed #c7c4ee;
          border-radius: 12px;
          margin: 8px;
        }
        .sl-apply-cta-title {
          font-size: 14px;
          color: #1a1d33;
          margin: 6px 0 0;
        }
        .sl-apply-cta-title strong {
          color: #4f39f6;
        }
        .sl-apply-cta-sub {
          font-size: 12px;
          color: #747896;
          margin: 0 0 8px;
        }

        /* Bulk bar */
        .sl-bulk-bar {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          background: #090b1f;
          color: #fff;
          padding: 10px 14px;
          flex-wrap: wrap;
        }

        .sl-bulk-bar strong {
          font-size: 13px;
        }

        .sl-bulk-actions {
          display: flex;
          gap: 6px;
          flex-wrap: wrap;
        }

        .sl-bulk-btn {
          border: 1px solid #252945;
          background: #1a1f38;
          color: #f8f8fe;
          border-radius: 8px;
          padding: 5px 11px;
          font-size: 12px;
          cursor: pointer;
          transition: background 0.12s;
        }

        .sl-bulk-btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        .sl-bulk-btn.danger {
          border-color: #6f2437;
          background: #b01948;
        }

        /* Table card */
        .sl-table-card {
          overflow: hidden;
        }

        /* Loading / empty */
        .sl-loading-row,
        .sl-empty {
          min-height: 160px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 10px;
          color: #6b6b7b;
          font-size: 13px;
          padding: 20px;
          text-align: center;
        }

        .sl-empty p {
          margin: 0;
          color: #6b6b7b;
        }

        /* ── Browse by Class panel body ── */
        .sl-browse-body {
          padding: 12px 14px;
          display: flex;
          flex-direction: column;
          gap: 8px;
          animation: sl-expand 0.15s ease;
        }

        /* Class accordion item */
        .sl-cls-acc {
          border: 1px solid #E6E8EE;
          border-radius: 12px;
          overflow: hidden;
          background: #fff;
          box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
          transition: border-color 0.15s, box-shadow 0.15s;
        }

        /* Class accordion header */
        .sl-cls-hd {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 14px 18px;
          cursor: pointer;
          user-select: none;
          background: #FBFCFE;
          border-bottom: 1px solid transparent;
          transition: background 0.12s, border-color 0.12s;
        }

        .sl-cls-hd:hover {
          background: #F4F8FB;
        }

        .sl-cls-acc.open {
          border-color: #D6E8DD;
          box-shadow: 0 4px 14px rgba(16, 132, 96, 0.06);
          border-left: 3px solid #16A37B;
        }

        .sl-cls-acc.open .sl-cls-hd {
          background: linear-gradient(180deg, #F1FAF5 0%, #FBFEFC 100%);
          border-bottom: 1px solid #E5EFE9;
        }

        .sl-cls-hd:focus-visible {
          outline: 2px solid #4f39f6;
          outline-offset: -2px;
        }

        /* Chevron for class */
        .sl-cls-chev {
          flex-shrink: 0;
          color: #b0b3cc;
          transition: transform 0.2s;
        }

        .sl-cls-chev.open {
          transform: rotate(90deg);
          color: #4f39f6;
        }

        .sl-cls-name-wrap {
          flex: 1;
          min-width: 0;
        }

        .sl-cls-name {
          font-size: 14px;
          font-weight: 600;
          color: #1a1d33;
          display: block;
        }

        .sl-cls-subtitle {
          font-size: 11px;
          color: #9a9db4;
          display: block;
          margin-top: 1px;
        }

        .sl-cls-badges {
          display: flex;
          gap: 5px;
          align-items: center;
          flex-wrap: wrap;
        }

        .sl-badge {
          display: inline-flex;
          align-items: center;
          padding: 3px 8px;
          border-radius: 20px;
          font-size: 11px;
          font-weight: 600;
          white-space: nowrap;
          gap: 3px;
        }

        .sl-badge.p-blue {
          background: #eff6ff;
          color: #1d4ed8;
          border: 1px solid #bfdbfe;
        }

        .sl-badge.p-gray {
          background: #f3f4f6;
          color: #374151;
          border: 1px solid #d1d5db;
        }

        .sl-badge.p-green {
          background: #f0fdf4;
          color: #166534;
          border: 1px solid #bbf7d0;
        }

        .sl-badge.p-amber {
          background: #fffbeb;
          color: #92400e;
          border: 1px solid #fde68a;
        }

        .sl-badge.p-red {
          background: #fef2f2;
          color: #991b1b;
          border: 1px solid #fecaca;
        }

        /* Class body (sections) */
        .sl-cls-body {
          border-top: 1px solid #f0f0f8;
          background: #fcfcff;
        }

        /* Section tabs */
        .sl-sec-tabs {
          display: flex;
          align-items: center;
          gap: 0;
          padding: 0 14px;
          border-bottom: 1px solid var(--line);
          overflow-x: auto;
          background: #fafbff;
        }

        .sl-stab {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 9px 14px;
          border: none;
          border-bottom: 2px solid transparent;
          background: none;
          color: #6b6e8a;
          font-size: 12px;
          font-weight: 500;
          cursor: pointer;
          white-space: nowrap;
          transition: all 0.12s;
          margin-bottom: -1px;
        }

        .sl-stab:hover {
          color: #4f39f6;
        }

        .sl-stab.active {
          color: #4f39f6;
          border-bottom-color: #4f39f6;
          font-weight: 600;
        }

        .sl-stab-ct {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-width: 18px;
          height: 18px;
          padding: 0 4px;
          border-radius: 20px;
          background: #ece8ff;
          color: #4f39f6;
          font-size: 10px;
          font-weight: 700;
        }

        .sl-stab.active .sl-stab-ct {
          background: #4f39f6;
          color: #fff;
        }

        /* Section pane */
        .sl-sec-pane {
          padding: 10px 14px 6px;
        }

        .sl-sec-bar {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 8px;
          padding: 4px 0 10px;
        }

        .sl-sec-check {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          cursor: pointer;
        }

        .sl-sec-check input[type="checkbox"] {
          width: 14px;
          height: 14px;
          accent-color: #4f39f6;
          cursor: pointer;
        }

        .sl-sec-bulk {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          flex-wrap: wrap;
          padding: 8px 10px;
          margin: 0 0 10px;
          background: linear-gradient(180deg, #f4f1ff 0%, #ecebff 100%);
          border: 1px solid #d6d2ff;
          border-radius: 10px;
          color: #2f2a5a;
          font-size: 12px;
        }

        .sl-sec-bulk strong {
          color: #4f39f6;
          font-weight: 700;
        }

        .sl-sec-bulk-actions {
          display: flex;
          gap: 6px;
          flex-wrap: wrap;
        }

        tr.row-selected td {
          background: #f4f1ff !important;
        }

        tr.row-archived td {
          box-shadow: inset 0 2px 0 #f97316, inset 0 -2px 0 #f97316;
          background: #fff7ed !important;
        }
        tr.row-archived td:first-child {
          box-shadow: inset 2px 2px 0 #f97316, inset 0 -2px 0 #f97316;
        }
        tr.row-archived td:last-child {
          box-shadow: inset -2px 2px 0 #f97316, inset 0 -2px 0 #f97316;
        }

        /* Reason modal */
        .reason-overlay {
          position: fixed;
          inset: 0;
          background: rgba(15, 16, 32, 0.55);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 1200;
          padding: 16px;
        }
        .reason-dialog {
          background: #fff;
          border-radius: 14px;
          width: 100%;
          max-width: 520px;
          padding: 20px 22px 18px;
          box-shadow: 0 20px 60px rgba(0,0,0,0.25);
          font-family: var(--font-manrope), -apple-system, "Segoe UI", sans-serif;
        }
        .reason-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 6px;
        }
        .reason-head h3 {
          margin: 0;
          font-size: 17px;
          color: #0b0b14;
          font-weight: 700;
        }
        .reason-x {
          background: transparent;
          border: 0;
          font-size: 24px;
          line-height: 1;
          color: #6f7287;
          cursor: pointer;
          padding: 0 4px;
        }
        .reason-msg {
          color: #555874;
          font-size: 13px;
          margin: 0 0 12px;
        }
        .reason-chips {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
          margin-bottom: 12px;
        }
        .reason-chip {
          padding: 6px 12px;
          border-radius: 20px;
          border: 1px solid #dfe0eb;
          background: #f8f8fc;
          font-size: 12px;
          color: #42455d;
          cursor: pointer;
          transition: all 0.12s;
        }
        .reason-chip:hover {
          border-color: #4f39f6;
          color: #4f39f6;
        }
        .reason-chip[data-active="true"] {
          background: #4f39f6;
          color: #fff;
          border-color: #4f39f6;
        }
        .reason-textarea-row {
          display: flex;
          flex-direction: column;
          gap: 6px;
          margin-bottom: 14px;
        }
        .reason-textarea {
          width: 100%;
          border: 1px solid #dfe0eb;
          border-radius: 8px;
          padding: 8px 10px;
          font-size: 13px;
          font-family: inherit;
          resize: vertical;
          min-height: 70px;
          color: #0b0b14;
        }
        .reason-textarea:focus {
          outline: none;
          border-color: #4f39f6;
          box-shadow: 0 0 0 3px rgba(79,57,246,0.15);
        }
        .reason-ai-btn {
          align-self: flex-end;
          padding: 6px 12px;
          border-radius: 8px;
          border: 1px dashed #4f39f6;
          background: #f4f1ff;
          color: #4f39f6;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
        }
        .reason-ai-btn:hover {
          background: #ebe7ff;
        }
        .reason-ai-btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
        .reason-footer {
          display: flex;
          justify-content: flex-end;
          gap: 8px;
        }
        .reason-footer .danger-btn {
          background: #dc2626;
          color: #fff;
          border: 0;
          border-radius: 8px;
          padding: 8px 16px;
          font-weight: 600;
          font-size: 13px;
          cursor: pointer;
        }
        .reason-footer .danger-btn:disabled {
          opacity: 0.55;
          cursor: not-allowed;
        }
        .reason-footer .solid-btn {
          background: #4f39f6;
          color: #fff;
          border: 0;
          border-radius: 8px;
          padding: 8px 16px;
          font-weight: 600;
          font-size: 13px;
          cursor: pointer;
        }
        .reason-footer .outline-btn {
          background: #fff;
          color: #42455d;
          border: 1px solid #dfe0eb;
          border-radius: 8px;
          padding: 8px 14px;
          font-size: 13px;
          cursor: pointer;
        }

        .sl-sec-count {
          font-size: 12px;
          color: #6f7287;
        }

        .sl-sec-export {
          padding: 4px 10px;
          border-radius: 7px;
          border: 1px solid #dfe0eb;
          background: #fff;
          font-size: 11px;
          color: #42455d;
          cursor: pointer;
          transition: all 0.12s;
        }

        .sl-sec-export:hover {
          background: #f4f4fb;
          border-color: #c8cbf2;
          color: #4f39f6;
        }

        .sl-sec-empty {
          padding: 24px 14px;
          text-align: center;
          color: #9a9db4;
          font-size: 13px;
        }

        /* Section table footer */
        .sl-tbl-foot {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 8px 0 4px;
          font-size: 12px;
          color: #9a9db4;
          gap: 12px;
        }

        .sl-foot-right {
          display: inline-flex;
          align-items: center;
          gap: 12px;
        }

        /* Small pagination buttons inside accordion footer */
        .sl-pager {
          display: inline-flex;
          align-items: center;
          gap: 3px;
        }
        .sl-pager-btn {
          min-width: 20px;
          height: 20px;
          padding: 0 5px;
          font-size: 10.5px;
          font-weight: 600;
          line-height: 1;
          color: #3a3a4a;
          background: #fff;
          border: 1px solid #e6e6ec;
          border-radius: 5px;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          transition: background 0.15s, color 0.15s, border-color 0.15s;
        }
        .sl-pager-btn:hover:not(:disabled) {
          background: #f5f3fe;
          border-color: #4f39f6;
          color: #4f39f6;
        }
        .sl-pager-btn:disabled {
          opacity: 0.45;
          cursor: not-allowed;
        }
        .sl-pager-btn-active {
          background: #4f39f6;
          border-color: #4f39f6;
          color: #fff;
        }
        .sl-pager-btn-active:hover {
          background: #4f39f6;
          color: #fff;
        }
        .sl-pager-ellipsis {
          font-size: 10.5px;
          color: #9a9db4;
          padding: 0 2px;
        }

        .sl-add-link {
          color: #4f39f6;
          text-decoration: none;
          font-weight: 600;
          font-size: 12px;
          transition: color 0.12s;
        }

        .sl-add-link:hover {
          color: #3d2ed6;
        }

        @media (max-width: 860px) {
          .sl-filter-row1 {
            flex-direction: column;
          }
          .sl-fg-search {
            min-width: 100%;
          }
          .sl-fsel {
            min-width: 100%;
          }
          .sl-panel-tags {
            display: none;
          }
        }
      `}</style>
    </div>
  );
}
