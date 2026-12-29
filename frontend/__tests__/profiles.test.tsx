import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StaffProfile } from "@/components/hr/StaffProfile";
import { attendedPercent, type AttendanceRow } from "@/components/shared/AttendanceHistory";
import { employmentType, grossMonthly } from "@/lib/staff-pay";

const calls: string[] = [];
let extras: Record<string, unknown>;
jest.mock("@/lib/api-auth", () => ({
  apiRequestWithRefresh: jest.fn(async (path: string) => {
    calls.push(path);
    if (path.includes("only=attendance")) return { attendance: [{ id: 1, attendance_date: `${path.match(/date_from=(\d{4})/)![1]}-07-01`, attendance_type: "L", notes: "Family event" }] };
    return path.includes("/profile/") ? extras : { id: 7, full_name: "Asha Rao", first_name: "Asha", staff_no: "S-1", basic_salary: "1000.00", hra: "200" };
  }),
  apiRequestWithRefreshResponse: jest.fn(),
}));

const rows = (codes: string) => codes.split("").map((c, i) => ({ id: i, attendance_date: "2026-07-01", attendance_type: c }) as AttendanceRow);

beforeEach(() => {
  calls.length = 0;
  extras = {
    classes: [{ class_id: 1, section_id: 2, class_name: "Grade 5", section_name: "A", is_class_teacher: true, subjects: ["Maths"], student_count: 1 }],
    timetable: [{ day: "Monday", periods: [{ from: "09:00", to: "10:00", subject: "Maths", class_name: "Grade 5", section_name: "A", room: "" }] }],
    attendance: [], leave: { balances: [], requests: [] }, documents: [],
  };
});

test("percent: late counts for a student, leave does not for staff, half days are half, holidays are left out", () => {
  expect(attendedPercent(rows("PLFAH"), "student")).toBe(63);
  expect(attendedPercent(rows("PLFAH"), "staff")).toBe(38);
  expect(attendedPercent(rows("HH"), "student")).toBe(-1);
});

test("pay parts arrive as text and are added as numbers", () => {
  expect(grossMonthly({ basic_salary: "1000.50", hra: "", hra_input: "200", custom_earnings: '[{"amount":"99.5"}]' })).toBe(1300);
  expect(employmentType({ employment_type: "Other", employment_type_other: "Guest" })).toBe("Guest");
  expect(employmentType({ contract_type: "permanent" })).toBe("Permanent");
});

test("own profile shows classes, timetable and attendance", async () => {
  render(<StaffProfile />);
  expect(await screen.findByText("Asha Rao")).toBeInTheDocument();
  expect(calls).toContain("/api/v1/hr/staff/me/");
  fireEvent.click(screen.getByRole("tab", { name: "Salary" }));
  expect(screen.getByText("₹1,200")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "Classes" }));
  expect(screen.getByText("Class teacher, Maths")).toBeInTheDocument();
  expect(screen.getByText("09:00 – 10:00")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "Attendance" }));
  fireEvent.click(await screen.findByText("Leave & Absence Log"));
  expect(await screen.findByText("Family event")).toBeInTheDocument();
});

test("tabs the person may not see are left out", async () => {
  extras.attendance = null;
  extras.leave = null;
  render(<StaffProfile staffId={7} />);
  await screen.findByText("Asha Rao");
  await waitFor(() => expect(calls).toContain("/api/v1/hr/staff/profile/?staff=7"));
  expect(screen.queryByRole("tab", { name: "Attendance" })).toBeNull();
  expect(screen.queryByRole("tab", { name: "Leave" })).toBeNull();
});
