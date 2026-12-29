import { apiRequestWithRefresh } from "@/lib/api-auth";

/** The guided steps when a student leaves the school. Server: apps/students/leaving.py */
export type LeavingKind = "passed_out" | "transfer" | "left";
export interface LeavingStep {
  key: string; label: string; automatic: boolean; done: boolean; settled: boolean; detail: string; link: string;
  tick: { by: string; at: string; note: string } | null;
}
export interface ParentAccess { has_login: boolean; can_switch_off: boolean; note: string; name: string; username?: string }
export interface LeavingRow {
  id: number; student: number; student_name: string; admission_no: string; class_name: string; kind: LeavingKind; kind_label: string;
  leaving_date: string; reason: string; new_school: string; status: "open" | "finished" | "undone"; finished_at: string | null;
  finished_by_name: string; still_open?: string[];
}
export interface Leaving extends LeavingRow { steps: LeavingStep[]; parent: ParentAccess }
export interface LeavingState { leaving: Leaving | null; can_pass_out: boolean; parent: ParentAccess; today: string }
export interface LeavingForm { kind: LeavingKind; leaving_date: string; reason: string; new_school: string }

const send = <T,>(path: string, method: string, body?: unknown) =>
  apiRequestWithRefresh<T>(path, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const one = (id: number) => `/api/v1/students/students/${id}/`;

export const leavingApi = {
  state: (student: number) => apiRequestWithRefresh<LeavingState>(`${one(student)}leaving/`),
  save: (student: number, body: Partial<LeavingForm> & { tick?: { key: string; done: boolean; note?: string } }) => send<Leaving>(`${one(student)}leaving/`, "POST", body),
  giveUp: (student: number) => send<void>(`${one(student)}leaving/`, "DELETE"),
  finish: (student: number, switchOffParent: boolean) => send<Leaving>(`${one(student)}leaving/finish/`, "POST", { switch_off_parent: switchOffParent }),
  comeBack: (student: number) => send<{ message: string }>(`${one(student)}come-back/`, "POST", {}),
  list: (status: "open" | "finished") => apiRequestWithRefresh<LeavingRow[]>(`/api/v1/students/leaving/?status=${status}`),
  startMany: (students: number[], form: LeavingForm) => send<{ started: number; skipped: string[] }>("/api/v1/students/leaving/", "POST", { students, ...form }),
  finishMany: (ids: number[], switchOffParent: boolean) =>
    send<{ finished: number; waiting: Array<{ id: number; student: string; why: string }> }>("/api/v1/students/leaving/finish/", "POST", { ids, switch_off_parent: switchOffParent }),
};
