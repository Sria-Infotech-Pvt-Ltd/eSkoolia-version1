"use client";

/** The pieces every tab of the staff profile is built from. */
import type { LucideIcon } from "lucide-react";

export const GRID = "repeat(auto-fit, minmax(160px, 1fr))";
export const cardStyle: React.CSSProperties = {
  background: "var(--bg-1)", border: "1px solid var(--bd)", borderRadius: 18, boxShadow: "var(--sh-1, none)", padding: "22px 24px", marginBottom: 18,
};
export const rowStyle: React.CSSProperties = {
  display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", padding: "9px 0", borderBottom: "1px solid var(--bd)", fontSize: 13, color: "var(--ink-1)",
};
export const quiet: React.CSSProperties = { color: "var(--ink-3)", fontSize: 12.5 };
export const inputStyle: React.CSSProperties = {
  width: "100%", minHeight: 38, padding: "8px 11px", borderRadius: 9, border: "1px solid var(--bd-2)", background: "var(--bg-1)", color: "var(--ink-1)", fontSize: 13, fontFamily: "inherit",
};
export const labelStyle: React.CSSProperties = { display: "grid", gap: 6, fontSize: 12, fontWeight: 600, color: "var(--ink-3)" };
export const linkStyle: React.CSSProperties = { border: "none", background: "none", color: "var(--pu-deep, #4F35CC)", fontWeight: 600, fontSize: 12.5, cursor: "pointer", padding: 0 };
export const plainButton: React.CSSProperties = {
  height: 38, padding: "0 16px", borderRadius: 9, border: "1px solid var(--bd-2)", background: "var(--bg-1)", color: "var(--ink-1)", fontSize: 13, fontWeight: 600, cursor: "pointer",
};
export const mainButton: React.CSSProperties = { ...plainButton, background: "var(--pu)", borderColor: "var(--pu)", color: "var(--bg-1)" };

/** "2026-12-28" -> "28/12/2026". Reads the text itself: going through Date() could shift the day by timezone. */
export function displayDate(value: unknown): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ""));
  return match ? `${match[3]}/${match[2]}/${match[1]}` : "";
}

export function Field({ label, value }: { label: string; value?: unknown }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4, color: "var(--ink-3)" }}>{label}</div>
      <div style={{ fontSize: 13.5, color: "var(--ink-1)", marginTop: 3, overflowWrap: "anywhere" }}>{value ? String(value) : "—"}</div>
    </div>
  );
}

export function Section({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: React.ReactNode }) {
  return (
    <div style={cardStyle}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
        <span style={{ color: "var(--pu, #6D4AFF)" }}><Icon size={16} /></span>
        <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 650, color: "var(--ink-1)" }}>{title}</h3>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: GRID, gap: "16px 20px" }}>{children}</div>
    </div>
  );
}

export function Card({ title, empty, children }: { title: string; empty?: string | false; children?: React.ReactNode }) {
  return (
    <div style={cardStyle}>
      <h3 style={{ margin: "0 0 8px", fontSize: 14.5, fontWeight: 650, color: "var(--ink-1)" }}>{title}</h3>
      {empty ? <div style={quiet}>{empty}</div> : children}
    </div>
  );
}

export function Said({ message }: { message: { text: string; bad?: boolean } | null }) {
  return message && <div role="status" style={{ margin: "10px 0", fontSize: 13, color: message.bad ? "var(--danger)" : "var(--ok)" }}>{message.text}</div>;
}

export const why = (e: unknown) => ({ text: e instanceof Error ? e.message : "Something went wrong. Please try again.", bad: true });
