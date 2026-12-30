import { act, fireEvent, render, screen } from "@testing-library/react";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { addNote, changeNote, deleteNote, loadNotes, pageName, resetNotes, saveNotesNow, useNotes } from "@/lib/notes";
import { PageNotesPanel } from "@/components/notes/PageNotesPanel";
import { NoteTrigger } from "@/components/notes/NoteTrigger";
import { placeOnScreen } from "@/components/notes/StickyNoteCard";

jest.mock("@/lib/api-auth", () => ({ apiRequestWithRefresh: jest.fn() }));
let pathname = "/exams";
jest.mock("next/navigation", () => ({ usePathname: () => pathname, useRouter: () => ({ push: jest.fn() }) }));

const api = apiRequestWithRefresh as jest.Mock;
type Row = Record<string, unknown> & { id: number };
/** A small stand-in for the server's list of notes. */
let rows: Row[];
let down: boolean;
beforeEach(() => {
  jest.useFakeTimers();
  rows = []; down = false; pathname = "/exams"; localStorage.clear(); resetNotes(); api.mockReset();
  api.mockImplementation(async (path: string, { method, body }: { method: string; body?: string }) => {
    if (down) throw new Error("Failed to fetch");
    const id = Number(path.match(/notes\/(\d+)/)?.[1]);
    const data = body ? JSON.parse(body) : {};
    if (method === "GET") return rows.map((r) => ({ ...r }));
    if (method === "POST") { const row = { id: rows.length + 1, updated_at: "2026-12-30T10:00:00Z", archived: false, ...data }; rows.push(row); return row; }
    const row = rows.find((r) => r.id === id);
    if (!row) throw Object.assign(new Error("Not found"), { status: 404 });
    if (method === "DELETE") { rows = rows.filter((r) => r !== row); return undefined; }
    return Object.assign(row, data);
  });
});
afterEach(() => jest.useRealTimers());
const settle = (ms = 0) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

function List() { return <ul>{useNotes().notes.map((n) => <li key={n.key}>{`${n.text}|${n.state}`}</li>)}</ul>; }

test("a note is made, typed in straight away and saved whole, also when the page is left at once", async () => {
  render(<><NoteTrigger /><PageNotesPanel /></>);
  await settle();
  fireEvent.click(screen.getByLabelText(/Add sticky note/));
  fireEvent.click(screen.getByLabelText("New note: Urgent"));
  const box = screen.getByLabelText("Note");
  expect(box).toHaveFocus();
  fireEvent.change(box, { target: { value: "Call Ravi's mother" } });
  fireEvent(window, new Event("pagehide"));
  await settle();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ route: "/exams", color: "pink", text: "Call Ravi's mother" });
  expect(screen.getByLabelText("Note")).toBe(box);
});

test("notes are there again on coming back, only on their own page", async () => {
  rows = [{ id: 7, route: "/exams", color: "blue", text: "Print papers", position_x: 5000, position_y: 10, width: 240, height: 160, pinned: false, archived: false, updated_at: "2026-12-29T10:00:00Z" }];
  const view = render(<PageNotesPanel />);
  await settle();
  expect(screen.getByLabelText("Note")).toHaveValue("Print papers");
  pathname = "/fees"; view.rerender(<PageNotesPanel />);
  expect(screen.queryByLabelText("Note")).toBeNull();
  pathname = "/exams"; view.rerender(<PageNotesPanel />);
  expect(screen.getByLabelText("Note")).toBeInTheDocument();
});

test("without a connection nothing typed is lost: it is tried again until it is saved", async () => {
  render(<List />);
  await settle();
  down = true;
  let key = "";
  act(() => { key = addNote("/exams", "yellow", { x: 80, y: 120 }); changeNote(key, { text: "One" }); });
  await settle(700);
  expect(screen.getByText("One|failed")).toBeInTheDocument();
  act(() => changeNote(key, { text: "One two" }));
  down = false;
  await settle(4000);
  expect(rows.map((r) => r.text)).toEqual(["One two"]);
  expect(screen.getByText("One two|saved")).toBeInTheDocument();
});

test("a refresh does not put an older text over what is being typed", async () => {
  rows = [{ id: 1, route: "/exams", color: "yellow", text: "Old", position_x: 0, position_y: 0, width: 240, height: 160, pinned: false, archived: false, updated_at: "2026-12-29T10:00:00Z" }];
  render(<List />);
  await settle();
  act(() => changeNote("n1", { text: "New" }));
  await act(async () => { await loadNotes(); });
  expect(screen.getByText("New|saving")).toBeInTheDocument();
  await act(async () => { await saveNotesNow(); });
  await settle();
  expect(rows[0].text).toBe("New");
});

test("the cross puts a note away, it can be brought back, and deleting asks first", async () => {
  rows = [{ id: 1, route: "/exams", color: "yellow", text: "Keep me", position_x: 0, position_y: 0, width: 240, height: 160, pinned: false, archived: false, updated_at: "2026-12-29T10:00:00Z" }];
  render(<><NoteTrigger /><PageNotesPanel /></>);
  await settle();
  fireEvent.click(screen.getByLabelText("Put this note away"));
  await settle();
  expect(rows[0].archived).toBe(true);
  expect(screen.queryByLabelText("Note")).toBeNull();
  fireEvent.keyDown(document, { code: "KeyN", altKey: true, shiftKey: true });
  fireEvent.click(screen.getByRole("button", { name: "Archived" }));
  fireEvent.click(screen.getByLabelText("Bring back to its page"));
  await settle();
  expect(rows[0].archived).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Archived" }));
  fireEvent.click(screen.getByLabelText("Delete for good"));
  expect(rows).toHaveLength(1);
  fireEvent.click(screen.getByText("Delete?"));
  await settle();
  expect(rows).toHaveLength(0);
});

test("a note that could not be deleted comes back; one deleted while it was being made is gone on the server too", async () => {
  rows = [{ id: 1, route: "/a", color: "yellow", text: "Stay", position_x: 0, position_y: 0, width: 240, height: 160, pinned: false, archived: false, updated_at: "2026-12-29T10:00:00Z" }];
  render(<List />);
  await settle();
  down = true;
  await act(async () => { await deleteNote("n1"); });
  expect(screen.getByText("Stay|failed")).toBeInTheDocument();
  down = false;
  await act(async () => { const key = addNote("/a", "blue", { x: 1, y: 1 }); void deleteNote(key); });
  await settle();
  expect(rows.map((r) => r.text)).toEqual(["Stay"]);
});

test("notes the former version kept in the browser go to the server once", async () => {
  localStorage.setItem("eskoolia_notes__exams", JSON.stringify([
    { id: null, route: "/exams", color: "green", text: "Only here", position_x: 10.4, position_y: 20 }, { id: null, route: "/exams", text: "" },
  ]));
  render(<List />);
  await settle();
  expect(rows).toHaveLength(1);
  expect(screen.getByText("Only here|saved")).toBeInTheDocument();
  expect(localStorage.getItem("eskoolia_notes__exams")).toBeNull();
});

test("a note always fits the screen, and pages have readable names", () => {
  expect(placeOnScreen({ position_x: 1900, position_y: 900, width: 600, height: 700 }, { width: 375, height: 667 })).toEqual({ width: 359, height: 595, x: 8, y: 64 });
  expect(pageName("/")).toBe("Home");
  expect(pageName("/some-page/12/open")).toBe("Some page › Open");
});
