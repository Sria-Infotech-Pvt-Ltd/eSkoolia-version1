"use client";

import { useEffect, useState } from "react";
import { getLibrarySettings, renewLoan } from "@/hooks/useLibraryApi";
import type { DueNote, Loan } from "@/types/library";
import { Btn } from "../catalogue/ui";
import { knownRenewBlock, refusalMessage } from "./deskHelpers";

export interface Renewed {
  title: string;
  due: DueNote;
  count: number;
  max: number | null;
}

/** "Keep it longer" on a loan: how many renewals are used, why it cannot be renewed, or the button. */
export function RenewAction({ loan, disabled, onRenewed, onRefused }: {
  loan: Loan;
  disabled?: boolean;
  onRenewed: (done: Renewed) => void;
  onRefused: (text: string) => void;
}) {
  const [max, setMax] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Only for "x of y". Without settings access the line just shows the count.
    let cancelled = false;
    getLibrarySettings({ silent401: true })
      .then((s) => !cancelled && setMax(s.max_renewals))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const block = knownRenewBlock(loan) ?? (max !== null && loan.renew_count >= max ? `Renewal limit reached (${max} renewals).` : null);

  const renew = async () => {
    setBusy(true);
    try {
      const result = await renewLoan(loan.id);
      onRenewed({ title: loan.book_title, due: result.due, count: result.loan.renew_count, max });
    } catch (err) {
      // The exact refusal (cap, waiting hold, overdue, already closed) is the answer: show it as it is.
      onRefused(refusalMessage(err, "Could not renew this loan."));
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--erp-row)", fontSize: 13, color: "var(--ink-2)" }}>
      <span>
        Keeping it longer? Renewals used: <strong>{loan.renew_count}{max !== null ? ` of ${max}` : ""}</strong>
      </span>
      {block ? <span style={{ color: "var(--danger)" }}>{block}</span> : <Btn onClick={renew} disabled={busy || disabled}>{busy ? "Renewing..." : "Renew"}</Btn>}
    </div>
  );
}
