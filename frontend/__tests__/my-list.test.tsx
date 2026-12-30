import { act, renderHook, waitFor } from "@testing-library/react";
import { useMyList } from "@/hooks/useMyList";

const request = jest.fn();
jest.mock("@/lib/api-auth", () => ({ apiRequestWithRefresh: (...args: unknown[]) => request(...args) }));

type Item = { id: number; text: string; done: boolean };
const PATH = "/api/user/todos/";

async function opened() {
  request.mockResolvedValueOnce([{ id: 1, text: "Call Ravi", done: false }]);
  const { result } = renderHook(() => useMyList<Item>(PATH));
  await waitFor(() => expect(result.current.loading).toBe(false));
  return result;
}

beforeEach(() => request.mockReset());

it("uses the number the server gave, so a new item can be changed straight away", async () => {
  const list = await opened();
  request.mockResolvedValueOnce({ id: 7, text: "Print cards", done: false }).mockResolvedValueOnce({});
  await act(async () => { expect(await list.current.add({ text: "Print cards" })).toBe(true); });
  await act(async () => { await list.current.change(7, { done: true }); });
  expect(request).toHaveBeenLastCalledWith(`${PATH}7/`, expect.objectContaining({ method: "PATCH", body: JSON.stringify({ done: true }) }));
  expect(list.current.items[0]).toEqual({ id: 7, text: "Print cards", done: true });
});

it("puts things back and says so when the server refuses", async () => {
  const list = await opened();
  request.mockRejectedValue(new Error("offline"));
  await act(async () => { expect(await list.current.change(1, { done: true })).toBe(false); });
  expect(list.current.items[0].done).toBe(false);
  await act(async () => { await list.current.remove(1); });
  expect(list.current.items).toHaveLength(1);
  await act(async () => { expect(await list.current.add({ text: "x" })).toBe(false); });
  expect(list.current.items).toHaveLength(1);
  expect(list.current.error).toMatch(/not saved/i);
});
