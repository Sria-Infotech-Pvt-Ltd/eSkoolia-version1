"use client";
/**
 * HR Staff Attendance — full parity with Student Attendance, grouped by HR-setup
 * DEPARTMENTS. Week date strip + KPI cards + MARK ALL VISIBLE header; expand a
 * department to reveal its staff with a rich table (absent toggle, arrival,
 * sign-in/out, lunch, notes, edit), then Save. Persisted via
 * /api/v1/hr/staff-attendance/bulk-store/.
 */
import { DayOffBanner } from "@/components/attendance/DayOff";
import { STAFF_DAYS_OFF, dayOffFor, useDaysOff } from "@/hooks/useDaysOff";
import { LiveNumber } from "@/components/common/LiveNumber";
import React, { useEffect, useMemo, useState } from "react";
import {
  useStaffList, useAllDepartments, useStaffAttendanceForDate, saveStaffAttendanceBulk,
} from "@/hooks/useHrApi";
import type { Staff } from "@/types/hr";
import { useHrToast } from "@/components/hr/HrUi";
import DeptCard from "./components/DeptCard";
import HrGlobalControls from "./components/HrGlobalControls";
import HrAttendanceKPIs from "./components/HrAttendanceKPIs";
import { useHrAttendanceData } from "./hooks/useHrAttendanceData";
import StaffMonthlyReport from "./StaffMonthlyReport";
import StaffAbsentNoteDialog from "./components/StaffAbsentNoteDialog";
import StaffAttendanceImportDialog from "./components/StaffAttendanceImportDialog";
import { getAccessToken } from "@/lib/auth";
import { API_BASE_URL } from "@/lib/api";
import ConfirmDialogHost from "@/app/(dashboard)/attendance/student/components/ConfirmDialog";

// ─── Status model (matches backend StaffAttendance.STATUS_CHOICES) ──────────────
type AttCode = "P" | "A" | "L" | "F" | "H";
const STATUS_META: Record<AttCode, { label: string; color: string; bg: string }> = {
  P: { label: "Present", color: "#0A8C5A", bg: "#E4F6ED" },
  A: { label: "Absent", color: "#C2264E", bg: "#FCE8EE" },
  L: { label: "Leave", color: "#2563EB", bg: "#EFF6FF" },
  F: { label: "Half Day", color: "#B4721B", bg: "#FDF1DC" },
  H: { label: "Holiday", color: "#6B6B7B", bg: "#F1F1F5" },
};

interface StaffMark {
  attendance_type?: AttCode;
  arrival_time?: string | null;
  sign_in_time?: string | null;
  sign_out_time?: string | null;
  lunch?: boolean;
  note?: string;
}

