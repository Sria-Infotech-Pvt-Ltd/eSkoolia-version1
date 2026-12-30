"use client";

/** The Medical tab of a student's profile in the office: the record, earlier sick bay visits, and who changed what. A school admin changes it here. */
import { useCallback, useEffect, useState } from "react";
import { History, Pencil, Thermometer } from "lucide-react";
import { ProCard } from "@/components/common/ProfilePanel";
import { MedicalCards, PastVisits, type Medical } from "@/components/students/MedicalInfo";
import { apiRequestWithRefresh } from "@/lib/api-auth";

interface Stored {
  allergies: string[] | null;
  medical_conditions: string[] | null;
  current_medications: string;
  treating_doctor: string;
  medical_notes: string;
  vaccinations: string[] | null;
  vision: string;
  height_cm: number | string | null;
  weight_kg: number | string | null;
}
interface Change { at: string; by: string; lines: { label: string; before: string; after: string }[] }
interface Answer extends Medical { can_change: boolean; changes: Change[]; form?: Stored; vaccines?: Record<string, string> }

const VISION = ["Normal", "Near-sighted", "Far-sighted", "Low vision"];
export const linesOf = (text: string) => text.split("\n").map((line) => line.trim()).filter((line, at, all) => line && all.indexOf(line) === at);

function MedicalForm({ studentId, stored, vaccines, onDone, onCancel }: { studentId: number; stored: Stored; vaccines: Record<string, string>; onDone: (saved: Stored) => void; onCancel: () => void }) {
  const [form, setForm] = useState({
    allergies: (stored.allergies ?? []).join("\n"), medical_conditions: (stored.medical_conditions ?? []).join("\n"),
    current_medications: stored.current_medications, treating_doctor: stored.treating_doctor, medical_notes: stored.medical_notes,
    vision: stored.vision, height_cm: String(stored.height_cm ?? ""), weight_kg: String(stored.weight_kg ?? ""),
  });
  const [had, setHad] = useState(stored.vaccinations ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const box = (name: keyof typeof form) => ({ value: form[name], onChange: (e: { target: { value: string } }) => { setForm((now) => ({ ...now, [name]: e.target.value })); setError(""); } });

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const values: Stored = {
      ...form, allergies: linesOf(form.allergies), medical_conditions: linesOf(form.medical_conditions), vaccinations: had,
      height_cm: form.height_cm.trim() || null, weight_kg: form.weight_kg.trim() || null,
    };
    setSaving(true);
    try {
      await apiRequestWithRefresh(`/api/v1/students/students/${studentId}/`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values) });
      onDone(values);
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : "Not saved. Please try again.");
      setSaving(false);
    }
  };

  return (
    <form className="med-form" onSubmit={save} aria-label="Change medical information">
      <label>Allergies<textarea className="sb-input" rows={3} maxLength={600} placeholder="One on each line" autoFocus {...box("allergies")} /></label>
      <label>Medical conditions<textarea className="sb-input" rows={3} maxLength={600} placeholder="One on each line" {...box("medical_conditions")} /></label>
      <label>Medicines the student takes<input className="sb-input" maxLength={200} placeholder="Name, how much and when" {...box("current_medications")} /></label>
      <label>Doctor<input className="sb-input" maxLength={100} {...box("treating_doctor")} /></label>
      <label className="med-form__wide">Other things the school should know<textarea className="sb-input" rows={2} maxLength={1000} placeholder="What to do in an emergency, food to avoid, past operations" {...box("medical_notes")} /></label>
      <fieldset className="med-form__wide"><legend>Vaccinations</legend>
        {Object.entries(vaccines).map(([id, name]) => <label key={id}><input type="checkbox" checked={had.includes(id)} onChange={(e) => setHad((now) => (e.target.checked ? [...now, id] : now.filter((one) => one !== id)))} /> {name}</label>)}
      </fieldset>
      <label>Vision<select className="sb-input" {...box("vision")}><option value="">Not assessed</option>{[...VISION, ...(stored.vision && !VISION.includes(stored.vision) ? [stored.vision] : [])].map((one) => <option key={one}>{one}</option>)}</select></label>
      <div className="med-form__two">
        <label>Height (cm)<input className="sb-input" type="number" min="30" max="250" step="0.1" {...box("height_cm")} /></label>
        <label>Weight (kg)<input className="sb-input" type="number" min="1" max="200" step="0.1" {...box("weight_kg")} /></label>
      </div>
      {error && <p role="alert" className="sb-error med-form__wide">{error}</p>}
      <div className="med-form__end med-form__wide">
        <small>The class teachers get a message in their bell when an allergy, condition or medicine changes.</small>
        <button type="button" className="erp-btn" onClick={onCancel}>Cancel</button>
        <button type="submit" className="erp-btn erp-btn--primary" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
      </div>
    </form>
  );
}

export function StudentMedical({ studentId, onSaved }: { studentId: number; onSaved?: (saved: { allergies: string[]; medical_conditions: string[]; current_medications: string }) => void }) {
  const [found, setFound] = useState<Answer | null>(null);
  const [error, setError] = useState("");
  const [changing, setChanging] = useState(false);
  const read = useCallback(() => apiRequestWithRefresh<Answer>(`/api/v1/students/students/${studentId}/medical/`, { cache: "no-store" }), [studentId]);
  const failed = (failure: unknown) => setError(failure instanceof Error && failure.message ? failure.message : "Could not load the medical information.");
  useEffect(() => {
    let current = true;
    setFound(null);
    setError("");
    setChanging(false);
    read().then((answer) => { if (current) setFound(answer); }).catch((failure) => { if (current) failed(failure); });
    return () => { current = false; };
  }, [read]);

  if (error) return <p role="alert" className="pro-note pro-note--bad">{error}</p>;
  if (!found) return <p role="status" className="pro-note">Loading medical information...</p>;
  if (changing && found.form) {
    return <MedicalForm studentId={studentId} stored={found.form} vaccines={found.vaccines ?? {}} onCancel={() => setChanging(false)} onDone={(saved) => {
      setChanging(false);
      onSaved?.({ allergies: saved.allergies ?? [], medical_conditions: saved.medical_conditions ?? [], current_medications: saved.current_medications });
      read().then(setFound).catch(failed);
    }} />;
  }
  return (
    <>
      <MedicalCards medical={found} />
      <p className="pro-note med-who">
        {found.can_change
          ? <>The same as on the onboarding form. Teachers and the sick bay see it too. <button type="button" className="erp-btn erp-btn--small" onClick={() => setChanging(true)}><Pencil size={12} aria-hidden="true" /> Change it</button></>
          : "The same as on the onboarding form. Only the school admin can change it."}
      </p>
      <div className="pro-grid">
        <ProCard title="Sick bay visits" icon={Thermometer}><PastVisits visits={found.sick_bay} /></ProCard>
        <ProCard title="Changes" icon={History}>
          {!found.changes.length && <p className="pro-note">No changes on record yet. From now on every change is kept here.</p>}
          <ul className="med-changes">
            {found.changes.map((change) => (
              <li key={change.at}>
                <small>{new Date(change.at).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}{change.by && `, ${change.by}`}</small>
                {change.lines.map((line) => <p key={line.label}><strong>{line.label}:</strong> {line.before && <><del>{line.before}</del> </>}{line.after ? <ins>{line.after}</ins> : <em>removed</em>}</p>)}
              </li>
            ))}
          </ul>
        </ProCard>
      </div>
    </>
  );
}
