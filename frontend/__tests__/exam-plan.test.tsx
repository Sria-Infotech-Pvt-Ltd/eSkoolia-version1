import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ExamSetupPage from "@/app/(dashboard)/exams/setup/page";
import { ExamFocusProvider } from "@/contexts/ExamFocusContext";
import { addColumn, columnsOf, draftsOf, dropColumn, firstGap, markAll, marksInWords, renameColumn, setCell, subjectForAll, toggleSection, toSend, type ExamPlan } from "@/lib/exam-plan";

const written = [{ name: "Written", marks: "100" }];
const plan: ExamPlan = {
  exam: { id: 7, title: "Annual" }, token: "0-", has_marks: false, source: { id: 3, title: "Half Yearly" }, sources: [{ id: 3, title: "Half Yearly", year: "2026-2027" }],
  board: "CBSE", boards: [{ key: "CBSE", name: "CBSE", patterns: [[{ name: "Written", marks: "80" }, { name: "Internal", marks: "20" }]] }, { key: "IGCSE", name: "Cambridge", patterns: [[{ name: "Paper 1", marks: "40" }, { name: "Paper 2", marks: "80" }]] }],
  classes: [
    { id: 1, name: "Grade 1", sections: [{ id: 11, name: "A", students: 20 }, { id: 12, name: "B", students: 20 }], studied: [1, 2] },
    { id: 2, name: "Grade 2", sections: [{ id: 21, name: "A", students: 18 }], studied: [1, 2] },
    { id: 3, name: "Nursery", sections: [{ id: 31, name: "A", students: 9 }], studied: [1] },
  ],
  subjects: [{ id: 1, name: "English" }, { id: 2, name: "Maths" }, { id: 3, name: "Art" }],
  saved: [],
  suggested: [
    { class_id: 1, section_ids: [11, 12], sits: true, subjects: [{ subject_id: 1, parts: written }, { subject_id: 2, parts: written }] },
    { class_id: 2, section_ids: [21], sits: true, subjects: [{ subject_id: 1, parts: written }, { subject_id: 2, parts: written }] },
    { class_id: 3, section_ids: [31], sits: false, subjects: [{ subject_id: 1, parts: written }] },
  ],
};

const api = { save: jest.fn(), plan: jest.fn() };
jest.mock("@/hooks/useExamsApi", () => ({
  ...jest.requireActual("@/hooks/useExamsApi"),
  useExamTypes: () => mockTypes, useExamCommandCenterSummary: () => ({ data: null }),
  fetchExamPlan: (...args: unknown[]) => api.plan(...args), saveExamPlan: (...args: unknown[]) => api.save(...args), fetchConfiguredExams: () => Promise.resolve({ items: [] }),
}));
jest.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ can: () => true }) }));
const mockTypes = { data: { results: [{ id: 7, title: "Annual" }] }, refetch: jest.fn() };