const AVATAR_COLORS = ["#4729F4", "#0A8C5A", "#B4721B", "#C2264E", "#2563EB", "#9333EA", "#0891B2"];
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function today() { return fmt(new Date()); }
function nowHHMM() { return new Date().toTimeString().slice(0, 5); }
function hhmm(t?: string | null) { return t ? t.slice(0, 5) : null; }
function fmt(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function staffName(s: Staff) {
  return s.full_name?.trim() || `${s.first_name ?? ""} ${s.last_name ?? ""}`.trim() || s.staff_no;
}
function initials(s: Staff) {
  const a = (s.first_name || "").trim()[0] || "";
  const b = (s.last_name || "").trim()[0] || "";
  return (a + b).toUpperCase() || (s.staff_no || "?").slice(0, 2).toUpperCase();
}
function ringColor(pct: number) {
  if (pct === 0) return "#D8D8E4";
  if (pct >= 90) return "#0A8C5A";
  if (pct >= 75) return "#4729F4";
  if (pct >= 50) return "#B4721B";
  return "#C2264E";
}
function getMonday(date: Date) {
  const d = new Date(date);
  const day = d.getDay();
  d.setDate(d.getDate() - ((day === 0 ? 7 : day) - 1));
  return d;
}
function getWeekDates(centerDate: string) {
  const monday = getMonday(new Date(`${centerDate}T00:00:00`));
  return Array.from({ length: 7 }, (_, i) => { const d = new Date(monday); d.setDate(monday.getDate() + i); return d; });
}
function monthOptions(selectedDate: string) {
  const y = new Date(`${selectedDate}T00:00:00`).getFullYear();
  return Array.from({ length: 12 }, (_, m) => ({
    value: `${y}-${String(m + 1).padStart(2, "0")}`,
    label: new Date(y, m, 1).toLocaleDateString("en-GB", { month: "short", year: "numeric" }),
  }));
}
function weekOptionsForMonth(monthValue: string) {
  const [yt, mt] = monthValue.split("-");
  const year = Number(yt); const month = Number(mt) - 1;
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const options: { value: string; label: string }[] = [];
  let cursor = getMonday(firstDay); let idx = 1;
  while (cursor <= lastDay || cursor.getMonth() === month) {
    const weekStart = new Date(cursor);
    const weekEnd = new Date(cursor); weekEnd.setDate(weekEnd.getDate() + 6);
    const inStart = weekStart.getMonth() === month ? weekStart : firstDay;
    const inEnd = weekEnd.getMonth() === month ? weekEnd : lastDay;
    options.push({ value: fmt(weekStart), label: `Week ${idx} (${inStart.getDate()}-${inEnd.getDate()})` });
    cursor.setDate(cursor.getDate() + 7); idx += 1;
    if (idx > 7) break;
  }
  return options;
}

// ─── Percentage ring ────────────────────────────────────────────────────────────
function Ring({ pct, size = 38, strokeWidth = 3.5 }: { pct: number; size?: number; strokeWidth?: number }) {
  const r = size / 2 - strokeWidth;
  const c = 2 * Math.PI * r;
  const offset = c - (pct / 100) * c;
  return (
    <div className="relative flex-shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: "rotate(-90deg)" }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#F0F0F6" strokeWidth={strokeWidth} />
        {pct > 0 && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={ringColor(pct)} strokeWidth={strokeWidth} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={offset} />}
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[9px] font-bold text-[#0B0B14]">{pct === 0 ? "—" : `${pct}%`}</span>
    </div>
  );
}

// ─── KPI card ───────────────────────────────────────────────────────────────────
function KpiCard({ label, value, sub, badge, badgeBg, badgeColor }: {
  label: string; value: string | number; sub?: string; badge: string; badgeBg: string; badgeColor: string;
}) {
  return (
    <article className="erp-live min-w-0 rounded-2xl border border-[#E5E7EB] bg-white px-4 py-3">
      <div className="flex items-center justify-between">
        <span className="truncate text-[11px] font-semibold uppercase tracking-[0.08em] text-[#64748B]">{label}</span>
        <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[10px] font-bold" style={{ background: badgeBg, color: badgeColor }}>{badge}</span>
      </div>
      <div className="mt-2 text-[40px] font-bold leading-none text-[#111827]"><LiveNumber value={value} /></div>
      {sub ? <span className="mt-2 block text-xs text-[#64748B]">{sub}</span> : null}
    </article>
  );
}

// ─── Department accordion card ──────────────────────────────────────────────────

// ─── Page ────────────────────────────────────────────────────────────────────
export default function HrStaffAttendancePage() {
  const [date, setDate] = useState(today());
  const { data: deptData } = useAllDepartments();
  const { staffByDept, marksByDept, originalMarksByDept, loadingDepts, loadDepartment, updateMark, saveBulk, kpiSummary, loadingKpis, refreshSummary } = useHrAttendanceData(date);
  const { toast } = useHrToast();
  const daysOff = useDaysOff(STAFF_DAYS_OFF, date);
  const dayOff = daysOff.days[date] ?? null;

  const [saving, setSaving] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [deptFilter, setDeptFilter] = useState("all");
  const [openDepts, setOpenDepts] = useState<Set<number>>(new Set());

  const departments = useMemo(() => deptData?.results ?? [], [deptData]);

  const filteredDepartments = useMemo(() => {
    return departments
      .filter((d: any) => deptFilter === "all" || d.name === deptFilter)
      .sort((a: any, b: any) => (a.name || "").localeCompare(b.name || ""));
  }, [departments, deptFilter]);

  const deptNames = useMemo(() => {
    const set = new Set<string>();
    for (const d of departments) if (d.name) set.add(d.name);
    return Array.from(set).sort();
  }, [departments]);

  useEffect(() => {
    if (filteredDepartments.length > 0 && openDepts.size === 0) {
      setOpenDepts(new Set([filteredDepartments[0].id]));
    }
  }, [filteredDepartments, openDepts]);

  const handleMarkAllVisible = (statusCode: "P" | "A" | "L") => {
    let count = 0;
    filteredDepartments.forEach((d: any) => {
      if (openDepts.has(d.id)) {
        const staff = staffByDept[d.id] || [];
        staff.forEach((s: any) => {
          const marks = marksByDept[d.id] || {};
          const currentMark = marks[s.id] || {};
          const q = search.trim().toLowerCase();
          const matchesSearch = !q || (s.full_name || "").toLowerCase().includes(q) || (s.staff_no || "").toLowerCase().includes(q);
          const matchesStatus = statusFilter === "all" || (currentMark.attendance_type || "P") === statusFilter;

          if (matchesSearch && matchesStatus) {
            // Someone whose weekly off it is stays unmarked; mark them one by one if they do come.
            const off = dayOffFor(daysOff, date, s.role)?.kind === "weekly_off";
            if (!off && currentMark.attendance_type !== statusCode) {
              updateMark(d.id, s.id, { attendance_type: statusCode });
              count++;
            }
          }
        });
      }
    });
    if (count > 0) {
      toast(`Marked ${count} staff as ${statusCode}`, "success");
    } else {
      toast(dayOff?.kind === "weekly_off" ? "It is a weekly off, so nobody was marked. Mark those who came one by one." : "No visible staff to update. Make sure a department is open.", "info");
    }
  };

  const saveRows = async (deptId: number, staffIds: number[]) => {
    const marks = marksByDept[deptId] || {};
    const rows = staffIds
      .filter((id) => marks[id]?.attendance_type || marks[id]?.sign_in_time)
      .map((id) => {
        const m = marks[id];
        return {
          staff: id, attendance_date: date, attendance_type: m.attendance_type ?? "P",
          note: m.note ?? "", arrival_time: m.arrival_time ?? null,
          sign_in_time: m.sign_in_time ?? null, sign_out_time: m.sign_out_time ?? null, lunch: !!m.lunch,
        };
      });
    if (rows.length === 0) { toast("Mark at least one staff member first", "error"); return; }
    setSaving(true);
    await saveBulk(rows, () => {
      toast(`Attendance saved for ${rows.length} staff`, "success");
      loadDepartment(deptId);
      refreshSummary();
      setSaving(false);
    }, (msg: string) => {
      toast(msg, "error");
      setSaving(false);
    });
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
      if (deptFilter !== "all") query.set("department", deptFilter.toString());
      if (statusFilter !== "all") query.set("attendance_type", statusFilter);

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
          <p className="erp-sub">Track and manage daily staff attendance by department</p>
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

      <HrAttendanceKPIs
        date={date}
        dayOff={dayOff}
        departments={departments}
        staffByDept={staffByDept}
        marksByDept={marksByDept}
        originalMarksByDept={originalMarksByDept}
        loading={loadingKpis || Object.values(loadingDepts).some(v => v)}
        kpiSummary={kpiSummary}
      />

      <HrGlobalControls
        selectedDate={date}
        onDateChange={setDate}
        searchQuery={search}
        onSearchChange={setSearch}
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        deptFilter={deptFilter}
        onDeptFilterChange={setDeptFilter}
        deptNames={deptNames}
        onMarkAllVisible={handleMarkAllVisible}
        daysOff={daysOff.days}
      />

      <div className="space-y-3">
        {filteredDepartments.map((d: any) => (
          <DeptCard
            key={d.id}
            department={d}
            staffByDept={staffByDept}
            marksByDept={marksByDept}
            loading={!!loadingDepts[d.id]}
            open={openDepts.has(d.id)}
            onToggle={() => setOpenDepts(p => { const n = new Set(p); if (n.has(d.id)) n.delete(d.id); else n.add(d.id); return n; })}
            loadDepartment={loadDepartment}
            updateMark={updateMark}
            saveRows={saveRows}
            saving={saving}
            search={search}
            statusFilter={statusFilter}
            isToday={date === today()}
            dayOffOf={(member) => dayOffFor(daysOff, date, member.role)}
          />
        ))}
        {filteredDepartments.length === 0 && (
          <div className="py-20 text-center text-[#6B6B7B]">
            <div className="w-16 h-16 bg-[#E6E6EC] rounded-full flex items-center justify-center mx-auto mb-3 text-2xl">👥</div>
            <p className="text-[15px] font-semibold text-[#0B0B14]">No departments found</p>
            <p className="text-[13px] mt-1">Try adjusting your filters</p>
          </div>
        )}
      </div>

      {/* Monthly report */}
      <StaffMonthlyReport departments={departments} />
      <StaffAttendanceImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => {
          Object.keys(loadingDepts).forEach(d => loadDepartment(Number(d)));
        }}
        onNotify={(msg, tone) => toast(msg, tone)}
      />
      <ConfirmDialogHost />
    </div>
  );
}
