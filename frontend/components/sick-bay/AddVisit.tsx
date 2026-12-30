"use client";

/** Add a student to the sick bay: find, tap what is wrong, save. Class, parent and allergies come from the student's profile. */
import { useState } from "react";
import { X } from "lucide-react";
import { HealthFlags, hasHealth } from "@/components/students/MedicalInfo";
import { StudentSearch, type FoundStudent } from "@/components/students/StudentSearch";
import { Quick } from "./parts";
import { CARE, problem, REASONS, send, SICK_BAY, type VisitStory } from "./sickBay";

export function AddVisit({ onDone, onCancel }: { onDone: (visit: VisitStory) => void; onCancel: () => void }) {
  const [student, setStudent] = useState<FoundStudent | null>(null);
  const [complaint, setComplaint] = useState("");
  const [care, setCare] = useState("");
  const [temperature, setTemperature] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!student) { setError("Find the student first."); return; }
    if (!complaint.trim()) { setError("Choose or write what is wrong."); return; }
    setBusy(true);
    setError("");
    try {
      onDone(await send<VisitStory>("", "POST", { student: student.id, complaint: complaint.trim(), care_given: care.trim(), temperature: temperature.trim() || null }));
    } catch (failure) {
      setError(problem(failure));
      setBusy(false);
    }
  };

  const parent = student?.contacts[0];
  return (
    <form className="sb-add" onSubmit={save} aria-label="Add to the sick bay">
      {!student ? (
        <StudentSearch url={`${SICK_BAY}students/`} autoFocus onPick={(found) => { if (found.kind === "student") { setStudent(found.student); setError(""); } }} />
      ) : (
        <>
          <div className="sb-picked">
            <div>
              <strong>{student.name}</strong> <span>{student.class_name}</span>
              <small>{parent ? `${parent.name} (${parent.relation}), ${parent.phone}` : "No parent phone on the profile"}</small>
            </div>
            <button type="button" aria-label="Choose another student" onClick={() => setStudent(null)}><X size={14} /></button>
          </div>
          {hasHealth(student.health) && <div className="sb-alert"><HealthFlags health={student.health} /></div>}
          {student.here ? <p role="alert" className="sb-error">This student is already in the sick bay.</p> : (
            <>
              <div className="sb-field"><span>What is wrong? *</span>
                <Quick label="Common reasons" words={REASONS} value={complaint} onChange={(v) => { setComplaint(v.slice(0, 200)); setError(""); }} />
                <input aria-label="What is wrong" value={complaint} maxLength={200} onChange={(e) => { setComplaint(e.target.value); setError(""); }} placeholder="Or write it here" autoFocus />
              </div>
              <div className="sb-field"><span>Care given</span>
                <Quick label="Common care" words={CARE} value={care} onChange={(v) => setCare(v.slice(0, 300))} />
                <div className="sb-row">
                  <input aria-label="Care given" value={care} maxLength={300} onChange={(e) => setCare(e.target.value)} placeholder="Optional" />
                  <input className="sb-temp" aria-label="Temperature in °F" inputMode="decimal" value={temperature} maxLength={5} onChange={(e) => setTemperature(e.target.value.replace(/[^\d.]/g, ""))} placeholder="Temp °F" />
                </div>
              </div>
            </>
          )}
        </>
      )}
      {error && <p role="alert" className="sb-error">{error}</p>}
      <div className="sb-add__end">
        <button type="button" className="erp-btn erp-btn--small" onClick={onCancel}>Cancel</button>
        {student && !student.here && <button type="submit" className="erp-btn erp-btn--small erp-btn--primary" disabled={busy}>{busy ? "Saving…" : "Add to sick bay"}</button>}
      </div>
    </form>
  );
}
