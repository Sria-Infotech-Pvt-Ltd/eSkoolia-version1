import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { SchoolSetup } from "@/components/settings/SchoolSetup";
import { apiRequestWithRefresh } from "@/lib/api-auth";

jest.mock("@/lib/api-auth", () => ({ apiRequestWithRefresh: jest.fn(), apiRequestWithRefreshResponse: jest.fn() }));
const step = (more: object) => ({ key: "k", title: "T", why: "", href: "/x", may: true, done: false, have: "", left: "", optional: false, import: null, ...more });

test("shows what is ready, what comes next, and the names to correct", async () => {
  (apiRequestWithRefresh as jest.Mock).mockResolvedValue({
    done: 1, total: 2, next: "students",
    parts: [{ title: "People", steps: [step({ key: "staff", title: "Staff", done: true, have: "12 staff" }), step({ key: "students", title: "Students", import: "students" }), step({ key: "mail", title: "E-mail", may: false })] }],
    checks: [{ key: "twice", title: "Entered twice", why: "Same name.", count: 60, people: [{ id: 5, name: "Asha Rao", href: "/students/add?mode=edit&id=5" }] }],
  });
  render(<SchoolSetup />);
  expect(await screen.findByText("1 of 2 steps ready")).toBeInTheDocument();
  expect(screen.getByText("Students").closest("li")).toHaveAttribute("aria-current", "step");
  expect(screen.getByText("Your role cannot open this page")).toBeInTheDocument();
  expect(screen.getByText("Asha Rao")).toHaveAttribute("href", "/students/add?mode=edit&id=5");
  expect(screen.getByText("and 59 more")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Import from Excel"));
  expect(screen.getByRole("dialog", { name: "Import students" })).toBeInTheDocument();
});
