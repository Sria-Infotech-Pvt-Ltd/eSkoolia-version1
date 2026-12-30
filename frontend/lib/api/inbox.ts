import { API_BASE_URL } from "@/lib/api";
import { apiRequestWithRefresh, apiRequestWithRefreshResponse } from "@/lib/api-auth";

export interface InboxAction {
  label: string; url: string; method: string; body: Record<string, string>;
  /** The name under which the decision's address takes the written answer */
  note_field: string; needs_note: boolean; tone: "main" | "danger" | "plain";
  people: { id: number; name: string; role?: string }[];
}
export interface InboxItem {
  key: string; group: string; title: string; who: string; detail: string; since: string | null; state: string; tone: "wait" | "yes" | "no" | "quiet";
  changes: { label: string; before: string; after: string }[]; file_url: string; link: string; actions: InboxAction[]; answer: string; take_back: string;
}
export type InboxBox = "waiting" | "sent" | "done";
export interface InboxForm {
  kinds: { value: string; label: string }[];
  /** A parent may also raise a concern with the class teacher or the principal. */
  concern: boolean;
  students: { id: number; name: string; class_name: string; now?: Record<string, string> }[];
  now: Record<string, string>; staff_details: Record<string, string>; student_details: Record<string, string>;
  marks: Record<string, Record<string, string>>; documents: Record<string, string>; certificates: string[]; days_back: number;
}

const URL_ = "/api/v1/inbox/";
/** Heard by the badge, so it is right as soon as something is settled. */
export const INBOX_CHANGED = "eskoolia:inbox";
const changed = () => window.dispatchEvent(new Event(INBOX_CHANGED));

export const getInbox = (box: InboxBox) => apiRequestWithRefresh<{ results: InboxItem[]; others: InboxItem[] }>(`${URL_}?box=${box}`, { cache: "no-store" });
export const getInboxCount = () => apiRequestWithRefresh<{ total: number }>(`${URL_}count/`, { cache: "no-store", silent401: true });
export const getInboxForm = () => apiRequestWithRefresh<InboxForm>(`${URL_}requests/`, { cache: "no-store" });

/** The first sentence of a refusal, whatever shape the module answers in. */
async function refusal(response: Response) {
  const body: unknown = await response.json().catch(() => null);
  const dig = (value: unknown): string => typeof value === "string" ? value : Array.isArray(value) ? dig(value[0])
    : value && typeof value === "object" ? dig((value as Record<string, unknown>).detail ?? (value as Record<string, unknown>).message ?? Object.values(value)[0]) : "";
  return new Error(dig(body) || "This could not be done. Please try again.");
}

async function send(url: string, init: RequestInit) {
  const response = await apiRequestWithRefreshResponse(url.startsWith("/") ? url : url.replace(API_BASE_URL, ""), init);
  if (!response.ok) throw await refusal(response);
  changed();
}

export const settle = (action: InboxAction, note: string, to?: number) => send(action.url, {
  method: action.method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...action.body, [action.note_field]: note, ...(to ? { to } : {}) }),
});
export const takeBack = (url: string) => send(url, { method: "DELETE" });
export const sendRequest = (data: FormData) => send(`${URL_}requests/`, { method: "POST", body: data });
export const sendConcern = (data: FormData) => send(`${URL_}concerns/`, { method: "POST", body: data });
