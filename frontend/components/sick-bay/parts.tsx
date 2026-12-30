"use client";

import { AlertTriangle, Bell, Check, ChevronDown, Phone, Undo2, X } from "lucide-react";
import { ErpMenu } from "@/components/common/ErpMenu";
import { STATUSES, type Said, type Status, type Step, type Visit } from "./sickBay";

interface Choice { key: string; step: Step; label: string; hint?: string; icon?: React.ReactNode }

/** What can be picked for a visit: any status, whatever it is now. */
export function stepsFor(visit: Visit): Choice[] {
  return STATUSES.flatMap(({ id, label }): Choice[] => {
    if (id !== "contacted" || visit.parent_told_at) return [{ key: id, step: { status: id }, label }];
    const message: Choice = { key: "message", step: { status: id, tell: "message" }, label: "Tell parent by message", hint: "Sent now, in the app", icon: <Bell size={14} /> };
    const call: Choice = { key: "call", step: { status: id, tell: "call" }, label: "I called the parent", hint: visit.parent_phone || undefined, icon: <Phone size={14} /> };
    return visit.parent_has_login ? [message, call] : [call];
  });
}

export function StatusBadge({ status, label }: { status: Status; label: string }) {
  return <span className={`sb-status sb-status--${status}`}>{label}</span>;
}

/** The status itself is the button: click it, pick any other one. Without `onPick`, or for a visit of an earlier day, it only shows. */
export function StatusMenu({ visit, disabled, onPick }: { visit: Visit; disabled?: boolean; onPick?: (step: Step) => void }) {
  if (!onPick || !visit.can_change) return <StatusBadge status={visit.status} label={visit.status_label} />;
  return (
    <ErpMenu className={`sb-status sb-status--${visit.status} sb-status--button`} disabled={disabled} title="Change the status" label={<>{visit.status_label}<ChevronDown size={12} aria-hidden="true" /></>}>
      {stepsFor(visit).map(({ key, step, label, hint, icon }) => {
        const now = step.status === visit.status;
        return (
          <button key={key} type="button" className="erp-menu__item" aria-current={now || undefined} disabled={now} onClick={() => onPick(step)}>
            {now ? <Check size={14} /> : icon ?? <span className={`sb-dot sb-dot--${step.status}`} />}
            <span><strong>{label}</strong>{hint && <small>{hint}</small>}</span>
          </button>
        );
      })}
    </ErpMenu>
  );
}

export function SaidLine({ said, onClose }: { said: Said | null; onClose: () => void }) {
  if (!said) return null;
  return (
    <div role={said.bad ? "alert" : "status"} className={said.bad ? "sb-said sb-said--bad" : "sb-said"}>
      {said.bad ? <AlertTriangle size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
      <span>{said.text}</span>
      {said.undo && <button type="button" onClick={said.undo}><Undo2 size={12} aria-hidden="true" /> Undo</button>}
      <button type="button" aria-label="Close" onClick={onClose}><X size={13} /></button>
    </div>
  );
}

/** Words that are used often, one click each. A second click takes the word out again. */
export function Quick({ words, value, onChange, label }: { words: string[]; value: string; onChange: (value: string) => void; label: string }) {
  const now = value.split(",").map((part) => part.trim()).filter(Boolean);
  return (
    <div className="sb-quick" role="group" aria-label={label}>
      {words.map((word) => {
        const on = now.some((part) => part.toLowerCase() === word.toLowerCase());
        return (
          <button key={word} type="button" aria-pressed={on}
            onClick={() => onChange((on ? now.filter((part) => part.toLowerCase() !== word.toLowerCase()) : [...now, word]).join(", "))}>{word}</button>
        );
      })}
    </div>
  );
}
