import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AcademicCalendar } from "@/components/calendar/AcademicCalendar";
import { UpcomingEvents, howSoon } from "@/components/calendar/UpcomingEvents";
import { calendarFile } from "@/lib/api/calendar";
import { toLocalISODate } from "@/lib/local-date";
import { TextEncoder } from "util";

Object.assign(globalThis, { TextEncoder });

const api = jest.fn();
jest.mock("@/lib/api-auth", () => ({ apiRequestWithRefresh: (...args: unknown[]) => api(...args) }));
let allowed = true;
jest.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ can: () => allowed }) }));

const today = toLocalISODate();
const event = { id: 7, date: today, end_date: today, title: "Sports Day", kind: "event", detail: "Bring shoes", category: "Sports", no_school: false };
const fee = { date: today, end_date: today, title: "Fee due", kind: "fee", detail: "Tuition" };

beforeEach(() => {
  allowed = true;
  api.mockReset();
  api.mockImplementation((url: string, options?: { method?: string }) => {
    if (options?.method) return Promise.resolve({ message: "\"Olympiad\" added." });
    if (url.includes("academic-calendar")) return Promise.resolve([event, fee]);
    if (url.includes("categories")) return Promise.resolve(["Olympiad"]);
    if (url.includes("classes")) return Promise.resolve({ results: [{ id: 3, name: "Grade 5" }] });
    return Promise.resolve({ ...event, name: "Sports Day", holiday_type: "school", is_day_off: false, classes: [3], description: "", audience: "all", remind_days: 0 });
  });
});

test("a kind can be hidden and shown again, and everything ahead can be listed", async () => {
  render(<AcademicCalendar childId={1} childName="Asha" />);
  await screen.findAllByText("Sports Day");
  fireEvent.click(screen.getByRole("button", { name: "School event" }));
  expect(screen.queryByText("Sports Day")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "School event" }));
  expect(screen.getAllByText("Sports Day").length).toBeGreaterThan(0);
  await act(async () => { fireEvent.click(screen.getByText("Show everything ahead")); });
  expect(api.mock.calls.at(-1)?.[0]).toContain(`from=${today}`);
  // A parent reads the calendar, even one who also works at the school.
  expect(screen.queryByText("Add event")).toBeNull();
  expect(screen.queryByLabelText("Change Sports Day")).toBeNull();
});

test("the office adds an event for chosen classes and tells the parents", async () => {
  render(<AcademicCalendar />);
  await screen.findAllByText("Sports Day");
  fireEvent.click(screen.getByText("Add event"));
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Olympiad" } });
  fireEvent.click(await screen.findByRole("button", { name: "Grade 5" }));
  fireEvent.click(screen.getByLabelText("In the app"));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });
  const [url, options] = api.mock.calls.find(([, o]) => o?.method === "POST") as [string, { body: string }];
  expect(url).toBe("/api/v1/core/holidays/");
  expect(JSON.parse(options.body)).toMatchObject({ name: "Olympiad", date: today, is_day_off: false, holiday_type: "school", classes: [3], tell: ["push"], end_date: null, start_time: null });
  expect(await screen.findByRole("status")).toHaveTextContent("The message is on its way.");
});

test("a refusal is shown in words and nothing typed is lost", async () => {
  api.mockImplementation((_url: string, options?: { method?: string }) =>
    options?.method ? Promise.reject(new Error(JSON.stringify({ errors: { name: ["\"Trip\" is already in the calendar."] } }))) : Promise.resolve([]));
  render(<AcademicCalendar />);
  fireEvent.click(await screen.findByText("Add event"));
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Trip" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });
  expect(await screen.findByRole("alert")).toHaveTextContent("already in the calendar");
  expect(screen.getByLabelText("Name")).toHaveValue("Trip");
});

test("someone without the permission cannot add, and an entry opens with its values", async () => {
  allowed = false;
  const { unmount } = render(<AcademicCalendar />);
  await screen.findAllByText("Sports Day");
  expect(screen.queryByText("Add event")).toBeNull();
  unmount();
  allowed = true;
  render(<AcademicCalendar />);
  const pencil = await screen.findByLabelText("Change Sports Day");
  await act(async () => { fireEvent.click(pencil); });
  await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("Sports Day"));
  expect(screen.getByRole("button", { name: "Grade 5" })).toHaveAttribute("aria-pressed", "true");
});

test("the file for a phone has whole days, safe text and short lines", () => {
  const text = calendarFile([{ date: "2026-12-30", end_date: "2026-12-31", title: "Fair; day, one", kind: "event", detail: "బతుకమ్మ ".repeat(12) }], "School");
  expect(text).toContain("DTSTART;VALUE=DATE:20261230\r\nDTEND;VALUE=DATE:20270101");
  expect(text).toContain("SUMMARY:Fair\\; day\\, one");
  text.split("\r\n").forEach((line) => expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75));
});

test("the home page says how soon", async () => {
  expect([howSoon("2026-12-30", "2026-12-30"), howSoon("2026-12-31", "2026-12-30"), howSoon("2027-01-04", "2026-12-30"), howSoon("2026-12-28", "2026-12-30")]).toEqual(["Today", "Tomorrow", "In 5 days", "Now"]);
  render(<UpcomingEvents href="/parent/calendar" childId={4} />);
  expect(await screen.findByText("Sports Day")).toBeInTheDocument();
  expect(api.mock.calls[0][0]).toContain("child_id=4");
});
