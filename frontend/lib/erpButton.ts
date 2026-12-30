/**
 * The colours of the older panels' `buttonStyle(color)` helpers, brought to one look:
 * the main action is purple, other actions are white with coloured text.
 * Only the look changes; each panel keeps its own sizes and handlers.
 */
const PLAIN = new Set(["#334155", "#475569", "#64748b", "#6b7280"]);
const LINK = new Set(["#0ea5e9", "#0284c7"]);
const DANGER = new Set(["#dc2626", "#b91c1c", "var(--danger)"]);
const WARN = new Set(["#b45309", "#c2410c", "#d97706", "#f59e0b", "var(--warning)"]);

export function erpButtonColors(color: string) {
  const text = PLAIN.has(color) ? "var(--ink-1)"
    : LINK.has(color) ? "var(--erp-primary)"
    : DANGER.has(color) ? "var(--danger)"
    : WARN.has(color) ? "var(--warn)"
    : null;
  return {
    background: text ? "var(--bg-1)" : "var(--erp-primary)",
    color: text ?? "var(--bg-1)",
    border: `1px solid ${text ? "var(--erp-line)" : "var(--erp-primary)"}`,
    fontSize: 13,
    fontWeight: 600,
  };
}