describe("changing a plan", () => {
  const drafts = draftsOf(plan);

  test("one click marks every class that sits, or only the picked ones", () => {
    const parts = [{ name: "Theory", marks: "70" }, { name: "Practical", marks: "30" }];
    const all = markAll(drafts, [], null, parts);
    expect(all.map(marksInWords)).toEqual(["Theory 70 + Practical 30", "Theory 70 + Practical 30", "Written 100"]);
    expect(markAll(drafts, [2], 1, parts).map(marksInWords)).toEqual(["Written 100", "2 different ways", "Written 100"]);
  });

  test("a subject added to all classes takes the marks the class has", () => {
    const next = subjectForAll(drafts, [], 3, true);
    expect(next[0].subjects.at(-1)).toEqual({ subject_id: 3, parts: written });
    expect(next[2].subjects).toHaveLength(1);
    expect(subjectForAll(next, [], 3, false)[0].subjects).toHaveLength(2);
  });

  test("a section is never in two rows", () => {
    const split = [{ ...drafts[0], section_ids: [11] }, { ...drafts[0], key: "b", section_ids: [12] }];
    expect(toggleSection(split, "b", 11).map((one) => one.section_ids)).toEqual([[], [12, 11]]);
  });

  test("parts can be added, named, filled and removed", () => {
    let one = renameColumn(addColumn(drafts[0]), "New part", "Oral");
    expect(columnsOf(one)).toEqual(["Written", "Oral"]);
    expect(renameColumn(one, "Oral", "written")).toBe(one);
    one = setCell(one, 1, "Oral", "20");
    expect(toSend([one])[0].subjects.map((row) => row.parts.length)).toEqual([2, 1]); // an empty box is no part
    expect(columnsOf(dropColumn(one, "Oral"))).toEqual(["Written"]);
  });

  test("what is missing is named", () => {
    expect(firstGap(drafts, plan)).toBeNull();
    expect(firstGap(drafts.map((one) => ({ ...one, sits: false })), plan)?.text).toMatch("at least one class");
    expect(firstGap([setCell(drafts[0], 2, "Written", "")], plan)?.text).toBe("Maths, Grade 1: say what it is marked out of.");
  });

  test("a saved exam comes back as it was saved, the other classes without a tick", () => {
    const saved = draftsOf({ ...plan, saved: [{ class_id: 2, section_ids: [21], subjects: [{ subject_id: 1, parts: written }] }] });
    expect(saved.map((one) => [one.class_id, one.sits, one.subjects.length])).toEqual([[1, false, 2], [2, true, 1], [3, false, 1]]);
  });
});

describe("the page", () => {
  beforeEach(() => { window.localStorage.setItem("exam_focus_exam_type_id", "7"); api.plan.mockResolvedValue(plan); api.save.mockReset(); Element.prototype.scrollIntoView = jest.fn(); });
  const open = async () => { render(<ExamFocusProvider><ExamSetupPage /></ExamFocusProvider>); await screen.findByText("Classes that write it"); };

  test("a new exam is filled in and can be saved straight away", async () => {
    api.save.mockResolvedValue({ ...plan, saved: toSend(draftsOf(plan)), token: "1" });
    await open();
    expect(screen.getByText("Half Yearly", { selector: "b" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save for all 3 sections" }));
    await screen.findByText("Annual is set up.");
    expect(api.save).toHaveBeenCalledWith(7, "0-", toSend(draftsOf(plan)));
    expect(screen.getByRole("link", { name: /Make the timetable/ })).toHaveAttribute("href", "/exams/schedule");
  });

  test("one click changes all classes, another board changes only the picked one, and Undo takes it back", async () => {
    await open();
    const many = within(screen.getByRole("region", { name: "Change many classes at once" }));
    fireEvent.click(many.getByRole("button", { name: "Written 80 + Internal 20" }));
    fireEvent.click(many.getByRole("button", { name: "Grade 2" }));
    fireEvent.change(many.getByLabelText("Marks the way this board does"), { target: { value: "IGCSE" } });
    fireEvent.click(many.getByRole("button", { name: "Paper 1 40 + Paper 2 80" }));
    const list = within(screen.getByRole("region", { name: "Classes" }));
    expect(list.getByText(/Written 80 \+ Internal 20/)).toBeInTheDocument();
    expect(list.getByText(/Paper 1 40 \+ Paper 2 80/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(list.queryByText(/Paper 1 40/)).toBeNull();
  });

  test("a refusal keeps every change", async () => {
    const { ExamsApiError } = jest.requireActual("@/hooks/useExamsApi");
    api.save.mockRejectedValue(new ExamsApiError("Marks are already entered."));
    await open();
    fireEvent.click(screen.getByLabelText("Nursery sits this exam"));
    fireEvent.click(screen.getByRole("button", { name: "Save for all 4 sections" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Marks are already entered."));
    expect(screen.getByLabelText("Nursery sits this exam")).toBeChecked();
  });
});
