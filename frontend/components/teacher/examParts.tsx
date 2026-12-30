"use client";
import type { ReactNode } from "react";

/** Small pieces the teacher's exam tabs share. */
export const card: React.CSSProperties = { border: "1px solid var(--bd)", borderRadius: 13, background: "#fff", padding: "14px 16px" };
export const quietButton: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: 6, padding: "7px 14px", borderRadius: 9, border: "1px solid var(--bd)",
  background: "#fff", color: "var(--ink-1)", fontSize: 12.5, fontWeight: 600, cursor: "pointer",
};
export const mainButton: React.CSSProperties = { ...quietButton, border: "1px solid var(--pu)", background: "var(--pu)", color: "#fff" };
export const selectBox: React.CSSProperties = { height: 36, borderRadius: 9, border: "1px solid var(--bd)", background: "#fff", padding: "0 10px", fontSize: 13, color: "var(--ink-1)" };

const TONES = {
  ok: ["var(--ok-soft)", "var(--ok)"], warn: ["var(--warn-soft)", "var(--warn)"], main: ["var(--pu-soft)", "var(--pu)"], quiet: ["var(--bg-2)", "var(--ink-2)"],
} as const;

export function Tag({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) {
  const [background, color] = TONES[tone];
  return <span style={{ background, color, borderRadius: 20, padding: "2px 10px", fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }}>{children}</span>;
}

export function Notice({ tone, children }: { tone: "ok" | "error" | "quiet"; children: ReactNode }) {
  const look = tone === "ok" ? ["var(--ok-soft)", "var(--ok)"] : tone === "error" ? ["var(--danger-soft)", "var(--danger)"] : ["var(--bg-2)", "var(--ink-2)"];
  return <div role="status" style={{ background: look[0], color: look[1], borderRadius: 10, padding: "11px 14px", fontSize: 13, fontWeight: 600, marginBottom: 14 }}>{children}</div>;
}

export const problemText = (problem: unknown, fallback: string) => (problem instanceof Error && problem.message ? problem.message : fallback);
