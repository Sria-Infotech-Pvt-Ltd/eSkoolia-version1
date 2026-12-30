/** Holidays and weekly offs in the date bar and cards, and one rule for every percentage. */
import { render, screen } from "@testing-library/react";
import GlobalControls from "@/app/(dashboard)/attendance/student/components/GlobalControls";
import { attendedPercent, percentOfTypes } from "@/app/(dashboard)/attendance/student/utils/attendanceHelpers";
import { DayOffBanner } from "@/components/attendance/DayOff";
import { dayOffFor, weekOf, type DaysOff } from "@/hooks/useDaysOff";

const WEEK: DaysOff = {
  days: { "2026-12-25": { name: "Christmas", kind: "holiday" }, "2026-12-27": { name: "Weekly off", kind: "weekly_off" } },
  week_offs: { "4": [5, 6], usual: [6] },
};

test("the date bar names holidays and weekly offs, and leaves a working Saturday alone", () => {
  render(<GlobalControls selectedDate="2026-12-23" onDateChange={() => {}} searchQuery="" onSearchChange={() => {}} statusFilter="all"
    onStatusFilterChange={() => {}} sectionFilter="all" onSectionFilterChange={() => {}} onMarkAllVisible={() => {}} daysOff={WEEK.days} />);
  expect(screen.getByText("Fri · Holiday").closest("button")).toHaveAttribute("title", "Christmas");
  expect(screen.getByText("Sun · Off")).toBeInTheDocument();
  expect(screen.getByText("Sat")).toBeInTheDocument();
});

test("a holiday is for everyone, a weekly off only for those it applies to", () => {
  expect(dayOffFor(WEEK, "2026-12-25", 4)?.name).toBe("Christmas");
  expect(dayOffFor(WEEK, "2026-12-26", 4)?.kind).toBe("weekly_off");
  expect(dayOffFor(WEEK, "2026-12-26", 9)).toBeNull();
  expect(weekOf("2026-12-27")).toEqual({ from: "2026-12-21", to: "2026-12-27" });
});

test("the banner says who has the day off and why", () => {
  render(<DayOffBanner date="2026-12-25" off={WEEK.days["2026-12-25"]} who="staff" />);
  expect(screen.getByRole("status")).toHaveTextContent("Friday, 25 December 2026 is a holiday for staff (Christmas)");
});

test("late came, a half day is half, holidays and unmarked do not count", () => {
  expect(percentOfTypes(["P", "L", "F", "A", "H", "H"])).toBe(63);
  expect(attendedPercent([{ status: "present" }, { status: "half_day" }, { status: "unmarked" }])).toBe(75);
  expect(attendedPercent([])).toBe(0);
});
