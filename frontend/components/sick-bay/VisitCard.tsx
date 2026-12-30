"use client";

import { Clock, MessageSquareText, Phone, Thermometer, Trash2 } from "lucide-react";
import { HealthFlags } from "@/components/students/MedicalInfo";
import { StatusMenu } from "./parts";
import { howLong, type Step, type Visit } from "./sickBay";

/** One student in care, for the home page and the sick bay page. */
export function VisitCard({ visit, busy, onOpen, onMove, onRemove }: {
  visit: Visit; busy?: boolean; onOpen: () => void; onMove?: (step: Step) => void; onRemove?: () => void;
}) {
  const waiting = visit.status === "in_care" && !visit.parent_told_at && Date.now() - new Date(visit.arrived_at).getTime() > 20 * 60000;
  return (
    <article className="sb-card" aria-busy={busy || undefined}>
      <div className="sb-card__top">
        <button type="button" className="sb-card__name" onClick={onOpen}><strong>{visit.student_name}</strong><span>{visit.class_name}</span></button>
        <StatusMenu visit={visit} disabled={busy} onPick={onMove} />
      </div>
      <p className="sb-card__what">{visit.complaint}{visit.care_given && <span> · {visit.care_given}</span>}</p>
      <HealthFlags health={visit.health} />
      <div className="sb-card__facts">
        <span><Clock size={12} aria-hidden="true" /> {howLong(visit.arrived_at, visit.closed_at)}</span>
        {visit.temperature && <span className={Number(visit.temperature) >= 100.4 ? "sb-hot" : undefined}><Thermometer size={12} aria-hidden="true" /> {visit.temperature} °F</span>}
        {visit.visits_lately > 2 && <span className="sb-hot">{visit.visits_lately} visits in 30 days</span>}
        {waiting && <span className="sb-hot">Parent not told yet</span>}
      </div>
      <div className="sb-card__end">
        <button type="button" onClick={onOpen}><MessageSquareText size={12} aria-hidden="true" /> {onMove ? "Notes and message" : "Open"}</button>
        {visit.parent_phone && <a href={`tel:${visit.parent_phone}`} aria-label={`Call ${visit.parent_name || "the parent"} on ${visit.parent_phone}`}><Phone size={12} aria-hidden="true" /> {visit.parent_phone}</a>}
        {onRemove && !visit.parent_told_at && !visit.closed_at && <button type="button" className="sb-card__bin" aria-label={`Remove ${visit.student_name}, added by mistake`} title="Added by mistake" onClick={onRemove}><Trash2 size={12} /></button>}
      </div>
    </article>
  );
}
