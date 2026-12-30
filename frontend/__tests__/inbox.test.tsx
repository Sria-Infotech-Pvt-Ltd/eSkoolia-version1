import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { InboxPage } from "@/components/inbox/Inbox";

const calls: { url: string; method: string; body: unknown }[] = [];
let refuse = false;
const leave = {
  key: "leave-1", group: "Leave", title: "Casual leave: 02/01/2027", who: "Asha Rao", detail: "Family function", since: "2026-12-29T09:00:00+05:30", state: "Waiting", tone: "wait",
  changes: [], file_url: "", link: "/hr/leave", answer: "", take_back: "",
  actions: [
    { label: "Approve", url: "/api/v1/hr/leave-requests/1/approve/", method: "POST", body: {}, note_field: "approval_note", needs_note: false, tone: "main", people: [] },
    { label: "Reject", url: "/api/v1/hr/leave-requests/1/reject/", method: "POST", body: {}, note_field: "approval_note", needs_note: true, tone: "danger", people: [] },
  ],
};
const phone = { ...leave, key: "request-4", group: "Student requests", title: "Change of details", link: "", actions: [], changes: [{ label: "Parent's mobile number", before: "6412000001", after: "6412000002" }] };
const mine = { ...phone, key: "request-9", title: "Certificate: Bonafide certificate", state: "Waiting, with the office", changes: [], take_back: "/api/v1/inbox/requests/9/" };
const form = {
  kinds: [{ value: "student_attendance", label: "Attendance correction" }, { value: "student_details", label: "Change of details" }], concern: true,
  students: [{ id: 5, name: "Diya Rao", class_name: "Grade 4 A", now: { city: "Hyderabad", guardian_phone: "6412000001" } }],
  now: {}, staff_details: {}, student_details: { city: "City", guardian_phone: "Parent's mobile number" }, marks: { student_attendance: { P: "Present", A: "Absent" } }, documents: {}, certificates: [], days_back: 60,
};
jest.mock("@/lib/api-auth", () => ({
  apiRequestWithRefresh: (url: string) => Promise.resolve(url.includes("requests/") ? form : url.includes("count") ? { total: 2 } : { results: url.includes("box=waiting") ? [leave, phone] : [mine], others: [] }),
  apiRequestWithRefreshResponse: (url: string, init: { method: string; body?: BodyInit }) => {
    calls.push({ url, method: init.method, body: init.body instanceof FormData ? Object.fromEntries(init.body.entries()) : init.body && JSON.parse(String(init.body)) });
    return Promise.resolve(refuse ? { ok: false, json: () => Promise.resolve({ detail: ["This has been decided already."] }) } : { ok: true });
  },
}));

beforeEach(() => { calls.length = 0; refuse = false; });

test("everything that waits is in one list, with what would change", async () => {
  render(<InboxPage />);
  expect(await screen.findByText("Casual leave: 02/01/2027")).toBeInTheDocument();
  expect(screen.getByText("6412000001").tagName).toBe("S");
  expect(screen.getByText("6412000002")).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: /Waiting for me/ })).toHaveTextContent("2");
});

test("yes takes one click, no needs a reason, and the reason goes out under the module's own name", async () => {
  render(<InboxPage />);
  const card = within(await screen.findByRole("article", { name: /Casual leave/ }));
  fireEvent.click(card.getByRole("button", { name: "Reject" }));
  expect(calls).toHaveLength(0);
  const send = card.getAllByRole("button", { name: "Reject" })[1];
  expect(send).toBeDisabled();
  fireEvent.change(card.getByLabelText("Your answer"), { target: { value: "Exams that week" } });
  fireEvent.click(send);
  await waitFor(() => expect(calls[0]).toEqual({ url: "/api/v1/hr/leave-requests/1/reject/", method: "POST", body: { approval_note: "Exams that week" } }));
  await waitFor(() => expect(card.getByRole("button", { name: "Approve" })).toBeEnabled()); // a second level may still have to answer
  fireEvent.click(card.getByRole("button", { name: "Approve" }));
  await waitFor(() => expect(calls[1]?.url).toMatch("approve"));
});

test("a refusal is shown on the card and nothing is lost", async () => {
  refuse = true;
  render(<InboxPage />);
  const card = within(await screen.findByRole("article", { name: /Casual leave/ }));
  fireEvent.click(card.getByRole("button", { name: "Approve" }));
  expect(await card.findByRole("alert")).toHaveTextContent("This has been decided already.");
  expect(card.getByRole("button", { name: "Approve" })).toBeEnabled();
});

test("a parent changes one detail: only that one is sent, and the request can be taken back", async () => {
  render(<InboxPage />);
  fireEvent.click(await screen.findByRole("button", { name: "New request" }));
  fireEvent.click(await screen.findByRole("button", { name: "Change of details" }));
  expect(screen.getByLabelText("City")).toHaveValue("Hyderabad");
  fireEvent.change(screen.getByLabelText("City"), { target: { value: "Warangal" } });
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "We moved" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(calls[0]?.body).toEqual({ student: "5", kind: "student_details", changes: JSON.stringify({ city: "Warangal" }), reason: "We moved" }));
  fireEvent.click(await screen.findByRole("button", { name: "Take it back" }));
  await waitFor(() => expect(calls[1]).toMatchObject({ url: "/api/v1/inbox/requests/9/", method: "DELETE" }));
});
