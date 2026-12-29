"use client";

/** Saves the whole list on screen, with its filters, not only the page shown. */
import { useState } from "react";
import { downloadCsv, type CsvColumn } from "@/lib/csv";
import { toLocalISODate } from "@/lib/local-date";

export function ExportButton<T>({ name, columns, load, className, style }: {
  /** Start of the file name, e.g. "visitors". */
  name: string;
  columns: CsvColumn<T>[];
  load: () => Promise<T[]> | T[];
  className?: string;
  style?: React.CSSProperties;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    setNote("");
    try {
      const rows = await load();
      if (rows.length) downloadCsv(`${name}-${toLocalISODate()}.csv`, columns, rows);
      setNote(rows.length ? `${rows.length.toLocaleString("en-IN")} saved` : "Nothing to export");
    } catch {
      setNote("Could not export. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      <button
        type="button" onClick={() => void run()} disabled={busy} className={className}
        style={style ?? (className ? undefined : {
          height: 36, padding: "0 14px", borderRadius: 8, border: "1px solid var(--bd)", background: "var(--bg-1)", color: "var(--ink-1)",
          fontSize: 13, fontWeight: 600, cursor: "pointer",
        })}
      >
        {busy ? "Preparing..." : "Export"}
      </button>
      <span role="status" style={{ fontSize: 12, color: "var(--ink-2)" }}>{note}</span>
    </span>
  );
}
