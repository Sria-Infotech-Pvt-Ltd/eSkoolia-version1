"use client";

/** On the parent's home page: which library books to send back, and when. Nothing is shown when there are none. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { BookOpen, ChevronRight } from "lucide-react";
import { fetchChildLibraryCurrent, type LibraryCurrentLoan } from "@/lib/api/parent";
import { returnText } from "./parentLibraryHelpers";

export function BooksToReturn({ childId, childName }: { childId: number; childName: string }) {
  const [loans, setLoans] = useState<LibraryCurrentLoan[]>([]);

  useEffect(() => {
    let current = true;
    setLoans([]);
    fetchChildLibraryCurrent(childId, true)
      .then((library) => { if (current) setLoans(library.loans ?? []); })
      .catch(() => undefined); // the Library page explains what went wrong
    return () => { current = false; };
  }, [childId]);

  if (loans.length === 0) return null;
  return (
    <section aria-label="Library books to return" style={{ background: "var(--bg-1)", border: "1px solid var(--bd)", borderRadius: 14, overflow: "hidden" }}>
      <div style={{ padding: "11px 14px", borderBottom: "1px solid var(--bd)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, fontWeight: 600, color: "var(--ink-1)" }}>
          <span style={{ width: 24, height: 24, borderRadius: 6, background: "var(--pu-soft)", display: "grid", placeItems: "center" }}><BookOpen size={12} color="var(--pu)" /></span>
          {childName}&apos;s library books
        </span>
        <Link href="/parent/library" style={{ fontSize: 11, color: "var(--pu)", display: "flex", alignItems: "center", gap: 2, fontWeight: 500, textDecoration: "none" }}>Library <ChevronRight size={11} /></Link>
      </div>
      <div style={{ padding: "6px 14px 10px" }}>
        {loans.map((loan, n) => (
          <div key={loan.id} style={{ padding: "8px 0", borderTop: n ? "1px solid var(--bd)" : "none", fontSize: 12 }}>
            <div style={{ fontWeight: 600, color: "var(--ink-1)" }}>{loan.book_title}</div>
            <div style={{ color: loan.state === "overdue" ? "var(--danger)" : "var(--ink-3)" }}>
              {loan.state === "overdue" ? "Late. " : ""}{returnText(loan)}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
