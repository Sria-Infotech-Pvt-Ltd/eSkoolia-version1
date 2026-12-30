"use client";

/** Walks the admin through setting up the school, in order, and lists the records that need correcting. */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BulkImport } from "@/components/common/BulkImport";
import { saveCsv } from "@/lib/csv";
import { loadSetupGuide, type SetupGuide, type SetupStep } from "@/lib/setup-guide";

const IMPORTS = {
  students: { what: "students", path: "/api/v1/students/students/", sampleName: "students-to-import" },
  staff: { what: "staff members", path: "/api/v1/hr/staff/", sampleName: "staff-to-import" },
};
const card = "rounded-2xl border border-[var(--bd)] bg-[var(--bg-1)]";
const button = "inline-flex items-center h-9 px-3 rounded-xl text-sm font-semibold whitespace-nowrap";
const plain = `${button} border border-[var(--bd)] bg-[var(--bg-1)] text-[var(--ink-1)]`;
const primary = `${button} bg-[var(--pu)] !text-white`;

function Step({ step, number, isNext, onImport }: { step: SetupStep; number: number; isNext: boolean; onImport: (kind: "students" | "staff") => void }) {
  return (
    <li className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 border-t border-[var(--bd)] ${isNext ? "bg-[var(--pu-soft)]" : ""}`} aria-current={isNext ? "step" : undefined}>
      <span aria-hidden className={`w-7 h-7 shrink-0 rounded-full grid place-items-center text-sm font-semibold ${step.done ? "bg-[var(--ok-soft)] text-[var(--ok)]" : "border border-[var(--bd)] text-[var(--ink-2)]"}`}>
        {step.done ? "✓" : number}
      </span>
      <div className="flex-1 min-w-[220px]">
        <p className="text-sm font-semibold text-[var(--ink-1)]">
          {step.title}
          <span className="sr-only">{step.done ? " (ready)" : " (not ready)"}</span>
          {step.optional && <span className="ml-2 text-xs font-normal text-[var(--ink-3)]">Optional</span>}
        </p>
        <p className="text-sm text-[var(--ink-2)]">{step.why}</p>
        {(step.have || step.left) && (
          <p className="text-sm mt-0.5">
            {step.have && <span className="text-[var(--ok)]">{step.have}</span>}
            {step.have && step.left && " · "}
            {step.left && <span className="text-[var(--warn)]">{step.left}</span>}
          </p>
        )}
      </div>
      {step.may ? (
        <div className="flex gap-2">
          {step.import && <button type="button" className={isNext ? primary : plain} onClick={() => onImport(step.import!)}>Import from Excel</button>}
          <Link href={step.href} className={isNext && !step.import ? primary : plain}>{step.done ? "Open" : "Set up"}</Link>
        </div>
      ) : <span className="text-xs text-[var(--ink-3)]">Your role cannot open this page</span>}
    </li>
  );
}

export function SchoolSetup() {
  const [guide, setGuide] = useState<SetupGuide | null>(null);
  const [error, setError] = useState("");
  const [importing, setImporting] = useState<"students" | "staff" | null>(null);

  const load = useCallback(() => {
    setError("");
    loadSetupGuide().then(setGuide).catch((err: Error) => setError(err.message || "The setup could not be loaded."));
  }, []);
  useEffect(load, [load]);

  if (error) return <div role="alert" className={`${card} p-6 text-sm`}>{error} <button type="button" className={plain} onClick={load}>Try again</button></div>;
  if (!guide) return <p role="status" className="p-6 text-sm text-[var(--ink-2)]">Reading your school&apos;s records...</p>;

  const order = guide.parts.flatMap((part) => part.steps.map((step) => step.key));
  const percent = Math.round((guide.done / guide.total) * 100);
  const checks = guide.checks ?? [];

  return (
    <div className="erp-frame erp-frame--solo space-y-4 text-[var(--ink-1)]">
      <header className="erp-head">
        <div className="erp-head__text">
          <h1 className="erp-title">School <em>Setup</em></h1>
          <p className="erp-sub">Work from the top down. Each step is ticked by itself once the records are there, so several people can share the work.</p>
        </div>
        <div className="flex items-center gap-3 basis-full">
          <div className="flex-1 h-2 rounded-full bg-[var(--bd)] overflow-hidden" role="progressbar" aria-label="Setup" aria-valuemin={0} aria-valuemax={guide.total} aria-valuenow={guide.done}>
            <div className="h-full bg-[var(--ok)]" style={{ width: `${percent}%` }} />
          </div>
          <span className="text-sm font-semibold whitespace-nowrap">{guide.next ? `${guide.done} of ${guide.total} steps ready` : "Everything is ready"}</span>
        </div>
      </header>

      {guide.parts.map((part) => (
        <section key={part.title} className={`${card} overflow-hidden`}>
          <h2 className="px-4 py-3 text-base font-semibold">{part.title}</h2>
          <ol>
            {part.steps.map((step) => <Step key={step.key} step={step} number={order.indexOf(step.key) + 1} isNext={step.key === guide.next} onImport={setImporting} />)}
          </ol>
        </section>
      ))}

      <section className={`${card} overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div>
            <h2 className="text-base font-semibold">Records to correct</h2>
            <p className="text-sm text-[var(--ink-2)]">Open a line to see the names. A name opens the page where it is corrected.</p>
          </div>
          <div className="flex gap-2">
            {checks.length > 0 && (
              <button type="button" className={plain} onClick={() => saveCsv("records-to-correct.csv", [["What", "Name"], ...checks.flatMap((c) => c.people.map((p) => [c.title, p.name]))])}>Download list</button>
            )}
            <button type="button" className={plain} onClick={load}>Check again</button>
          </div>
        </div>
        {checks.length === 0 && <p className="px-4 py-3 border-t border-[var(--bd)] text-sm text-[var(--ok)]">Nothing to correct.</p>}
        {checks.map((check) => (
          <details key={check.key} className="border-t border-[var(--bd)]">
            <summary className="px-4 py-3 cursor-pointer text-sm">
              <span className="font-semibold">{check.title}</span>
              <span className="ml-2 px-2 py-0.5 rounded-full text-xs font-semibold bg-[var(--warn-soft)] text-[var(--warn)]">{check.count}</span>
              <span className="block text-[var(--ink-2)]">{check.why}</span>
            </summary>
            <div className="px-4 pb-4 flex flex-wrap gap-2">
              {check.people.map((person) => <Link key={person.id} href={person.href} className="px-3 py-1.5 rounded-lg border border-[var(--bd)] text-sm hover:border-[var(--pu)]">{person.name}</Link>)}
              {check.people.length === 0 && <span className="text-sm text-[var(--ink-2)]">Your role cannot see these names.</span>}
              {check.people.length > 0 && check.count > check.people.length && <span className="text-sm text-[var(--ink-2)] self-center">and {check.count - check.people.length} more</span>}
            </div>
          </details>
        ))}
      </section>

      {importing && <BulkImport {...IMPORTS[importing]} onClose={() => setImporting(null)} onImported={load} />}
    </div>
  );
}
