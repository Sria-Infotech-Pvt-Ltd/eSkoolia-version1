"use client";

/** What the sick bay widget, page and side panel share: the visits, the statuses and how they are saved. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { HealthBrief, Medical } from "@/components/students/MedicalInfo";
import type { Contact } from "@/components/students/StudentSearch";
import { apiRequestWithRefresh } from "@/lib/api-auth";

export const SICK_BAY = "/api/v1/students/sick-bay/";

export type Status = "in_care" | "contacted" | "en_route" | "sent_home" | "recovered";

export interface Visit {
  id: number;
  student: number;
  student_name: string;
  class_name: string;
  admission_no: string;
  parent_name: string;
  parent_phone: string;
  parent_has_login: boolean;
  complaint: string;
  care_given: string;
  status: Status;
  status_label: string;
  arrived_at: string;
  parent_told_at: string | null;
  parent_told_by: "" | "message" | "call";
  closed_at: string | null;
  temperature: string | null;
  can_change: boolean;
  visits_lately: number;
  health: HealthBrief;
}

export interface Note { id: number; kind: "arrived" | "status" | "care" | "parent"; text: string; temperature: string | null; at: string; by_name: string }
export interface VisitStory extends Visit { notes: Note[]; medical: Medical; contacts: Contact[]; parent_messaged?: boolean }

export const STATUSES: { id: Status; label: string }[] = [
  { id: "in_care", label: "In care" }, { id: "contacted", label: "Parent told" }, { id: "en_route", label: "Parent on the way" },
  { id: "sent_home", label: "Sent home" }, { id: "recovered", label: "Back in class" },
];

export const REASONS = ["Fever", "Headache", "Stomach ache", "Vomiting", "Small injury", "Cold and cough", "Dizziness", "Allergy"];
export const CARE = ["Rest", "Cold compress", "Wound cleaned", "Water given", "Medicine given", "Doctor called"];

export const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
export const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export function howLong(from: string, to?: string | null) {
  const minutes = Math.max(0, Math.round((new Date(to ?? Date.now()).getTime() - new Date(from).getTime()) / 60000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ${minutes % 60} min` : `${Math.floor(hours / 24)} d`;
}

export const send = <T,>(path: string, method: string, body?: object) => apiRequestWithRefresh<T>(`${SICK_BAY}${path}`, {
  method, ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
});

export const problem = (error: unknown) => (error instanceof Error && error.message) || "Could not save. Please try again.";

/** One thing to pick for a visit. "contacted" comes in two ways, because the parent is told by a message or by a call. */
export interface Step { status: Status; tell?: "message" | "call"; note?: string }

export interface Said { text: string; bad?: boolean; undo?: () => void }

export function useSickBay() {
  const [visits, setVisits] = useState<Visit[]>([]);
  const [finished, setFinished] = useState<Visit[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [busy, setBusy] = useState<number | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const ready = useRef(false);

  const load = useCallback(() => apiRequestWithRefresh<{ results: Visit[]; finished_today: Visit[] }>(SICK_BAY, { cache: "no-store", silent401: true })
    .then((r) => { setVisits(r.results); setFinished(r.finished_today); setState("ready"); ready.current = true; })
    .catch(() => { if (!ready.current) setState("failed"); }), []);

  // Several people work with the same list, so it follows what the others do.
  useEffect(() => {
    void load();
    const look = () => { if (document.visibilityState === "visible") void load(); };
    const timer = setInterval(look, 30_000);
    window.addEventListener("focus", look);
    return () => { clearInterval(timer); window.removeEventListener("focus", look); };
  }, [load]);

  const move = useCallback(async (visit: Visit, step: Step, undoing = false): Promise<VisitStory | null> => {
    setBusy(visit.id);
    setSaid(null);
    try {
      const now = await send<VisitStory>(`${visit.id}/`, "PATCH", step);
      const back = () => { void move(now, { status: visit.status, tell: visit.parent_told_by || "call" }, true); };
      const text = undoing ? `${visit.student_name} is back to: ${now.status_label}.`
        : now.parent_messaged === true ? `The parent of ${visit.student_name} has been sent a message.`
        : now.parent_messaged === false ? `This parent has no login, so no message was sent. Please call ${visit.parent_phone || "the parent"}.`
        : `${visit.student_name}: ${now.status_label}.`;
      setSaid({ text, undo: undoing ? undefined : back });
      await load();
      return now;
    } catch (error) {
      setSaid({ text: problem(error), bad: true });
      return null;
    } finally {
      setBusy(null);
    }
  }, [load]);

  const remove = useCallback(async (visit: Visit) => {
    if (!window.confirm(`Remove ${visit.student_name} from the sick bay? Do this only if it was added by mistake.`)) return false;
    try {
      await send(`${visit.id}/`, "DELETE");
      setSaid({ text: "Removed." });
      await load();
      return true;
    } catch (error) {
      setSaid({ text: problem(error), bad: true });
      return false;
    }
  }, [load]);

  return { visits, finished, state, busy, said, setSaid, load, move, remove };
}
