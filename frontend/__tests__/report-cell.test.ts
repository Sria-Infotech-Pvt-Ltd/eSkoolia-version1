import { reportCell } from "@/lib/report-cell";
import { getGroupedReportDefinitions, getReportPermission } from "@/lib/reports-config";

test("values read the way people write them", () => {
  expect(reportCell("2026-12-29")).toBe("29-12-2026");
  expect(reportCell("2026-12-29T13:07:00Z")).toMatch(/^\d{2}-12-2026 \d{2}:\d{2}$/);
  expect(reportCell("43541450.75", true)).toBe("4,35,41,450.75");
  expect([reportCell(true), reportCell(false), reportCell(null), reportCell(0)]).toEqual(["Yes", "No", "-", "0"]);
});

test("every report on the page has the permission the server asks for", () => {
  const reports = Object.values(getGroupedReportDefinitions()).flat();
  expect(reports).toHaveLength(12);
  for (const report of reports) expect(getReportPermission(report.key)).toBeTruthy();
});
