"use client";

import type { DayOff } from "@/hooks/useDaysOff";
import type { StaffDailySummary } from "@/hooks/useHrApi";
import { toLocalISODate } from "@/lib/local-date";
import { LiveNumber } from "@/components/common/LiveNumber";
import React from "react";

interface KPICardProps {
  label: string;
  value: string | number;
  sub?: React.ReactNode;
  badgeText: string;
  badgeBg: string;
  badgeColor: string;
  trend?: string;
  trendColor?: string;
}

function KPICard({
  label,
  value,
  sub,
  badgeText,
  badgeBg,
  badgeColor,
  trend,
  trendColor = "#16A34A",
}: KPICardProps) {
  return (
    <article className="erp-live min-w-0 rounded-2xl border border-[#E5E7EB] bg-white px-4 py-3">
      <div className="flex items-center justify-between">
        <span className="truncate text-[11px] font-semibold uppercase tracking-[0.08em] text-[#64748B]">{label}</span>
        <span
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[10px] font-bold"
          style={{ background: badgeBg, color: badgeColor }}
        >
          {badgeText}
        </span>
      </div>
      <div className="mt-2 flex items-end justify-between">
        <span className="text-[40px] font-bold leading-none text-[#111827]"><LiveNumber value={value} /></span>
        {trend ? <span className="text-xs font-semibold" style={{ color: trendColor }}>{trend}</span> : null}
      </div>
      {sub ? <span className="mt-2 block text-xs text-[#64748B]">{sub}</span> : null}
    </article>
  );
}

interface HrAttendanceKPIsProps {
  /** The server's numbers for the day; read again after every saved change. */
  summary: StaffDailySummary | null;
  /** The date shown, YYYY-MM-DD. */
  date?: string;
  /** The holiday or weekly off, when the day is one. */
  dayOff?: DayOff | null;
}

export default function HrAttendanceKPIs({ summary, date, dayOff }: HrAttendanceKPIsProps) {
  if (!summary) {
    return (
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="animate-pulse rounded-2xl border border-[#E6E6EC] bg-white px-4 py-3">
            <div className="flex items-center justify-between">
              <div className="h-3 w-1/3 rounded bg-gray-200" />
              <div className="h-7 w-7 rounded-lg bg-gray-200" />
            </div>
            <div className="mt-3 h-10 w-1/4 rounded bg-gray-200" />
            <div className="mt-3 h-3 w-2/3 rounded bg-gray-200" />
          </div>
        ))}
      </div>
    );
  }

  const {
    total_staff: totalStaff, present: presentCount, absent: absentCount, absent_with_reason: absentWithReason,
    late_arrivals: lateCount, leave: leaveCount, half_day: halfDayCount,
  } = summary;
  const on = !date || date === toLocalISODate()
    ? "Today"
    : `on ${new Date(`${date}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
  const presentPct = summary.present_pct;
  const away = [leaveCount ? `${leaveCount} on leave` : "", halfDayCount ? `${halfDayCount} half day` : ""].filter(Boolean).join(", ");

  const absentReasonSub = absentCount === 0
    ? "No absences marked."
    : absentWithReason > 0
      ? `${absentWithReason} of ${absentCount} absent entr${absentCount === 1 ? "y has" : "ies have"} a recorded reason.`
      : "Reasons are pending for absent entries.";

  return (
    <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <KPICard
        label={`Present ${on}`}
        value={`${presentCount}/${totalStaff}`}
        sub={dayOff && presentPct === 0 ? dayOff.name : `${presentPct}% attendance ${on.toLowerCase()}${away ? ` · ${away}` : ""}`}
        badgeText="PR"
        badgeBg="#ECFDF5"
        badgeColor="#16A34A"
        trendColor="#16A34A"
      />

      <KPICard
        label={`Absent ${on}`}
        value={absentCount}
        sub={absentReasonSub}
        badgeText="AB"
        badgeBg="#FFF1F2"
        badgeColor="#E11D48"
        trendColor="#9CA0AE"
      />

      <KPICard
        label="Late Arrivals"
        value={lateCount}
        sub={lateCount === 0 ? "Nobody after shift start and grace" : `${lateCount} staff arrived late`}
        badgeText="LT"
        badgeBg="#FFFBEB"
        badgeColor="#D97706"
      />

      <KPICard
        label="RTE Compliance Risk"
        value={summary.low_attendance}
        sub="Shows staff below 75% cumulative attendance. Calculated as present days / working days."
        badgeText="RT"
        badgeBg="#F5F3FF"
        badgeColor="#7C3AED"
      />
    </div>
  );
}
