"use client";

import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { ErpPage } from "@/components/common/ErpPage";
import { undoReturn } from "@/hooks/useLibraryApi";
import { usePermissions } from "@/hooks/usePermissions";
import type { Loan, ReturnResult } from "@/types/library";
import { SkeletonRows, StateBox, useToast } from "../catalogue/ui";
import { refusalMessage } from "./deskHelpers";
import { DeskLog } from "./DeskLog";
import { IssueTab } from "./IssueTab";
import { ReturnTab } from "./ReturnTab";
import { UndoToast } from "./UndoToast";

type Mode = "issue" | "return";

const NEEDS: Record<Mode, string[]> = {
  issue: ["library.book_issues.issue"],
  return: ["library.book_issues.return", "library.book_issues.renew"],
};
const SUB: Record<Mode, string> = {
  issue: "Scan the book, then the borrower's card. Press Enter to issue.",
  return: "Scan the book. Press Enter to take it back, or renew it from the same card.",
};

export function IssueDeskPage({ mode }: { mode: Mode }) {
  const { me, can } = usePermissions();
  // Links from other pages open the desk with a book (?q=code) or a loan (?loan=id) ready.
  const params = useSearchParams();
  const [logKey, setLogKey] = useState(0);
  const [undo, setUndo] = useState<{ loanId: number; title: string; expiresAt: string } | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const { show, node: toastNode } = useToast();

  if (!me) {
    return (
      <Shell sub={SUB[mode]}>
        <SkeletonRows rows={6} columns={3} />
      </Shell>
    );
  }
  if (!can("library.book_issues.view")) {
    return (
      <Shell sub={SUB[mode]}>
        <StateBox title="You do not have access to the issue desk">Ask an administrator to give your role the library book issues view permission.</StateBox>
      </Shell>
    );
  }

  const acted = () => setLogKey((n) => n + 1);

  const onReturned = (loan: Loan, result: ReturnResult) => {
    // Only a plain return can be undone; the server sends no deadline when a lost or damaged report was filed.
    setUndo(result.undo_expires_at ? { loanId: loan.id, title: loan.book_title, expiresAt: result.undo_expires_at } : null);
  };

  const runUndo = async () => {
    if (!undo) return;
    setUndoBusy(true);
    try {
      await undoReturn(undo.loanId);
      show(`Return of ${undo.title} undone`);
      setUndo(null);
      acted();
    } catch (err) {
      show(refusalMessage(err, "Could not undo this return."), "danger");
      setUndo(null);
    } finally {
      setUndoBusy(false);
    }
  };

  return (
    <Shell sub={SUB[mode]}>
      {!can(NEEDS[mode]) ? (
        <StateBox title="Nothing to do here">Your role can see the desk log but cannot issue, return or renew books.</StateBox>
      ) : (
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "flex-start" }}>
          <div style={{ flex: "1 1 520px", minWidth: 0 }}>
            {/* key: a new tab or link starts with a fresh search box that takes focus */}
            {mode === "issue" ? (
              <IssueTab key={`issue-${params.get("q") ?? ""}`} can={can} searchRef={searchRef} notify={show} onActed={acted} start={params.get("q") ?? ""} />
            ) : (
              <ReturnTab key={`return-${params.get("loan") ?? ""}`} can={can} searchRef={searchRef} notify={show} onActed={acted} onReturned={onReturned} startLoan={Number(params.get("loan")) || null} />
            )}
          </div>
          <div style={{ flex: "0 1 300px", maxWidth: "100%" }}>
            <DeskLog refreshKey={logKey} />
          </div>
        </div>
      )}
      {undo ? <UndoToast key={undo.loanId} title={undo.title} expiresAt={undo.expiresAt} busy={undoBusy} onUndo={runUndo} onExpire={() => setUndo(null)} /> : null}
      {toastNode}
    </Shell>
  );
}

function Shell({ children, sub }: { children: React.ReactNode; sub: string }) {
  return (
    <ErpPage title="Issue &" accent="return" sub={sub}>
      {children}
    </ErpPage>
  );
}
