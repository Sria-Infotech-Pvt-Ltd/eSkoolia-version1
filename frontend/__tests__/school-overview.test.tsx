import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SchoolOverview, shortMoney, type OverviewData } from "@/components/dashboard/SchoolOverview";
import { apiRequestWithRefresh } from "@/lib/api-auth";

jest.mock("@/lib/api-auth", () => ({ apiRequestWithRefresh: jest.fn() }));
const api = apiRequestWithRefresh as jest.Mock;

const DATA: OverviewData = {
  year: { id: 5, name: "2026-27", start: "2026-04-01", end: "2027-03-31" }, years: [{ id: 5, name: "2026-27" }, { id: 4, name: "2025-26" }], until: "2026-12-30",
  fees: {
    billed: "74771100.00", collected: "65778100.00", left: "8993000.00", overdue: "8592700.00", concession: "706000.00", collected_outside: "0.00", overdue_students: 158, percent: 88,
    months: [{ month: "2026-04-01", due: "25743500.00", collected: "22288350.00" }, { month: "2026-05-01", due: "0.00", collected: "4500.00" }],
    classes: [{ id: 1, name: "Grade 1", billed: "100.00", collected: "88.00", overdue: "12.00", percent: 88 }],
  },
  spending: null, admissions: null,
  people: { students: 41, girls: 20, boys: 21, teachers: 2, other_staff: 1, per_teacher: 20.5, average_section: 41, sections: [{ id: 1, name: "Grade 1 A", students: 41, places: 40 }] },
  attendance: null, notes: [{ text: "158 students have fees past the due date.", path: "/fees/dues-reminders" }],
};

it("writes rupees the Indian way", () => {
  expect([shortMoney("74771100"), shortMoney(8592700), shortMoney("4500.00"), shortMoney(0)]).toEqual(["₹7.48 Cr", "₹85.9 L", "₹4,500", "₹0"]);
});

it("shows only the parts that were sent, with every figure readable as a table", async () => {
  api.mockResolvedValue(DATA);
  render(<SchoolOverview />);
  expect(await screen.findByText("₹7.48 Cr")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "158 students have fees past the due date." })).toHaveAttribute("href", "/fees/dues-reminders");
  expect(screen.getByText("41 of 40, over")).toBeInTheDocument();
  expect(screen.queryByText("Admissions by month")).not.toBeInTheDocument();
  expect(screen.queryByText("Money in and out")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Fees due and collected: show as a table" }));
  const rows = within(screen.getByRole("table")).getAllByRole("row");
  expect(rows).toHaveLength(3);
  expect(rows[2]).toHaveTextContent("May 2026₹0₹4,500");
});

it("opens another year, and can try again after a failure", async () => {
  api.mockReset().mockRejectedValueOnce(new Error("down")).mockResolvedValue(DATA);
  render(<SchoolOverview />);
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  fireEvent.change(await screen.findByRole("combobox", { name: "Academic year" }), { target: { value: "4" } });
  await waitFor(() => expect(api).toHaveBeenLastCalledWith("/api/v1/dashboard/overview/?year=4"));
});
