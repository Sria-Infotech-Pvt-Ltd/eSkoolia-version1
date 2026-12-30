import { useEffect, useSyncExternalStore } from "react";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { FLAT_INDEX, flattenModules } from "@/lib/routes";
import { TEACHER_FLAT_INDEX } from "@/lib/teacher-routes";
import { PARENT_MODULES } from "@/lib/parent-routes";

/**
 * A person's sticky notes. The server is the only place they are kept; this list is what the page shows
 * and what still has to be sent. Typing is sent after a short pause, a failed save is tried again until it
 * goes through, and nothing typed is replaced by an older answer.
 */
export const NOTE_COLORS = ["yellow", "pink", "green", "blue", "purple"] as const;
export type NoteColor = (typeof NOTE_COLORS)[number];
export const NOTE_LABELS: Record<NoteColor, string> = {
  yellow: "Reminder", pink: "Urgent", green: "Done / FYI", blue: "Follow-up", purple: "Idea",
};
export const noteLook = (color: NoteColor) => {
  const c = NOTE_COLORS.includes(color) ? color : "yellow";
  return { bg: `var(--note-${c}-bg)`, line: `var(--note-${c}-line)`, text: `var(--note-${c}-text)` };
};

interface Fields {
  route: string;
  color: NoteColor;
  text: string;
  position_x: number;
  position_y: number;
  width: number;
  height: number;
  pinned: boolean;
  archived: boolean;
}
interface ServerNote extends Fields {
  id: number;
  updated_at: string;
  author_initials?: string;
}
export interface Note extends Fields {
  /** Stays the same from the first letter typed, also once the server has given the note its number. */
  key: string;
  id: number | null;
  updated_at: string;
  author_initials?: string;
  state: "saved" | "saving" | "failed";
}

const PATH = "/api/notes/";
const TYPING_PAUSE = 600;
const RETRY = [3_000, 10_000, 30_000];

interface Job { patch: Partial<Fields>; timer?: ReturnType<typeof setTimeout>; busy: boolean; tries: number; gone: boolean }
interface Shelf { notes: Note[]; ready: boolean; failed: boolean }

let shelf: Shelf = { notes: [], ready: false, failed: false };
const jobs = new Map<string, Job>();
const listeners = new Set<() => void>();
let loading: Promise<void> | null = null;
let counter = 0;

const publish = (next: Partial<Shelf>) => { shelf = { ...shelf, ...next }; listeners.forEach((l) => l()); };
const put = (key: string, patch: Partial<Note>) =>
  publish({ notes: shelf.notes.map((n) => (n.key === key ? { ...n, ...patch } : n)) });
const find = (key: string) => shelf.notes.find((n) => n.key === key);
const send = <T>(path: string, method: string, body?: unknown, keepalive = false) =>
  apiRequestWithRefresh<T>(path, { method, body: body ? JSON.stringify(body) : undefined, silent401: true, keepalive });

function jobFor(key: string): Job {
  let job = jobs.get(key);
  if (!job) jobs.set(key, (job = { patch: {}, busy: false, tries: 0, gone: false }));
  return job;
}

async function save(key: string, leaving = false): Promise<void> {
  const job = jobs.get(key);
  const note = find(key);
  if (!job || job.busy) return;
  clearTimeout(job.timer);
  if (job.gone) {
    // Deleted before the server knew it: there is nothing to delete there.
    if (!note && !Object.keys(job.patch).length) jobs.delete(key);
    return;
  }
  if (!note || (note.id !== null && !Object.keys(job.patch).length)) return;
  const patch = job.patch;
  job.patch = {};
  job.busy = true;
  put(key, { state: "saving" });
  try {
    const { route, color, text, position_x, position_y, width, height, pinned, archived } = note;
    const answer = note.id === null
      ? await send<ServerNote>(PATH, "POST", { route, color, text, position_x, position_y, width, height, pinned, archived }, leaving)
      : await send<ServerNote>(`${PATH}${note.id}/`, "PATCH", patch, leaving);
    job.busy = false;
    job.tries = 0;
    if (job.gone) { await send(`${PATH}${answer.id}/`, "DELETE").catch(() => undefined); jobs.delete(key); return; }
    // Only what the server decides is taken from its answer: the person may have typed on meanwhile.
    put(key, { id: answer.id, updated_at: answer.updated_at, author_initials: answer.author_initials, state: Object.keys(job.patch).length ? "saving" : "saved" });
    if (Object.keys(job.patch).length) void save(key);
  } catch (error) {
    job.busy = false;
    if ((error as { status?: number }).status === 404) {
      // Deleted on another device.
      jobs.delete(key);
      publish({ notes: shelf.notes.filter((n) => n.key !== key) });
      return;
    }
    job.patch = { ...patch, ...job.patch };
    put(key, { state: "failed" });
    job.timer = setTimeout(() => void save(key), RETRY[Math.min(job.tries++, RETRY.length - 1)]);
  }
}

/** Sends everything still waiting, for example when the page is left. */
export async function saveNotesNow(leaving = false): Promise<void> {
  await Promise.all([...jobs.keys()].map((key) => save(key, leaving)));
}

