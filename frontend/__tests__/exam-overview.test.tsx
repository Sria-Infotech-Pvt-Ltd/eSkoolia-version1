/** The class overview of an exam, the roll call and the exam days, as the pages show them. */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AttendanceByClass, MarksByClass, ResultsByClass } from "@/components/exams/ExamClassOverview";
import { ExamTimetable } from "@/components/teacher/ExamTimetable";
import { ExamClass } from "@/components/teacher/ExamClass";
import { daysUntil, formatHour } from "@/lib/exam-days";
import type { ExamPaperOverview, ExamSectionOverview } from "@/types/exams";

const api = jest.fn();
jest.mock("@/lib/api-auth", () => ({
  apiRequestWithRefresh: (...args: unknown[]) => api(...args),
  apiRequestWithRefreshResponse: async (...args: unknown[]) => { const body = await api(...args); return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }; },
}));

const paper = (more: Partial<ExamPaperOverview>): ExamPaperOverview => ({
  subject_id: 5, subject_name: "Telugu", class_id: 1, class_name: "Grade 3", section_id: 2, section_name: "A", teacher_id: 9, teacher_name: "Asha Rao",
  entered: 1, total: 3, status: "in_progress", handed_in: false, average: null, exam_date: "2026-12-01", start_time: "09:00", room: "101", held: true, called: 3, present: 2, students: 3, ...more,
});
const section = (more: Partial<ExamSectionOverview>): ExamSectionOverview => ({
  class_id: 1, class_name: "Grade 3", section_id: 2, section_name: "A", class_teacher: "Asha Rao", students: 3, students_ready: 1, subjects: 1, subjects_ready: 0,
  average: 57.5, average_before: null, pass_rate: 50, weakest: null, flags: 0, given_back: 0, signed_off: false, published: false, state: "marks", papers: [paper({})], ...more,
});
const sent = () => api.mock.calls.filter(([, options]) => options?.method === "POST").map(([url, options]) => [url, JSON.parse(options.body)]);
beforeEach(() => { api.mockReset(); });

test("an exam nobody called says so, and opens the roll call of that class", () => {
  const open = jest.fn();
  const waiting = paper({ called: 0, present: 0 });
  render(<AttendanceByClass sections={[section({ papers: [waiting, paper({ subject_id: 6, subject_name: "Art", held: false })] })]} onOpen={open} />);
  fireEvent.click(screen.getByText("Grade 3"));
  expect(screen.getByText("Not called")).toBeInTheDocument();
  expect(screen.queryByText("Art")).toBeNull(); // its day has not come
  fireEvent.click(screen.getByRole("button", { name: "Roll call: Telugu, Grade 3-A" }));
  expect(open).toHaveBeenCalledWith(waiting);
});

test("a teacher is reminded of one subject, and the page says who was told", async () => {
  api.mockResolvedValue({ reminded: ["Asha Rao"], without_teacher: [], closed: false });
  render(<MarksByClass examId={7} sections={[section({})]} canRemind onOpen={jest.fn()} />);
  fireEvent.click(screen.getByText("Grade 3"));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Remind Asha Rao: Telugu, Grade 3-A" })); });
  expect(sent()).toEqual([["/api/v1/exams/exam-marks/overview/", { exam: 7, class_id: 1, section: 2, subject: 5 }]]);
  expect(screen.getByRole("status")).toHaveTextContent("Reminder sent to Asha Rao.");
});

test("nobody without the right sees the reminder buttons", () => {
  render(<MarksByClass examId={7} sections={[section({})]} canRemind={false} onOpen={jest.fn()} />);
  fireEvent.click(screen.getByText("Grade 3"));
  expect(screen.queryByRole("button", { name: /Remind/ })).toBeNull();
});

test("results show each class's state", () => {
  render(<ResultsByClass sections={[section({}), section({ section_id: 3, section_name: "B", state: "published" })]} chosen="1-2" onOpen={jest.fn()} />);
  expect(screen.getByText("Marks missing")).toBeInTheDocument();
  expect(screen.getByText("1/2 published")).toBeInTheDocument();
});

test("a teacher takes the roll call and only what was called is saved", async () => {
  const slot = { id: 4, exam_id: 7, exam: "Unit Test", date: "2026-12-30", start_time: "09:00", end_time: "11:00", class_name: "Grade 3", section_name: "A", subject: "Telugu", room: "101", invigilator: "", my_duty: true, my_subject: false, can_call: true };
  api.mockImplementation(async (url: string, options?: { method?: string }) => {
    if (options?.method === "POST") return { saved: 2, present: 1 };
    if (url.includes("exam-timetable")) return { today: "2026-12-30", rows: [slot] };
    return { id: 4, handed_in: false, students: [{ id: 11, name: "Asha", roll_no: "1", called: "" }, { id: 12, name: "Ravi", roll_no: "2", called: "" }] };
  });
  render(<ExamTimetable />);
  fireEvent.click(await screen.findByRole("button", { name: "Roll call: Telugu, Grade 3-A" }));
  expect(await screen.findByRole("button", { name: "Save roll call" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Asha: absent" }));
  fireEvent.click(screen.getByRole("button", { name: "Mark the rest present" }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save roll call" })); });
  expect(sent()).toEqual([["/api/v1/teacher/exam-roll-call/4/", { called: { 11: "A", 12: "P" } }]]);
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 present, 1 absent"));
});

test("suggested words never replace what the teacher wrote", async () => {
  const row = (id: number, name: string, more: object) => ({ student_id: id, roll_no: String(id), admission_no: "", name, cells: {}, percent: 80, grade: "A", overall: "", improvement: "", ...more });
  const rows = [row(11, "Asha", { overall: "My own words" }), row(12, "Ravi", {})];
  api.mockImplementation(async (url: string, options?: { method?: string }) => {
    if (options?.method === "POST") return { saved: 1 };
    if (!url.includes("exam_id")) return { exams: [{ id: 7, title: "Unit Test" }], classes: [{ class_id: 1, section_id: 2, name: "Grade 3-A" }] };
    return { section: section({}), papers: [], grades: [], top: [], asks: { overall: true, improvement: false }, rows: url.includes("suggest=1") ? rows.map((one) => ({ ...one, suggested_overall: "From the marks", suggested_improvement: "" })) : rows };
  });
  render(<ExamClass />);
  await screen.findByDisplayValue("My own words");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Write the empty ones" })); });
  expect(screen.getByLabelText("Overall performance: Asha")).toHaveValue("My own words");
  expect(screen.getByLabelText("Overall performance: Ravi")).toHaveValue("From the marks");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save (1)" })); });
  expect(sent()[0][1].comments).toEqual([{ student: 12, overall: "From the marks", improvement: "" }]);
});

test("days are counted on the calendar and hours are read as people say them", () => {
  expect(daysUntil("2027-01-02", new Date(2026, 11, 30, 23, 50))).toBe(3);
  expect([formatHour("00:15"), formatHour("12:00"), formatHour("14:30")]).toEqual(["12:15 am", "12:00 pm", "2:30 pm"]);
});
