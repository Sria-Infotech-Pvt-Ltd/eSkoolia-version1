"use client";

import { AcademicCalendar } from "@/components/calendar/AcademicCalendar";
import { useParentChild } from "@/contexts/ParentChildContext";

export default function ParentCalendarPage() {
  const { children, selectedChild, setSelectedChildId } = useParentChild();
  return (
    <>
      {children.length > 1 && (
        <select aria-label="Child" value={selectedChild?.id ?? ""} onChange={(e) => setSelectedChildId(Number(e.target.value))}
          style={{ marginBottom: 14, padding: "8px 12px", borderRadius: 10, border: "1px solid var(--bd)", background: "var(--bg-1)", color: "var(--ink-1)" }}>
          {children.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      )}
      <AcademicCalendar childId={selectedChild?.id} childName={selectedChild?.name.split(" ")[0]} />
    </>
  );
}