export function loadNotes(): Promise<void> {
  loading ??= send<ServerNote[]>(`${PATH}?archived=all`, "GET")
    .then((rows) => {
      const known = new Map(shelf.notes.filter((n) => n.id !== null).map((n) => [n.id, n]));
      const waiting = (n: Note) => { const job = jobs.get(n.key); return !!job && (job.busy || Object.keys(job.patch).length > 0); };
      const fresh = rows
        .filter((row) => ![...jobs.entries()].some(([key, job]) => job.gone && key === `n${row.id}`))
        .map((row): Note => {
          const mine = known.get(row.id);
          return mine && waiting(mine) ? mine : { ...row, key: mine?.key ?? `n${row.id}`, state: "saved" };
        });
      publish({ notes: [...shelf.notes.filter((n) => n.id === null), ...fresh], ready: true, failed: false });
    })
    .catch(() => publish({ failed: true }))
    .finally(() => { loading = null; });
  return loading;
}

export function addNote(route: string, color: NoteColor, place: { x: number; y: number }): string {
  const key = `new${++counter}`;
  const note: Note = {
    key, id: null, route, color, text: "", position_x: Math.round(place.x), position_y: Math.round(place.y),
    width: 240, height: 160, pinned: false, archived: false, updated_at: new Date().toISOString(), state: "saving",
  };
  jobFor(key);
  publish({ notes: [note, ...shelf.notes] });
  void save(key);
  return key;
}

export function changeNote(key: string, patch: Partial<Fields>): void {
  if (!find(key)) return;
  const job = jobFor(key);
  Object.assign(job.patch, patch);
  put(key, { ...patch, updated_at: new Date().toISOString(), state: "saving" });
  clearTimeout(job.timer);
  if ("text" in patch) job.timer = setTimeout(() => void save(key), TYPING_PAUSE);
  else void save(key);
}

/** Deletes for good. The note comes back when the server could not be reached, so nobody thinks it is gone. */
export async function deleteNote(key: string): Promise<void> {
  const note = find(key);
  if (!note) return;
  const job = jobFor(key);
  clearTimeout(job.timer);
  job.gone = true;
  publish({ notes: shelf.notes.filter((n) => n.key !== key) });
  if (note.id === null) { if (!job.busy) jobs.delete(key); return; }
  try {
    await send(`${PATH}${note.id}/`, "DELETE");
  } catch (error) {
    if ((error as { status?: number }).status !== 404) {
      job.gone = false;
      publish({ notes: [{ ...note, state: "failed" }, ...shelf.notes] });
      return;
    }
  }
  jobs.delete(key);
}

/** Notes that the former version kept only in this browser are sent to the server once, then removed here. */
export async function bringOldNotes(): Promise<void> {
  const keys = Object.keys(localStorage).filter((k) => k.startsWith("eskoolia_notes_"));
  for (const storageKey of keys) {
    try {
      const rows = JSON.parse(localStorage.getItem(storageKey) || "[]") as (Partial<Fields> & { id?: unknown })[];
      for (const row of Array.isArray(rows) ? rows : []) {
        const onServer = typeof row.id === "number";
        if (onServer || !row.text?.trim() || !row.route?.startsWith("/")) continue;
        await send(PATH, "POST", {
          route: row.route, color: NOTE_COLORS.includes(row.color as NoteColor) ? row.color : "yellow", text: row.text.slice(0, 5000),
          position_x: Math.round(row.position_x ?? 80), position_y: Math.round(row.position_y ?? 120), pinned: !!row.pinned,
        });
      }
      localStorage.removeItem(storageKey);
    } catch (error) {
      // Unreadable: nothing to keep. Not reachable: left here for the next time.
      if (error instanceof SyntaxError) localStorage.removeItem(storageKey); else return;
    }
  }
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const read = () => shelf;
const nothing: Shelf = { notes: [], ready: false, failed: false };

export function useNotes(): Shelf {
  const now = useSyncExternalStore(subscribe, read, () => nothing);
  useEffect(() => { if (!shelf.ready) void bringOldNotes().then(loadNotes); }, []);
  return now;
}

/** Opens the window with all notes, from anywhere. */
export const OPEN_ALL_NOTES = "eskoolia:open-all-notes";

const PAGES = [...FLAT_INDEX, ...TEACHER_FLAT_INDEX, ...flattenModules(PARENT_MODULES)];

/** Where a teacher's notes about one student are kept; opening it opens that student. */
export const studentNotesRoute = (studentId: number) => `/teacher/classes?student=${studentId}`;

/** The name a page has in the menu; for a page without one, its address in words. */
export function pageName(route: string): string {
  const [path, query] = route.split("?");
  const known = PAGES.filter((page) => page.path === path).at(-1);
  if (known) return query?.startsWith("student=") ? `${known.label} › Student` : known.label;
  const words = path.split("/").filter((part) => part && !/^\d+$/.test(part)).slice(-2);
  return words.map((w) => w.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase())).join(" › ") || "Home";
}

/** Only for tests: forgets everything. */
export function resetNotes(): void {
  jobs.forEach((job) => clearTimeout(job.timer));
  jobs.clear();
  loading = null;
  shelf = { notes: [], ready: false, failed: false };
}
