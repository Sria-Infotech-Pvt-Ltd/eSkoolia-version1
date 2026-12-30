/** Conversations between teachers and parents. Both portals have the same endpoints under their own address. */
import { apiRequestWithRefresh } from "@/lib/api-auth";

export type Portal = "teacher" | "parent";

export interface MessageStudent { id: number; name: string; class_name: string }

export interface ConversationLine {
  id: number;
  name: string;
  role: string;
  students: MessageStudent[];
  unread: number;
  last: { body: string; from_me: boolean; created_at: string; is_read: boolean };
}

/** Someone to write to. `user_id` is null when the parent has no login yet. */
export interface MessagePerson { user_id: number | null; name: string; role: string; phone: string; student: MessageStudent }

export interface ChatMessage { id: number; from_me: boolean; subject: string; body: string; created_at: string; is_read: boolean; read_at: string | null; about: string }

export interface Thread {
  person: { id: number; name: string; role: string; phone: string; students: MessageStudent[]; can_write: boolean };
  has_more: boolean;
  messages: ChatMessage[];
}

const get = <T>(portal: Portal, path: string) => apiRequestWithRefresh<T>(`/api/v1/${portal}/messages/${path}`, { cache: "no-store", silent401: true });
const post = <T>(portal: Portal, path: string, body: object, silent401 = false) => apiRequestWithRefresh<T>(`/api/v1/${portal}/messages/${path}`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), silent401,
});

export const fetchConversations = (portal: Portal) => get<{ results: ConversationLine[]; unread: number }>(portal, "");
export const fetchPeople = (portal: Portal) => get<{ results: MessagePerson[] }>(portal, "people/").then((answer) => answer.results);
export const fetchThread = (portal: Portal, userId: number, before?: number) => get<Thread>(portal, `${userId}/${before ? `?before=${before}` : ""}`);
export const sendMessage = (portal: Portal, userId: number, body: string, studentId?: number) => post<ChatMessage>(portal, `${userId}/`, { body, student_id: studentId });
export const markRead = (portal: Portal, userId: number) => post<{ read: number }>(portal, `${userId}/read/`, {}, true);

/** Newer answers from the server over what is already on the screen, in order and without doubles. */
export function mergeMessages(shown: ChatMessage[], fresh: ChatMessage[]): ChatMessage[] {
  const all = new Map(shown.map((message) => [message.id, message]));
  for (const message of fresh) all.set(message.id, message);
  return [...all.values()].sort((a, b) => a.id - b.id);
}

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** "Today", "Yesterday" or the date, for the line between two days. */
export function dayName(iso: string, now = new Date()) {
  const date = new Date(iso);
  if (sameDay(date, now)) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, yesterday)) return "Yesterday";
  return date.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });

/** For the list: the time today, else the day. */
export const whenShort = (iso: string, now = new Date()) => {
  const name = dayName(iso, now);
  return name === "Today" ? timeOf(iso) : name.replace(/^\w+, /, "");
};
