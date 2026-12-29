"use client";

/** On the home page until the school is set up: how far it is and what comes next. */
import Link from "next/link";
import { useEffect, useState } from "react";
import { usePermissions } from "@/hooks/usePermissions";
import { loadSetupGuide, type SetupGuide } from "@/lib/setup-guide";

export function SetupNote() {
  const { can } = usePermissions();
  const allowed = can("settings.school_info.view");
  const [guide, setGuide] = useState<SetupGuide | null>(null);
  useEffect(() => {
    if (allowed) loadSetupGuide(true).then(setGuide).catch(() => setGuide(null)); // the home page works without it
  }, [allowed]);
  const next = guide?.parts.flatMap((part) => part.steps).find((step) => step.key === guide.next);
  if (!guide || !next) return null;
  return (
    <Link href="/settings/setup" className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl px-4 py-3 mb-4 bg-[var(--pu-soft)] text-[var(--ink-1)]">
      <span className="flex-1 min-w-[200px] text-sm">
        <strong>School setup: {guide.done} of {guide.total} steps ready.</strong> Next: {next.title}{next.left ? ` (${next.left})` : ""}
      </span>
      <span className="text-sm font-semibold text-[var(--pu)]">Continue</span>
    </Link>
  );
}
