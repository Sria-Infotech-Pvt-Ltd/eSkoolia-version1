import { act, renderHook, waitFor } from "@testing-library/react";
import { useHrAttendanceData } from "@/app/(dashboard)/hr/attendance/hooks/useHrAttendanceData";
import { saveStaffAttendanceBulk } from "@/hooks/useHrApi";
import { apiRequestWithRefresh } from "@/lib/api-auth";

jest.mock("@/hooks/useHrApi", () => ({ saveStaffAttendanceBulk: jest.fn() }));
jest.mock("@/lib/api-auth", () => ({ apiRequestWithRefresh: jest.fn() }));
const store = saveStaffAttendanceBulk as jest.Mock;
const ask = apiRequestWithRefresh as jest.Mock;

const DAY = "2026-12-30";
const group = { key: "teachers", name: "Teachers", total: 2, present: 1, absent: 0, leave: 0, half_day: 0, holiday: 0, unmarked: 1, present_pct: 50 };

async function page() {
  const problem = jest.fn();
  const view = renderHook(() => useHrAttendanceData(DAY, "position", problem));
  await waitFor(() => expect(view.result.current.groups).toHaveLength(1));
  await act(() => view.result.current.loadGroup(view.result.current.groups[0]));
  return { problem, result: view.result };
}

beforeEach(() => {
  jest.clearAllMocks();
  ask.mockImplementation((url: string) => Promise.resolve(
    url.includes("daily-summary") ? { positions: [group], departments: [] }
      : url.includes("staff-attendance") ? { results: [{ staff: 1, attendance_type: "P", note: "" }] }
        : { results: [{ id: 1, full_name: "Asha" }, { id: 2, full_name: "Ravi" }] }));
});

it("asks for one position's staff and their marks", async () => {
  const { result } = await page();
  expect(result.current.staffByGroup["position:teachers"]).toHaveLength(2);
  expect(result.current.marks).toEqual({ 1: expect.objectContaining({ attendance_type: "P" }) });
  expect(ask.mock.calls.map(([url]) => url).filter((url) => url.includes("position=teachers"))).toHaveLength(2);
});

it("saves a change at once and shows what the server stored", async () => {
  store.mockResolvedValue({ rows: [{ staff: 2, attendance_type: "L", note: "Casual Leave" }] });
  const { result } = await page();
  await act(async () => { await result.current.save([[2, { attendance_type: "A", note: "" }]]); });
  expect(store).toHaveBeenCalledWith([expect.objectContaining({ staff: 2, attendance_date: DAY, attendance_type: "A" })]);
  expect(result.current.marks[2]).toMatchObject({ attendance_type: "L", note: "Casual Leave" });
});

it("puts back what was there when the server refuses, and says why", async () => {
  store.mockRejectedValue(new Error("Give a reason why Asha is absent."));
  const { result, problem } = await page();
  await act(async () => { expect(await result.current.save([[1, { attendance_type: "A" }], [2, { attendance_type: "A" }]])).toBe(false); });
  expect(problem).toHaveBeenCalledWith("Give a reason why Asha is absent.");
  expect(result.current.marks[1].attendance_type).toBe("P");
  expect(result.current.marks[2]).toBeUndefined();
});

it("takes a mark back", async () => {
  store.mockResolvedValue({ rows: [] });
  const { result } = await page();
  await act(async () => { await result.current.save([[1, null]]); });
  expect(store).toHaveBeenCalledWith([{ staff: 1, attendance_date: DAY, clear: true }]);
  expect(result.current.marks[1]).toBeUndefined();
});
