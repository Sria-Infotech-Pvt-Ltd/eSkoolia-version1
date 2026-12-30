/** Staff must see what each payment was for, in the list and on the receipt, without remembering it. */
import { fireEvent, render, screen, within } from "@testing-library/react";
import FeesCollectionPanel from "@/components/fees/FeesCollectionPanel";

const printed = jest.fn();
jest.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ me: { id: 1 }, can: () => true }) }));
jest.mock("@/lib/document-branding", () => ({
  ...jest.requireActual("@/lib/document-branding"),
  loadPrintBranding: async () => ({ headerImageDataUrl: null, school: { name: "AIRA School", address: "" }, academicYear: "2026-27" }),
  headerHtml: () => "", declarationHtml: () => "",
  openPrintWindow: (html: string) => printed(html),
}));
jest.mock("@/lib/fees-api", () => ({
  listData: (x: unknown) => x,
  feesApi: {
    listStudents: async () => [{ id: 3, first_name: "Meera", last_name: "Rao", admission_no: "ADM3", current_class_name: "Grade 4", current_section_name: "A" }],
    listAssignments: async () => [{ id: 9, student: 3, fees_type: 1, fees_type_name: "Renamed Fee", fee_label: "Renamed Fee (Term 2)", due_date: "2026-08-15", amount: "1000.00", status: "partial" }],
    listPayments: async () => [
      { id: 71, assignment: 9, student: 3, paid_for: "Tuition Fee (Term 2), part payment", amount_paid: "400.00", method: "cash", status: "posted", paid_at: "2026-08-10T10:00:00", note: "Rest on Monday" },
      { id: 70, assignment: 9, student: 3, paid_for: "School Bus Fee (July 2026)", amount_paid: "250.00", method: "cash", status: "posted", paid_at: "2026-07-10T10:00:00", note: "" },
    ],
    listGroups: async () => [], listReconciliations: async () => [],
  },
}));

test("every payment says what it was for, can be searched by it, and prints it", async () => {
  jest.spyOn(window, "open").mockReturnValue({ document: { write: jest.fn() } } as unknown as Window);
  render(<FeesCollectionPanel />);
  fireEvent.click(await screen.findByText("Recent Payments"));

  const row = (await screen.findByText("Tuition Fee (Term 2), part payment")).closest("tr")!;
  expect(within(row).getByText("Rest on Monday")).toBeInTheDocument();
  expect(within(row).getByText("Grade 4 - A")).toBeInTheDocument();
  expect(screen.getByText("PAID FOR")).toBeInTheDocument();

  fireEvent.click(within(row).getByText("Receipt"));
  await new Promise((done) => setTimeout(done, 0));
  expect(printed.mock.calls[0][0]).toContain("<th>Paid for</th>");
  expect(printed.mock.calls[0][0]).toContain("Tuition Fee (Term 2), part payment");

  fireEvent.change(screen.getByLabelText("Search payments"), { target: { value: "bus" } });
  expect(screen.queryByText("Tuition Fee (Term 2), part payment")).toBeNull();
  expect(screen.getByText("School Bus Fee (July 2026)")).toBeInTheDocument();
});
