"use client";

/** What a leave request would come to, shown while it is filled in. Used wherever leave is applied for. */
import { useEffect, useState } from "react";
import { checkLeave, type LeaveCheck } from "@/hooks/useHrApi";
import type { LeaveType } from "@/types/hr";

// A leave type restricted to one gender (LeaveType.applicable_gender, e.g.
// Maternity Leave = female-only, Paternity Leave = male-only) shouldn't be
// offered to staff it can never apply to — the backend already rejects it
// at submit time (LeaveRequestSerializer.validate()), this just keeps it out
// of the dropdown in the first place. An unknown gender is never hidden —
// the backend stays the actual gate either way.
export function leaveTypeAllowsGender(lt: LeaveType, gender?: string | null): boolean {
  if (lt.applicable_gender === "all" || !gender) return true;
  return lt.applicable_gender === gender.toLowerCase();
}

// ─── What the request comes to, checked by the server while the form is filled ─
export function useLeaveCheck(form: { staff?: string; leave_type: string; from_date: string; to_date: string }, halfDayType: string, enabled: boolean) {
  const [result, setResult] = useState<LeaveCheck | null>(null);
  const { staff, leave_type, from_date, to_date } = form;
  useEffect(() => {
    setResult(null);
    if (!enabled || !leave_type || !from_date || !to_date || to_date < from_date || staff === "") return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      checkLeave({ staff: staff ? Number(staff) : undefined, leave_type: Number(leave_type), from_date, to_date, half_day_type: halfDayType })
        .then((r) => { if (!cancelled) setResult(r); })
        .catch(() => { /* the same rules are checked again on submit */ });
    }, 300);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [staff, leave_type, from_date, to_date, halfDayType, enabled]);
  return result;
}

export function LeaveCheckBox({ result }: { result: LeaveCheck | null }) {
  if (!result) return null;
  const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
  return (
    <div className="grid gap-2">
      {result.problem && (
        <div role="alert" className="text-[12.5px] leading-relaxed rounded-[10px] border border-[#fecaca] bg-[#fef2f2] text-[#991b1b] px-3 py-2.5">{result.problem}</div>
      )}
      {result.days !== null && (
        <div className="flex items-center justify-between gap-3 rounded-[10px] bg-[#fafafa] border border-[var(--line)] px-3 py-2.5">
          <span className="text-[12.5px] text-[var(--muted)]">
            Days taken from the balance
            {result.available_days !== null && <> ({days(result.available_days)} left now)</>}
            {result.unpaid_days > 0 && !result.problem && <strong className="block text-[#92400e]">{days(result.unpaid_days)} of these are beyond the balance and unpaid.</strong>}
          </span>
          <span className="text-[15px] font-[850]">{result.days}</span>
        </div>
      )}
      {!result.problem && result.approvers && result.approvers.length > 0 && (
        <div className="text-[12.5px] text-[var(--muted)]">
          Goes to{" "}
          {result.approvers.map((a, i) => (
            <span key={a.level}>
              {i > 0 && ", then "}
              <strong className="text-[var(--ink)]">{a.name}</strong>{a.role ? ` (${a.role})` : ""}
            </span>
          ))}{" "}
          for approval.
        </div>
      )}
    </div>
  );
}
