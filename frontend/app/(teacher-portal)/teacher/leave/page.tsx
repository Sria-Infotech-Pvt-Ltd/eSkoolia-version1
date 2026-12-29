import { MyLeave } from "@/components/hr/MyLeave";

export default function TeacherLeavePage() {
  return (
    <div>
      <h1 style={{ margin: "0 0 4px", fontSize: 28, fontWeight: 700, color: "var(--ink-1)" }}>My Leave</h1>
      <p style={{ margin: "0 0 18px", fontSize: 13, color: "var(--ink-2)" }}>See what you have left, apply, and follow your requests.</p>
      <MyLeave />
    </div>
  );
}
