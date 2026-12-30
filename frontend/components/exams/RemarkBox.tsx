"use client";
import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";

/** One child on the marks sheet as it is on the screen, saved or not. */
export interface RemarkRow { student: number; marks: Record<string, string>; absent: boolean }
export type Remarks = Record<string, string[]>;

/** The choice after the one that is in the box now. */
export function nextRemark(choices: string[] | undefined, now: string): string | null {
  if (!choices?.length) return null;
  return choices[(choices.indexOf(now) + 1) % choices.length];
}

interface Props {
  value: string;
  name: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  /** Asks the server for ready remarks for this child. */
  ask: () => Promise<string[] | undefined>;
}

/** The teacher's remark for one child. The star writes one from the child's marks, attendance and homework; again gives another. */
export function RemarkBox({ value, name, disabled, onChange, ask }: Props) {
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState("");

  const write = async () => {
    setBusy(true);
    setHint("");
    try {
      const next = nextRemark(await ask(), value);
      if (next) onChange(next); else setHint("Enter a mark first");
    } catch (problem) {
      setHint(problem instanceof Error && problem.message ? problem.message : "Please try again");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ minWidth: 220 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
        <input
          aria-label={`Remark for ${name}`} title={value} maxLength={255} value={value} disabled={disabled} placeholder="Remark"
          onChange={(e) => onChange(e.target.value)}
          style={{ flex: 1, minWidth: 0, height: 30, padding: "0 8px", borderRadius: 7, border: "1px solid var(--bd)", fontSize: 12.5, color: "var(--ink-1)", background: disabled ? "var(--bg-2)" : "var(--bg-1)" }}
        />
        <button
          type="button" onClick={() => void write()} disabled={disabled || busy}
          title={value ? "Write another remark" : "Smart remark from marks, attendance and homework"} aria-label={`Smart remark for ${name}`}
          style={{ width: 30, height: 30, flexShrink: 0, display: "grid", placeItems: "center", borderRadius: 7, border: "1px solid var(--bd)", background: "var(--pu-soft)", color: "var(--pu)", cursor: disabled || busy ? "default" : "pointer", opacity: disabled ? 0.5 : 1 }}
        >
          {busy ? <Loader2 size={13} style={{ animation: "spin 1s linear infinite" }} /> : <Sparkles size={13} />}
        </button>
      </div>
      {hint && <div role="status" style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 2 }}>{hint}</div>}
    </div>
  );
}
