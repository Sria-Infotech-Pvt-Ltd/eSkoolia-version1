/** One class update, the same for the teacher who wrote it and the parents who read it. */
const TONE = {
  update: ["var(--info)", "var(--info-soft)"], announcement: ["var(--pu-deep)", "var(--pu-soft)"], reminder: ["var(--warn)", "var(--warn-soft)"],
} as const;

export function ClassUpdateCard({ update, by, action }: {
  update: { kind: keyof typeof TONE; kind_label: string; title: string; message: string; created_at: string };
  by: string;
  action?: React.ReactNode;
}) {
  const [color, background] = TONE[update.kind];
  return (
    <article style={{ border: "1px solid var(--bd)", borderRadius: 12, padding: "14px 16px", marginBottom: 10, background: "var(--bg-1)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ fontSize: 11, fontWeight: 700, color, background, borderRadius: 20, padding: "3px 10px" }}>{update.kind_label}</span>
        <strong style={{ fontSize: 14, color: "var(--ink-1)", flex: 1, minWidth: 140, overflowWrap: "anywhere" }}>{update.title}</strong>
        {action}
      </div>
      <p style={{ margin: "8px 0 6px", fontSize: 13.5, lineHeight: 1.55, color: "var(--ink-2)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{update.message}</p>
      <div style={{ fontSize: 12, color: "var(--ink-3)" }}>
        {by} · {new Date(update.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
      </div>
    </article>
  );
}
