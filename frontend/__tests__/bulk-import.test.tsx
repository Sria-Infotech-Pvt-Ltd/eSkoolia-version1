import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BulkImport } from "@/components/common/BulkImport";
import { allPages, csvText } from "@/lib/csv";
import { awaitsFiles, filesNeeded } from "@/lib/student-status";
import { apiRequestWithRefresh } from "@/lib/api-auth";

jest.mock("@/lib/api-auth", () => ({ apiRequestWithRefresh: jest.fn(), apiRequestWithRefreshResponse: jest.fn() }));
const api = apiRequestWithRefresh as jest.Mock;
const sent = () => api.mock.calls.map(([, options]) => [options.body.get("start"), options.body.get("save")]);
const part = (more: object) => ({ total: 25, next: null, good: 0, errors: [], logins: [], notes: [], ...more });

beforeEach(() => api.mockReset());

function open() {
  const onImported = jest.fn();
  render(<BulkImport what="students" path="/api/v1/students/students/" sampleName="students" onClose={jest.fn()} onImported={onImported} />);
  fireEvent.change(screen.getByLabelText("File to import"), { target: { files: [new File(["x"], "list.csv")] } });
  return onImported;
}

test("checks the whole file in steps, then imports the good rows and shows the passwords once", async () => {
  const onImported = open();
  api.mockResolvedValueOnce(part({ next: 20, good: 19, errors: [{ row: 4, name: "Asha Rao", problems: ["Class: not found"] }] })).mockResolvedValueOnce(part({ good: 5 }));
  fireEvent.click(screen.getByText("Check the file"));
  expect(await screen.findByText("24 of 25 rows are ready to import.")).toBeInTheDocument();
  expect(screen.getByText("Class: not found")).toBeInTheDocument();
  expect(sent()).toEqual([["0", "false"], ["20", "false"]]);
  expect(onImported).not.toHaveBeenCalled();

  api.mockReset();
  api.mockResolvedValueOnce(part({ next: 20, good: 19 })).mockResolvedValueOnce(part({ good: 5, logins: [{ name: "Ravi", username: "98", password: "Secret7x" }] }));
  fireEvent.click(screen.getByText("Import 24 students"));
  expect(await screen.findByText("Secret7x")).toBeInTheDocument();
  expect(sent()).toEqual([["0", "true"], ["20", "true"]]);
  expect(onImported).toHaveBeenCalledTimes(1);
});

test("when the connection breaks in the middle, the passwords already made are still shown", async () => {
  const onImported = open();
  api.mockResolvedValueOnce(part({ good: 25 }));
  fireEvent.click(screen.getByText("Check the file"));
  await screen.findByText("Import 25 students");
  api.mockResolvedValueOnce(part({ next: 20, good: 20, logins: [{ name: "Ravi", username: "98", password: "Secret7x" }] })).mockRejectedValueOnce(new Error("No connection."));
  fireEvent.click(screen.getByText("Import 25 students"));
  expect(await screen.findByText("Secret7x")).toBeInTheDocument();
  expect(onImported).toHaveBeenCalled();
  jest.spyOn(window, "confirm").mockReturnValue(true);
  fireEvent.click(screen.getByText("Close"));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Stopped after 20 students were added"));
});

test("a saved list cannot run formulas and reads every page", async () => {
  expect(csvText([["=1+1", "+91 98765 43210", 'a "b", c', null, -5]])).toBe(`'=1+1,+91 98765 43210,"a ""b"", c",,-5`);
  const read = jest.fn().mockResolvedValueOnce({ results: [1, 2], next: "x" }).mockResolvedValueOnce({ results: [3], next: null });
  expect(await allPages(read)).toEqual([1, 2, 3]);
});

test("an imported student is marked until the photo and papers are here", () => {
  const child = { is_active: true, status: "active", imported_at: "2026-12-29", missing_photo: true, missing_documents: [{ type: "b", label: "Birth certificate", due: null }] };
  expect(filesNeeded(child)).toEqual(["Photo", "Birth certificate"]);
  expect(awaitsFiles(child)).toBe(true);
  expect(awaitsFiles({ ...child, missing_photo: false, missing_documents: [] })).toBe(false);
  expect(awaitsFiles({ ...child, imported_at: null })).toBe(false);
});
