"use client";

/** On the admin's home page while a payment to eSkoolia is near or late, or the free trial is ending. */
import Link from "next/link";
import { useEffect, useState } from "react";
import { usePermissions } from "@/hooks/usePermissions";
import { fetchPlanNotice, noticeText, type PlanNotice } from "@/lib/plan-api";
import { isSchoolAdminAccount } from "@/lib/portal-modules";

export function PlanNote() {
  const { me } = usePermissions();
  const allowed = !!me && isSchoolAdminAccount(me);
  const [notice, setNotice] = useState<PlanNotice | null>(null);
  useEffect(() => {
    if (allowed) fetchPlanNotice().then(setNotice).catch(() => setNotice(null)); // the home page works without it
  }, [allowed]);
  if (!notice) return null;
  const { lead, rest } = noticeText(notice);
  return (
    <Link href="/settings/plan" role={notice.level === "overdue" ? "alert" : "status"}
      className={`flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl px-4 py-3 mb-4 text-[var(--ink-1)] ${notice.level === "overdue" ? "bg-[var(--danger-soft)]" : "bg-[var(--warn-soft)]"}`}>
      <span className="flex-1 min-w-[200px] text-sm"><strong>{lead}</strong> {rest}</span>
      <span className="text-sm font-semibold text-[var(--pu)]">{notice.level === "trial" ? "See your plan" : "See the invoice"}</span>
    </Link>
  );
}
