"use client";
/**
 * Staff attendance for a day, grouped by position (teachers, drivers, attendants...) or department.
 * Every change is saved at once; an absence or a late arrival always asks for its reason first.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { DayOffBanner } from "@/components/attendance/DayOff";
import ReasonDialog from "@/components/attendance/ReasonDialog";
import { useHrToast } from "@/components/hr/HrUi";
import ConfirmDialogHost, { confirmDialog } from "@/app/(dashboard)/attendance/student/components/ConfirmDialog";
import { STAFF_DAYS_OFF, dayOffFor, useDaysOff } from "@/hooks/useDaysOff";
import { useAllDepartments } from "@/hooks/useHrApi";
import { API_BASE_URL } from "@/lib/api";
import { joinDayNote, splitDayNote } from "@/lib/attendance-notes";
import { getAccessToken } from "@/lib/auth";
import { toLocalISODate } from "@/lib/local-date";
import type { Staff } from "@/types/hr";
import HrAttendanceKPIs from "./components/HrAttendanceKPIs";
import HrGlobalControls from "./components/HrGlobalControls";
import StaffAttendanceImportDialog from "./components/StaffAttendanceImportDialog";
import StaffGroupCard, { type StaffActions } from "./components/StaffGroupCard";
import { useHrAttendanceData, type GroupBy, type StaffMark } from "./hooks/useHrAttendanceData";
import StaffMonthlyReport from "./StaffMonthlyReport";

const nowTime = () => new Date().toTimeString().slice(0, 5);
const nameOf = (member: Staff) => member.full_name || member.first_name || member.staff_no;
const whoAre = (people: Staff[]) => (people.length === 1 ? nameOf(people[0]) : `${people.length} staff`);

interface Question { people: Staff[]; kind: "absent" | "late"; reason?: string | null; answer: (reason: string) => void }

export default function HrStaffAttendancePage() {
  const [date, setDate] = useState(() => toLocalISODate());
  const [groupBy, setGroupBy] = useState<GroupBy>("position");
  const { data: deptData } = useAllDepartments();
  const { toast } = useHrToast();
  const { summary, groups, staffByGroup, marks, saving, loadGroup, save, reload, settled } =
    useHrAttendanceData(date, groupBy, (text) => toast(text, "error"));
  const daysOff = useDaysOff(STAFF_DAYS_OFF, date);
  const dayOff = daysOff.days[date] ?? null;
  const isToday = date === toLocalISODate();

  const [question, setQuestion] = useState<Question | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [groupFilter, setGroupFilter] = useState("all");
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());

  const departments = useMemo(() => deptData?.results ?? [], [deptData]);
  const shownGroups = groups.filter((group) => groupFilter === "all" || group.key === groupFilter);

  // The first group starts open, once for each way of grouping.
  const opened = useRef<GroupBy | null>(null);
  useEffect(() => {
    if (groups.length === 0 || opened.current === groupBy) return;
    opened.current = groupBy;
    setOpenGroups(new Set([groups[0].key]));
  }, [groups, groupBy]);

  const toggle = (key: string) => setOpenGroups((before) => {
    const next = new Set(before);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  // ── Who a day's mark is about ──────────────────────────────────────────────
  const leaveOf = (member: Staff) => summary?.on_leave[member.id];

  /** After the shift start and grace of this person's Attendance Rules. */
  const isLate = (member: Staff, time?: string | null) => {
    const limit = summary?.late_after.roles[String(member.role)] ?? summary?.late_after.usual;
    return !!limit && !!time && time.slice(0, 5) > limit;
  };

  const reasonFor = (member: Staff) => {
    const mark = marks[member.id];
    if (mark?.attendance_type === "A") return "absent" as const;
    return (mark?.attendance_type === "P" || mark?.attendance_type === "F") && isLate(member, mark.arrival_time) ? "late" as const : null;
  };

  const visible = (member: Staff) => {
    const text = search.trim().toLowerCase();
    if (text && !nameOf(member).toLowerCase().includes(text) && !(member.staff_no || "").toLowerCase().includes(text)) return false;
    const status = marks[member.id]?.attendance_type ?? (leaveOf(member) ? "L" : "unmarked");
    return statusFilter === "all" || status === statusFilter;
  };

  /** The day's note with this reason; notes added by hand stay. */
  const withReason = (member: Staff, reason: string | null) => {
    const mark = marks[member.id];
    return joinDayNote(reason, splitDayNote(mark?.note, reasonFor(member) !== null || mark?.attendance_type === "L").notes);
  };

  // ── Marks ──────────────────────────────────────────────────────────────────
  const setAbsent = (people: Staff[], reason: string | null) => save(people.map((member) => [member.id, {
    attendance_type: "A", arrival_time: null, sign_in_time: null, sign_out_time: null, lunch: false, note: withReason(member, reason),
  }]));

  const arrive = (people: Staff[], time: string, reason: string | null) => save(people.map((member) => {
    const mark = marks[member.id];
    const patch: Partial<StaffMark> = {
      attendance_type: "P", sign_in_time: mark?.sign_in_time ?? time, arrival_time: mark?.arrival_time ?? time, note: withReason(member, reason),
    };
    return [member.id, patch];
  }));

  const actions: StaffActions = {
    absent: (people) => {
      // Approved leave already says why; the server saves those as leave.
      const away = people.filter(leaveOf);
      const rest = people.filter((member) => !leaveOf(member));
      if (away.length) {
        void setAbsent(away, null);
        toast(`${whoAre(away)} ${away.length === 1 ? "is" : "are"} on approved leave, so ${away.length === 1 ? "the day is" : "their days are"} saved as leave.`, "info");
      }
      if (rest.length) setQuestion({ people: rest, kind: "absent", answer: (reason) => void setAbsent(rest, reason) });
    },
    signIn: (people) => {
      const time = nowTime();
      const coming = people.filter((member) => !marks[member.id]?.sign_in_time);
      const late = coming.filter((member) => isLate(member, marks[member.id]?.arrival_time ?? time));
      const onTime = coming.filter((member) => !late.includes(member));
      if (onTime.length) void arrive(onTime, time, null);
      if (late.length) setQuestion({ people: late, kind: "late", answer: (reason) => void arrive(late, time, reason) });
      if (!coming.length) toast("They are signed in already.", "info");
    },
    signOut: (people) => {
      const time = nowTime();
      const inside = people.filter((member) => marks[member.id]?.sign_in_time && !marks[member.id]?.sign_out_time);
      if (inside.length) void save(inside.map((member) => [member.id, { sign_out_time: time }]));
      else toast("Nobody chosen is signed in.", "info");
    },
    allHere: (people) => {
      // Whoever is on leave or has the day off is marked one by one if they do come.
      const time = nowTime();
      const unmarked = people.filter((member) =>
        !marks[member.id]?.attendance_type && !leaveOf(member) && dayOffFor(daysOff, date, member.role)?.kind !== "weekly_off");
      if (!unmarked.length) {
        toast("Everyone who should be here is marked already.", "info");
        return;
      }
      // After the start of the shift nobody knows when they came, so no arrival time is made up.
      void save(unmarked.map((member) => [member.id, isToday && !isLate(member, time)
        ? { attendance_type: "P", sign_in_time: time, arrival_time: time }
        : { attendance_type: "P" }]));
    },
    clear: async (people, groupName) => {
      const marked = people.filter((member) => marks[member.id]);
      if (!marked.length) {
        toast("Nobody here is marked yet.", "info");
        return;
      }
      const { ok } = await confirmDialog({
        title: groupName ? `Take back the marks of ${groupName}?` : "Remove absent mark?",
        message: `${whoAre(marked)} will be moved back to the unmarked list, without times, reasons and notes for this day.`,
        tone: "warn",
        confirmLabel: "Yes, remove",
        cancelLabel: groupName ? "Keep them" : "Keep absent",
      });
      if (ok) void save(marked.map((member) => [member.id, null]));
    },
    editReason: (member) => {
      const kind = reasonFor(member);
      if (!kind) return;
      setQuestion({
        people: [member], kind, reason: splitDayNote(marks[member.id]?.note, true).reason,
        answer: (reason) => void save([[member.id, { note: withReason(member, reason) }]]),
      });
    },
    change: (member, patch) => void save([[member.id, patch]]),
    saved: () => void settled().then((taken) => taken !== false && toast("Attendance is saved.", "success")),
  };

  const handleMarkAllVisible = (status: "P" | "A" | "L") => {
    // Someone whose weekly off it is stays unmarked; mark them one by one if they do come.
    const people = shownGroups.filter((group) => openGroups.has(group.key))
      .flatMap((group) => staffByGroup[group.key] ?? []).filter(visible)
      .filter((member) => marks[member.id]?.attendance_type !== status && dayOffFor(daysOff, date, member.role)?.kind !== "weekly_off");
    if (!people.length) {
      toast(dayOff?.kind === "weekly_off" ? "It is a weekly off, so nobody was marked. Mark those who came one by one." : "Nobody to change. Make sure a group is open.", "info");
    } else if (status === "A") {
      actions.absent(people);
    } else if (status === "P") {
      actions.allHere(people);
    } else {
      void save(people.map((member) => [member.id, {
        attendance_type: "L", arrival_time: null, sign_in_time: null, sign_out_time: null, lunch: false, note: withReason(member, leaveOf(member) ?? null),
      }]));
    }
  };

  const handleDownloadSample = async () => {
    try {
      const token = getAccessToken();
      const resp = await fetch(`${API_BASE_URL}/api/v1/hr/staff-attendance/download-sample/`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) throw new Error(`Error ${resp.status}`);
      const blob = await resp.blob();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = "staff_attendance_sheet.xlsx";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(link.href);
    } catch (e: any) {
      toast(e.message || "Failed to download sample", "error");
    }
  };

  const handleExport = async () => {
    try {
      const token = getAccessToken();
      const query = new URLSearchParams({ date, fmt: "xlsx" });
      // "position:teachers", "department:5"
      const colon = groupFilter.indexOf(":");
      if (colon > 0) query.set(groupFilter.slice(0, colon), groupFilter.slice(colon + 1));
      if (statusFilter !== "all" && statusFilter !== "unmarked") query.set("attendance_type", statusFilter);

      const resp = await fetch(`${API_BASE_URL}/api/v1/hr/staff-attendance/export/?${query.toString()}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) {
        // Surface the server's error detail (e.g. permission denied) instead of a bare code.
        let detail = `Error ${resp.status}`;
        try { const j = await resp.json(); if (j?.detail) detail = j.detail; } catch { /* not JSON */ }
        throw new Error(detail);
      }

      // Name the file from what the server ACTUALLY returned so the extension
      // always matches the real bytes. Otherwise a CSV saved as ".xlsx" makes
      // Excel report "file format or extension is not valid".
      const contentType = resp.headers.get("Content-Type") || "";
      const disposition = resp.headers.get("Content-Disposition") || "";
      const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
      let filename = match ? decodeURIComponent(match[1]) : "";
      if (!filename) {
        const ext = contentType.includes("spreadsheetml")
          ? "xlsx"
          : contentType.includes("csv")
          ? "csv"
          : "xlsx";
        filename = `staff_attendance_${date}.${ext}`;
      }

      const blob = await resp.blob();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(link.href);
    } catch (e: any) {
      toast(e.message || "Failed to export", "error");
    }
  };

  return (
    <div className="overflow-x-clip">
      {/* Header */}
      <div className="erp-head">
        <div>
          <h1 className="erp-title">Staff <em>Attendance</em></h1>
          <p className="erp-sub">Track and manage daily staff attendance by position or department</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={handleDownloadSample} className="erp-btn">
            <svg className="w-4 h-4 text-[#6B6B7B]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
            Download Sample
          </button>
          <button onClick={() => setImportOpen(true)} className="erp-btn">
            <svg className="w-4 h-4 text-[#6B6B7B]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
            Import
          </button>
          <button onClick={handleExport} className="erp-btn">
            <svg className="w-4 h-4 text-[#6B6B7B]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
            Export
          </button>
        </div>
      </div>

      <DayOffBanner date={date} off={dayOff} who="staff" />

      <HrAttendanceKPIs summary={summary} date={date} dayOff={dayOff} />

      <HrGlobalControls
        selectedDate={date}
        onDateChange={setDate}
        searchQuery={search}
        onSearchChange={setSearch}
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        groupBy={groupBy}
        onGroupByChange={(value) => { setGroupBy(value); setGroupFilter("all"); }}
        groupFilter={groupFilter}
        onGroupFilterChange={(key) => { setGroupFilter(key); if (key !== "all") setOpenGroups((before) => new Set(before).add(key)); }}
        groups={groups}
        onMarkAllVisible={handleMarkAllVisible}
        daysOff={daysOff.days}
      />

      <div className="space-y-3">
        {shownGroups.map((group) => (
          <StaffGroupCard
            key={group.key}
            group={group}
            staff={staffByGroup[group.key]}
            marks={marks}
            open={openGroups.has(group.key)}
            onToggle={() => toggle(group.key)}
            load={loadGroup}
            actions={actions}
            saving={saving}
            visible={visible}
            reasonFor={reasonFor}
            leaveOf={leaveOf}
            isToday={isToday}
            dayOffOf={(member) => dayOffFor(daysOff, date, member.role)}
          />
        ))}
        {summary && shownGroups.length === 0 && (
          <div className="py-20 text-center text-[#6B6B7B]">
            <div className="w-16 h-16 bg-[#E6E6EC] rounded-full flex items-center justify-center mx-auto mb-3 text-2xl">👥</div>
            <p className="text-[15px] font-semibold text-[#0B0B14]">No staff yet</p>
            <p className="text-[13px] mt-1">Staff added in Human Resource appear here by position.</p>
          </div>
        )}
      </div>

      {/* Monthly report */}
      <StaffMonthlyReport departments={departments} positions={summary?.positions ?? []} />
      <StaffAttendanceImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={reload}
        onNotify={(msg, tone) => toast(msg, tone)}
      />
      {question && (
        <ReasonDialog
          people="staff"
          who={whoAre(question.people)}
          kind={question.kind}
          initialReason={question.reason}
          onConfirm={(reason) => { question.answer(reason); setQuestion(null); }}
          onCancel={() => setQuestion(null)}
        />
      )}
      <ConfirmDialogHost />
    </div>
  );
}
