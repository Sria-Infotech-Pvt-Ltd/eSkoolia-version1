import { nextSort } from "@/components/reports/ReportTable";
import { reportCell } from "@/lib/report-cell";
import { PERIODS, periodOf } from "@/lib/report-dates";
import { getGroupedReportDefinitions, getReportPermission } from "@/lib/reports-config";

const REPORTS = Object.values(getGroupedReportDefinitions()).flat();

test("values read the way people write them", () => {
  expect(reportCell("2026-12-29")).toBe("29-12-2026");
  expect(reportCell("2026-12-29T13:07:00Z")).toMatch(/^\d{2}-12-2026 \d{2}:\d{2}$/);
  expect([reportCell("43541450.75", "money"), reportCell("30000.00", "money"), reportCell("-5", "money")]).toEqual(["₹4,35,41,450.75", "₹30,000", "-₹5"]);
  expect([reportCell("92.30", "percent"), reportCell("100.00", "percent"), reportCell("71.255", "average")]).toEqual(["92.3%", "100%", "71.26"]);
  expect([reportCell(true), reportCell(false), reportCell(null), reportCell(0)]).toEqual(["Yes", "No", "-", "0"]);
});

test("every report has a permission, a purpose and main filters that exist", () => {
  expect(REPORTS).toHaveLength(13);
  for (const report of REPORTS) {
    expect(getReportPermission(report.key)).toBeTruthy();
    expect(report.about).toMatch(/\.$/);
    for (const key of report.main) expect(report.filterFields.map((field) => field.key)).toContain(key);
  }
});

test("the periods are whole days on this computer's calendar", () => {
  const today = new Date(2027, 0, 3); // a Sunday, in the first week of a year
  const range = (key: string) => PERIODS.find((one) => one.key === key)!.range(today);
  expect(range("week")).toEqual({ start: "2026-12-28", end: "2027-01-03" });
  expect(range("last-month")).toEqual({ start: "2026-12-01", end: "2026-12-31" });
  expect([periodOf("2027-01-03", "2027-01-03", today), periodOf("", "", today), periodOf("2026-05-01", "", today)]).toEqual(["today", "", "custom"]);
});

test("a heading sorts, turns round, then lets go", () => {
  const money = { key: "amount", label: "Amount", money: true };
  const name = { key: "name", label: "Name", money: false, kind: "person" as const };
  const presses = (column: typeof money | typeof name) => { const a = nextSort(column, ""); const b = nextSort(column, a); return [a, b, nextSort(column, b)]; };
  expect(presses(money)).toEqual(["-amount", "amount", ""]);
  expect(presses(name)).toEqual(["name", "-name", ""]);
});
