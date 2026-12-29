/** Editing a student must never change an agreed fee by accident. */
import { createRef, useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import StudentFeesStep, { EMPTY_FEE_PLAN, type StudentFeesStepHandle } from "@/components/students/StudentFeesStep";

jest.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ me: { id: 1 }, can: () => true }) }));
jest.mock("@/lib/fees-api", () => ({
  listData: (x: unknown) => x,
  feesApi: {
    listGroups: async () => [{ id: 1, name: "Day Scholar", academic_year: 5 }, { id: 2, name: "Hosteller", academic_year: 5 }],
    listTypes: async () => [
      { id: 10, name: "Tuition Fee", fees_group: 1, amount: "40000.00", academic_year: 5 },
      { id: 11, name: "Lab Fee", fees_group: 1, amount: "1000.00", academic_year: 5 },
      { id: 20, name: "Hostel Fee", fees_group: 2, amount: "90000.00", academic_year: 5 },
    ],
    listSchedules: async () => [],
    listConcessionRules: async () => [{ id: 7, name: "Sibling", discount_percentage: "10.00" }],
  },
}));

const saved = [{ id: 99, academic_year: 5, student: 3, fees_type: 10, due_date: "2026-06-01", amount: "38000.00", discount_amount: "500.55", concession_amount: "2000.00", status: "partial" as const }];

function open(existing: typeof saved | [], edit: boolean) {
  const ref = createRef<StudentFeesStepHandle>();
  const Host = () => {
    const [plan, setPlan] = useState(EMPTY_FEE_PLAN);
    return <StudentFeesStep ref={ref} academicYearId="5" classId="1" studentDisplayName="Meera" admissionNo="1" isDraft={!edit}
      value={plan} onChange={setPlan} showToast={() => {}} existingAssignments={existing} />;
  };
  render(<Host />);
  return ref;
}

test("saving a student without touching the fees sends exactly what is already saved", async () => {
  const ref = open(saved, true);
  await screen.findByText("Tuition Fee");
  expect(ref.current!.getAssignmentPayloads()).toEqual([
    { id: 99, fees_type: 10, due_date: "2026-06-01", amount: "38000.00", discount_amount: "500.55", concession_amount: "2000.00", reason: "Amount overridden from ₹40,000 to ₹38,000 at enrollment." },
  ]);
  expect(ref.current!.problem()).toBe("");
  expect(ref.current!.feesToRemove()).toEqual([]);
});

test("a fee split into terms is shown as one total and left alone", async () => {
  const ref = open([saved[0]!, { ...saved[0]!, id: 100, due_date: "2026-10-01" }], true);
  await screen.findByText(/Split into 2 terms/);
  expect(screen.getAllByText("₹70,998.9").length).toBeGreaterThan(0);
  expect(ref.current!.getAssignmentPayloads()).toEqual([]);
});

test("a student with no fees is not charged by an edit", async () => {
  const ref = open([], true);
  await screen.findByText("Hosteller");
  expect(ref.current!.getAssignmentPayloads()).toEqual([]);
});

test("choosing another group takes off the old group's fees", async () => {
  const ref = open(saved, true);
  await screen.findByText("Tuition Fee");
  fireEvent.click(screen.getByText("Hosteller"));
  await screen.findByText("Hostel Fee");
  expect(ref.current!.getAssignmentPayloads().map((p) => p.fees_type)).toEqual([20]);
  expect(ref.current!.feesToRemove().map((a) => a.id)).toEqual([99]);
});

test("a new student gets the group, and a special offer needs a reason", async () => {
  const ref = open([], false);
  await screen.findByText("Tuition Fee");
  await waitFor(() => expect(ref.current!.getAssignmentPayloads()).toHaveLength(2));
  fireEvent.click(screen.getAllByText("+ Add special offer %")[0]!);
  fireEvent.change(screen.getByPlaceholderText("Offer %"), { target: { value: "5" } });
  expect(ref.current!.problem()).toMatch(/Tuition Fee: enter the reason/);
  fireEvent.change(screen.getByLabelText("Reason for changing Tuition Fee"), { target: { value: "Staff child" } });
  await act(async () => {});
  expect(ref.current!.problem()).toBe("");
  expect(ref.current!.getAssignmentPayloads()[0]).toMatchObject({ amount: "40000.00", concession_amount: "2000.00" });
  fireEvent.change(screen.getByPlaceholderText("Offer %"), { target: { value: "105" } });
  expect(ref.current!.problem()).toMatch(/between 0 and 100/);
});
