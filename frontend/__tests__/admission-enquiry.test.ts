import { detailRows, errorText, fieldErrors, gradeLabel, joinDescription, runBulk, splitDescription } from "@/lib/admissionEnquiry";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import type { DrawerForm } from "@/types/admissions";

jest.mock("@/lib/api-auth", () => ({ apiRequestWithRefresh: jest.fn() }));
const request = apiRequestWithRefresh as jest.Mock;

const form = (values: Partial<DrawerForm>) =>
  new Proxy(values, { get: (target, key) => (target as Record<string, string>)[key as string] ?? "" }) as DrawerForm;

test("answers survive saving and opening again, however often", () => {
  const answers = { child_name: "Asha", home_area: "Madhapur", has_sibling_enrolled: "yes", sibling_name: "Ravi", preferred_visit_date: "2026-12-30" };
  const saved = joinDescription(form({ ...answers, description: "Asked about sports" }));
  const opened = splitDescription(saved);
  expect(opened).toEqual({ message: "Asked about sports", details: answers });
  expect(joinDescription(form({ ...opened.details, description: opened.message }))).toBe(saved);
});

test("an answer cannot break the saved line", () => {
  const saved = joinDescription(form({ specific_requirements: "Asthma\nInhaler | daily", home_area: "Area: 5" }));
  expect(splitDescription(saved).details).toEqual({ specific_requirements: "Asthma, Inhaler, daily", home_area: "Area: 5" });
});

test("older enquiries: repeated lines merge and ordinary text stays text", () => {
  const { message, details } = splitDescription("Fees: is it 40k?\nChild: Asha | Area: Old\nChild: Asha | Area: New");
  expect(message).toBe("Fees: is it 40k?");
  expect(details).toEqual({ child_name: "Asha", home_area: "New" });
  expect(detailRows(details)).toEqual([{ label: "Child", value: "Asha" }, { label: "Area", value: "New" }]);
  expect(splitDescription(null)).toEqual({ message: "", details: {} });
});

test("grade names are not doubled", () => {
  expect(["5", "Grade 5", "LKG", "", null].map((name) => gradeLabel(name, "-"))).toEqual(["Grade 5", "Grade 5", "LKG", "-", "-"]);
});

test("server messages reach the person", () => {
  const error = Object.assign(new Error("Pick a later date."), { details: { field_errors: { next_follow_up_date: ["Pick a later date."] } } });
  expect(errorText(error, "Failed")).toBe("Pick a later date.");
  expect(errorText(undefined, "Failed")).toBe("Failed");
  expect(fieldErrors(error)).toEqual({ next_follow_up_date: "Pick a later date." });
});

test("a bulk action waits for the result and reports what failed", async () => {
  request.mockResolvedValueOnce({ job_id: 9 })
    .mockResolvedValueOnce({ data: { status: "running", processed: 1, failed: 0 } })
    .mockResolvedValueOnce({ data: { status: "done", processed: 2, failed: 1, error_detail: [{ error: "Not found" }] } });
  await expect(runBulk("assign", [1, 2, 3], { assigned: "Priya" })).resolves.toEqual({ done: 2, failed: 1, reason: "Not found" });
  expect(request).toHaveBeenCalledTimes(3);
});
