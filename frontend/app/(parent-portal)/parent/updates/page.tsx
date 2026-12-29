"use client";

/** What the child's teachers shared with the class: day-to-day updates, announcements, reminders. */
import { useEffect, useState } from "react";
import { ChildTabs } from "@/components/parent/ChildTabs";
import { ClassUpdateCard } from "@/components/ClassUpdateCard";
import { useParentChild } from "@/contexts/ParentChildContext";
import { fetchChildUpdates, type ChildClassUpdate } from "@/lib/api/parent";

export default function ParentUpdatesPage() {
  const { selectedChild } = useParentChild();
  const [items, setItems] = useState<ChildClassUpdate[] | null>(null);
  const [error, setError] = useState(false);
  const childId = selectedChild?.id;

  useEffect(() => {
    if (!childId) return;
    let current = true;
    setItems(null);
    setError(false);
    fetchChildUpdates(childId).then((r) => { if (current) setItems(r); }).catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [childId]);

  return (
    <div style={{ background: "var(--bg-1)", border: "1px solid var(--bd)", borderRadius: 18, boxShadow: "var(--sh-1)", padding: "28px 30px" }}>
      <h1 style={{ fontSize: 34, fontWeight: 600, color: "var(--ink-1)", margin: "0 0 6px", letterSpacing: "-0.03em" }}>Class Updates</h1>
      <p style={{ margin: "0 0 20px", fontSize: 13, color: "var(--ink-2)" }}>What your child&rsquo;s teachers have shared with the class.</p>
      <ChildTabs />
      {error ? <div style={{ color: "var(--danger)", fontSize: 13 }}>Could not load the updates. Please refresh.</div>
        : !childId || !items ? <div style={{ height: 64, borderRadius: 10, background: "var(--bg-2)" }} />
        : !items.length ? <div style={{ color: "var(--ink-3)", fontSize: 13.5 }}>Nothing shared yet.</div>
        : items.map((u) => <ClassUpdateCard key={u.id} update={u} by={u.teacher} />)}
    </div>
  );
}
