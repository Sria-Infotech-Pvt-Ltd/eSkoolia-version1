"use client";

/** Adds many people from one Excel or CSV file: sample, check, then import. The server decides what is right (apps/core/bulk_import.py). */
import { useRef, useState } from "react";
import { LoginSlips } from "@/components/login-permission/LoginSlips";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { downloadFrom, saveCsv } from "@/lib/csv";
import type { LoginSlip } from "@/lib/login-permission/api";

type Problem = { row: number; name: string; problems: string[] };
type Note = { row: number; name: string; note: string };
type Part = { total: number; next: number | null; good: number; errors: Problem[]; logins: LoginSlip[]; notes: Note[] };
type Outcome = { saved: boolean; total: number; good: number; errors: Problem[]; notes: Note[] };

const button = "h-10 px-4 rounded-xl text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed";
const primary = `${button} bg-[var(--pu)] text-white`;
const plain = `${button} border border-[var(--bd)] bg-[var(--bg-1)] text-[var(--ink-1)]`;

export function BulkImport({ what, path, sampleName, onClose, onImported }: {
  /** "students" or "staff members" */
  what: string;
  /** The list's own address, e.g. /api/v1/students/students/ */
  path: string;
  sampleName: string;
  onClose: () => void;
  onImported: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState("");
  const [slips, setSlips] = useState<LoginSlip[] | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const busy = progress !== null;

  async function run(save: boolean) {
    if (!file) return;
    setError("");
    setProgress({ done: 0, total: 0 });
    const sum: Outcome = { saved: save, total: 0, good: 0, errors: [], notes: [] };
    const logins: LoginSlip[] = [];
    try {
      for (let start: number | null = 0; start !== null;) {
        const body = new FormData();
        body.append("file", file);
        body.append("start", String(start));
        body.append("save", String(save));
        const part: Part = await apiRequestWithRefresh<Part>(`${path}bulk-import/`, { method: "POST", body });
        sum.total = part.total;
        sum.good += part.good;
        sum.errors.push(...part.errors);
        sum.notes.push(...part.notes);
        logins.push(...part.logins);
        start = part.next;
        setProgress({ done: start ?? part.total, total: part.total });
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : "The file could not be read.";
      setError(save && sum.good ? `Stopped after ${sum.good} ${what} were added: ${reason} Import the same file again: those already added are skipped.` : reason);
    } finally {
      setProgress(null);
      // Also after a break in between: what was added stays added, and its passwords are shown only now.
      if (sum.total) setOutcome(sum);
      if (save && sum.good) onImported();
      if (logins.length) setSlips(logins);
    }
  }

  const choose = (picked: File | null) => { setFile(picked); setOutcome(null); setError(""); };
  const sample = (kind: "xlsx" | "csv") =>
    downloadFrom(`${path}bulk-import/template/${kind === "csv" ? "?type=csv" : ""}`, `${sampleName}.${kind}`).catch((err: Error) => setError(err.message));

  if (slips) return <LoginSlips slips={slips} onClose={() => setSlips(null)} />;

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-black/40" role="dialog" aria-modal="true" aria-label={`Import ${what}`}>
      <div className="w-full max-w-2xl max-h-[90vh] overflow-auto rounded-2xl bg-[var(--bg-1)] border border-[var(--bd)] shadow-2xl p-6 text-[var(--ink-1)]">
        <h2 className="text-lg font-semibold">Import {what}</h2>

        <h3 className="text-sm font-semibold mt-4">1. Fill in the sample file</h3>
        <p className="text-sm text-[var(--ink-2)] mt-1 mb-2">
          The Excel file has dropdowns with your school&apos;s own lists and a page that explains every column. Keep the headings as they are.
        </p>
        <div className="flex gap-2 flex-wrap">
          <button type="button" className={plain} onClick={() => void sample("xlsx")}>Download Excel sample</button>
          <button type="button" className={plain} onClick={() => void sample("csv")}>Download CSV sample</button>
        </div>

        <h3 className="text-sm font-semibold mt-5">2. Choose your file and check it</h3>
        <p className="text-sm text-[var(--ink-2)] mt-1 mb-2">Checking saves nothing.</p>
        <div className="flex gap-2 flex-wrap items-center">
          <input ref={picker} type="file" accept=".xlsx,.csv" className="hidden" aria-label="File to import"
            onChange={(e) => { choose(e.target.files?.[0] ?? null); e.target.value = ""; }} />
          <button type="button" className={plain} disabled={busy} onClick={() => picker.current?.click()}>{file ? "Choose another file" : "Choose file"}</button>
          <span className="text-sm text-[var(--ink-2)]">{file ? file.name : "No file chosen"}</span>
        </div>

        {busy && <p role="status" className="text-sm mt-4">Working... {progress.total ? `${progress.done} of ${progress.total} rows` : ""} Please keep this window open.</p>}
        {error && <p role="alert" className="text-sm mt-4 rounded-xl p-3 bg-[var(--danger-soft)] text-[var(--danger)]">{error}</p>}

        {outcome && !busy && (
          <div className="mt-5">
            <h3 className="text-sm font-semibold" role="status">
              {outcome.saved ? `${outcome.good} of ${outcome.total} ${what} were added.` : `${outcome.good} of ${outcome.total} rows are ready to import.`}
            </h3>
            {outcome.errors.length > 0 && (
              <>
                <div className="flex items-center justify-between gap-2 mt-2 mb-1">
                  <p className="text-sm text-[var(--ink-2)]">
                    {outcome.saved ? "These rows were left out." : "These rows will be left out until they are corrected in the file."}
                  </p>
                  <button type="button" className="text-sm font-semibold text-[var(--pu)] whitespace-nowrap"
                    onClick={() => saveCsv(`${sampleName}-problems.csv`, [["Row", "Name", "What to correct"], ...outcome.errors.map((e) => [e.row, e.name, e.problems.join(" ")])])}>
                    Download this list
                  </button>
                </div>
                <div className="max-h-56 overflow-auto border border-[var(--bd)] rounded-xl">
                  <table className="w-full text-sm">
                    <thead><tr className="text-left text-[var(--ink-2)]"><th className="px-3 py-2">Row</th><th className="px-3 py-2">Name</th><th className="px-3 py-2">What to correct</th></tr></thead>
                    <tbody>
                      {outcome.errors.map((e) => (
                        <tr key={e.row} className="border-t border-[var(--bd)] align-top">
                          <td className="px-3 py-2">{e.row}</td><td className="px-3 py-2">{e.name || "-"}</td>
                          <td className="px-3 py-2 text-[var(--danger)]">{e.problems.map((text) => <div key={text}>{text}</div>)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {outcome.notes.map((n) => <p key={`${n.row}${n.note}`} className="text-sm text-[var(--ink-2)] mt-2">Row {n.row}, {n.name}: {n.note}</p>)}
          </div>
        )}

        <div className="flex gap-2 justify-end mt-6">
          <button type="button" className={plain} disabled={busy} onClick={onClose}>Close</button>
          {!outcome?.saved && (outcome?.good
            ? <button type="button" className={primary} disabled={busy} onClick={() => void run(true)}>Import {outcome.good} {outcome.good === 1 ? "row" : what}</button>
            : <button type="button" className={primary} disabled={busy || !file} onClick={() => void run(false)}>Check the file</button>)}
        </div>
      </div>
    </div>
  );
}
