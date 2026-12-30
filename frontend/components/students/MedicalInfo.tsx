"use client";

/** A student's medical information, as filled in on the onboarding form. Read only: a school admin changes it in the Medical tab of the profile (StudentMedical.tsx) or in the student form. */
import { HeartPulse, Pill, ShieldAlert } from "lucide-react";
import { ProCard, ProRow, ProRows } from "@/components/common/ProfilePanel";

export interface HealthBrief { allergies: string[]; conditions: string[]; medicines: string }

export interface PastVisit { id: number; arrived_at: string; closed_at: string | null; complaint: string; care_given: string; status: string; status_label: string }

export interface Medical extends HealthBrief {
  blood_group: string;
  doctor: string;
  notes: string;
  vaccinations: string[];
  vision: string;
  height_cm: string | number | null;
  weight_kg: string | number | null;
  support: string[];
  support_notes: string;
  emergency_name: string;
  emergency_phone: string;
  sick_bay: PastVisit[];
}

export const hasHealth = (h?: HealthBrief | null) => !!h && (h.allergies.length > 0 || h.conditions.length > 0 || !!h.medicines);

/** Chips beside a name. `short`: only icons with the text on hover, for a tight table. */
export function HealthFlags({ health, short }: { health?: HealthBrief | null; short?: boolean }) {
  if (!health || !hasHealth(health)) return null;
  const chips = [
    ["allergy", ShieldAlert, "Allergy", health.allergies.join(", ")],
    ["condition", HeartPulse, "Condition", health.conditions.join(", ")],
    ["medicine", Pill, "Medicine", health.medicines],
  ] as const;
  return (
    <span className={short ? "med-flags med-flags--short" : "med-flags"}>
      {chips.map(([kind, Icon, label, text]) => text ? (
        <span key={kind} className={`med-flag med-flag--${kind}`} title={`${label}: ${text}`}>
          <Icon size={12} aria-hidden="true" /><span className="med-flag__text"><b>{label}:</b> {text}</span>
        </span>
      ) : null)}
    </span>
  );
}

/** Everything the school knows. `note` says who may change it. */
export function MedicalCards({ medical, note }: { medical: Medical; note?: React.ReactNode }) {
  const size = [medical.height_cm && `${Number(medical.height_cm)} cm`, medical.weight_kg && `${Number(medical.weight_kg)} kg`].filter(Boolean).join(", ");
  return (
    <>
      <div className="pro-grid">
        <ProCard title="Look out for" icon={ShieldAlert}>
          <ProRows>
            <ProRow label="Allergies">{medical.allergies.length > 0 && <span className="med-strong">{medical.allergies.join(", ")}</span>}</ProRow>
            <ProRow label="Medical conditions">{medical.conditions.join(", ")}</ProRow>
            <ProRow label="Medicines">{medical.medicines}</ProRow>
            <ProRow label="Notes">{medical.notes && <span className="med-notes">{medical.notes}</span>}</ProRow>
            {medical.support.length > 0 || medical.support_notes ? <ProRow label="Support needed">{[...medical.support, medical.support_notes].filter(Boolean).join(", ")}</ProRow> : null}
          </ProRows>
        </ProCard>
        <ProCard title="Health record" icon={HeartPulse}>
          <ProRows>
            <ProRow label="Blood group">{medical.blood_group}</ProRow>
            <ProRow label="Doctor">{medical.doctor}</ProRow>
            <ProRow label="Emergency contact">
              {medical.emergency_phone && <><a href={`tel:${medical.emergency_phone}`}>{medical.emergency_phone}</a>{medical.emergency_name && <small>{medical.emergency_name}</small>}</>}
            </ProRow>
            <ProRow label="Vaccinations">{medical.vaccinations.join(", ")}</ProRow>
            <ProRow label="Vision">{medical.vision}</ProRow>
            <ProRow label="Height and weight">{size}</ProRow>
          </ProRows>
        </ProCard>
      </div>
      {note && <p className="pro-note">{note}</p>}
    </>
  );
}

export function PastVisits({ visits }: { visits: PastVisit[] }) {
  if (!visits.length) return <p className="pro-note">No visits to the sick bay.</p>;
  return (
    <ul className="med-visits">
      {visits.map((v) => (
        <li key={v.id}>
          <time dateTime={v.arrived_at}>{new Date(v.arrived_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</time>
          <span><strong>{v.complaint}</strong>{v.care_given && <small>{v.care_given}</small>}</span>
          <span className="erp-badge">{v.status_label}</span>
        </li>
      ))}
    </ul>
  );
}
