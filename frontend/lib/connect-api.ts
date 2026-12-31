/** Messages between a school's admin accounts and eSkoolia. Both sides use the same answers, each at its own address. */
import { apiRequestWithRefresh } from "@/lib/api-auth";

export type ConnectSide = "school" | "platform";
export type ThreadStatus = "open" | "closed";

export interface ConnectThread {
  id: number;
  subject: string;
  category: string;
  category_label: string;
  status: ThreadStatus;
  created_at: string;
  last_at: string;
  invoice: { id: string; number: string } | null;
  /** Only for the super user. */
  school_name?: string;
  tenant_id?: string;
}
export interface ConnectLine extends ConnectThread { unread: number; last: { body: string; from_me: boolean } }
export interface ConnectMessage { id: number; from_me: boolean; name: string; body: string; created_at: string; is_read: boolean; read_at: string | null }
export interface OpenThread extends ConnectThread { messages: ConnectMessage[] }
export interface ConnectList { results: ConnectLine[]; unread: number; categories: { value: string; label: string }[] }
export interface NewThread { subject: string; category: string; body: string; invoice_id?: string; tenant_id?: string }

const BASE: Record<ConnectSide, string> = { school: "/api/v1/tenancy/connect/", platform: "/api/super-admin/support/" };
const get = <T>(side: ConnectSide, path = "") => apiRequestWithRefresh<T>(`${BASE[side]}${path}`, { cache: "no-store", silent401: true });
const send = <T>(side: ConnectSide, path: string, method: "POST" | "PATCH", body: object, silent401 = false) =>
  apiRequestWithRefresh<T>(`${BASE[side]}${path}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), silent401 });

export const fetchThreads = (side: ConnectSide, search = "") => get<ConnectList>(side, search ? `?search=${encodeURIComponent(search)}` : "");
export const fetchOne = (side: ConnectSide, id: number) => get<OpenThread>(side, `${id}/`);
export const fetchUnread = (side: ConnectSide) => get<{ unread: number }>(side, "unread/").then((answer) => answer.unread);
export const startThread = (side: ConnectSide, body: NewThread) => send<ConnectThread>(side, "", "POST", body);
export const answerThread = (side: ConnectSide, id: number, body: string) => send<ConnectMessage>(side, `${id}/`, "POST", { body });
export const setThreadStatus = (side: ConnectSide, id: number, status: ThreadStatus) => send<ConnectThread>(side, `${id}/`, "PATCH", { status });
export const markThreadRead = (side: ConnectSide, id: number) => send<{ read: number }>(side, `${id}/read/`, "POST", {}, true);

/** The page tells the menu that something was read, so its number goes down at once. */
export const CONNECT_READ = "eskoolia:connect-read";
