"use client";

import { useParentChild } from "@/contexts/ParentChildContext";

/** Which child the page is about; nothing to choose with one child. */
export function ChildTabs() {
  const { children, selectedChild, setSelectedChildId } = useParentChild();
  if (children.length < 2) return null;
  return (
    <div style={{ display: "flex", gap: 8, marginBottom: 20, flexWrap: "wrap" }}>
      {children.map((c) => {
        const on = c.id === selectedChild?.id;
        return (
          <button key={c.id} type="button" aria-pressed={on} onClick={() => setSelectedChildId(c.id)}
            style={{ padding: "6px 14px", borderRadius: 20, cursor: "pointer", fontSize: 13, fontWeight: on ? 600 : 400, border: `1.5px solid ${on ? "var(--pu)" : "var(--bd)"}`, background: on ? "var(--pu-soft)" : "var(--bg-1)", color: on ? "var(--pu)" : "var(--ink-2)" }}>
            {c.name.split(" ")[0]} {c.class_name && <span style={{ fontSize: 11, opacity: 0.7 }}>{c.class_name}</span>}
          </button>
        );
      })}
    </div>
  );
}
