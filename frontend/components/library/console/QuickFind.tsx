"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { listEligibleMembers, lookupBooks, lookupOpenLoans } from "@/hooks/useLibraryApi";
import { tabHref } from "@/lib/tab-link";
import type { BookLookupRow, EligibleMember, Loan } from "@/types/library";
import { Pill } from "../catalogue/ui";
import { DeskSearch, SuggestionList, SuggestionRow } from "../issue-desk/DeskSearch";
import { formatDate } from "../issue-desk/deskHelpers";
import { resolveNow, useSuggest } from "../issue-desk/useSuggest";

type Hit = { kind: "loan"; loan: Loan } | { kind: "book"; book: BookLookupRow } | { kind: "member"; member: EligibleMember };

const DESK = "/library/issue-desk";

export function hitHref(hit: Hit): string {
  if (hit.kind === "loan") return tabHref(DESK, "return", { loan: String(hit.loan.id) });
  if (hit.kind === "member") return `/library/members?open=${hit.member.id}`;
  return tabHref(DESK, "issue", { q: hit.book.matched_copy?.code ?? hit.book.accession_code });
}

/** The hit a scanned code means: the loan if that copy is out, otherwise the copy on the shelf or the member's card. */
export function exactHit(hits: Hit[], text: string): Hit | null {
  const code = text.trim().toLowerCase();
  const same = (value: string | undefined | null) => (value ?? "").toLowerCase() === code;
  return (
    hits.find((h) => h.kind === "loan" && same(h.loan.copy_code)) ??
    hits.find((h) => (h.kind === "book" && (same(h.book.matched_copy?.code) || same(h.book.accession_code))) || (h.kind === "member" && same(h.member.card_no))) ??
    (hits.length === 1 ? hits[0] : null)
  );
}

/** One box for the whole library: a book, a person or a scanned code, and one click to the right place. */
export function QuickFind({ can }: { can: (code: string | string[]) => boolean }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const canDesk = can("library.book_issues.view");
  const canReturn = canDesk && can(["library.book_issues.return", "library.book_issues.renew"]);
  const canOpenMember = can("library.library_members.view");

  const search = useCallback(
    async (text: string, signal: AbortSignal): Promise<Hit[]> => {
      const options = { silent401: true, signal };
      const [loans, books, members] = await Promise.all([
        canReturn ? lookupOpenLoans(text, options) : [],
        lookupBooks(text, 5, options),
        canOpenMember ? listEligibleMembers({ search: text, page_size: 5 }, options).then((page) => page.results) : [],
      ]);
      return [
        ...books.map((book): Hit => ({ kind: "book", book })),
        ...members.slice(0, 5).map((member): Hit => ({ kind: "member", member })),
        ...loans.slice(0, 5).map((loan): Hit => ({ kind: "loan", loan })),
      ];
    },
    [canReturn, canOpenMember],
  );
  const suggest = useSuggest(query, search);
  if (!canDesk) return null;

  const onSubmit = async (value: string) => {
    try {
      const hits = await resolveNow(search, value);
      const hit = exactHit(hits, value);
      if (hit) router.push(hitHref(hit));
      else if (hits.length === 0) setMessage("Nothing in the library matches that.");
    } catch {
      setMessage("Search is unavailable. Try again in a moment.");
    }
  };

  return (
    <section className="erp-panel erp-panel--pad" style={{ marginBottom: 16 }} aria-label="Find anything">
      <DeskSearch
        value={query}
        onChange={(value) => { setQuery(value); setMessage(""); }}
        onSubmit={onSubmit}
        inputRef={inputRef}
        label="Find a book or a person"
        placeholder="Scan a book, or type a title, a name or a card number"
        loading={suggest.loading}
      >
        {message || suggest.error ? <p role="alert" style={{ fontSize: 12.5, color: "var(--danger)", margin: 0 }}>{message || suggest.error}</p> : null}
        {suggest.items.length ? (
          <SuggestionList>
            {suggest.items.map((hit) => {
              const open = () => router.push(hitHref(hit));
              if (hit.kind === "book") {
                const { book } = hit;
                return (
                  <SuggestionRow key={`b${book.id}`} onPick={open}>
                    <span><strong>{book.title}</strong><span style={{ color: "var(--ink-3)" }}>{book.author ? ` · ${book.author}` : ""}{book.rack ? ` · rack ${book.rack}` : ""}</span></span>
                    <span style={{ display: "flex", gap: 6 }}>
                      <Pill tone={book.copies_available ? "ok" : "danger"}>{book.copies_available} of {book.copies_total} on shelf</Pill>
                      <Pill tone="brand">Issue</Pill>
                    </span>
                  </SuggestionRow>
                );
              }
              if (hit.kind === "member") {
                const { member } = hit;
                return (
                  <SuggestionRow key={`m${member.id}`} onPick={open}>
                    <span><strong>{member.display_name}</strong><span style={{ color: "var(--ink-3)" }}> · {member.card_no}{member.school_class ? ` · ${member.school_class} ${member.section}` : ""}</span></span>
                    <span style={{ display: "flex", gap: 6 }}>
                      <Pill tone={member.standing === "suspended" ? "danger" : "neutral"}>{member.standing === "suspended" ? "Owes money" : `${member.active_loans} of ${member.borrowing_limit} books out`}</Pill>
                      <Pill tone="brand">Open member</Pill>
                    </span>
                  </SuggestionRow>
                );
              }
              const { loan } = hit;
              return (
                <SuggestionRow key={`l${loan.id}`} onPick={open}>
                  <span><strong>{loan.book_title}</strong><span style={{ color: "var(--ink-3)" }}> with {loan.member_name} · {loan.copy_code}</span></span>
                  <span style={{ display: "flex", gap: 6 }}>
                    <Pill tone={loan.state === "overdue" ? "danger" : "warn"}>{loan.state === "overdue" ? `${loan.days_overdue}d late` : `Due ${formatDate(loan.due_date)}`}</Pill>
                    <Pill tone="brand">Return or renew</Pill>
                  </span>
                </SuggestionRow>
              );
            })}
          </SuggestionList>
        ) : query.trim().length >= 2 && !suggest.loading && !suggest.error && !message ? (
          <p style={{ fontSize: 13, color: "var(--ink-3)", margin: 0 }}>Nothing in the library matches that.</p>
        ) : null}
      </DeskSearch>
    </section>
  );
}
