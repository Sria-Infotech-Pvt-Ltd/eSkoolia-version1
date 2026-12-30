import { fireEvent, render, screen } from "@testing-library/react";
import { ProfilePanel } from "@/components/common/ProfilePanel";
import { ageOf, rememberOpenProfile, timeSince } from "@/lib/profile-facts";

test("age and time at the school count whole months only", () => {
  expect(ageOf("1989-07-12", "2026-07-11")).toBe("36 yrs");
  expect(ageOf("1989-07-12", "2026-07-12")).toBe("37 yrs");
  expect(timeSince("2022-06-01", "2026-12-30")).toBe("4 yrs 6 mo");
  expect(timeSince("2025-12-30", "2026-12-30")).toBe("1 yr");
  expect(timeSince("2026-12-28", "2026-12-30")).toBe("New");
  expect([ageOf(null), timeSince(""), timeSince("2027-01-05", "2026-12-30")]).toEqual(["", "", ""]);
});

test("the open profile is kept in the address and leaves the rest of it alone", () => {
  window.history.replaceState(null, "", "/hr/directory?page=2");
  rememberOpenProfile("staff", 7);
  expect(window.location.search).toBe("?page=2&staff=7");
  rememberOpenProfile("staff", null);
  expect(window.location.search).toBe("?page=2");
});

test("the side panel closes with Escape and the X; on a page there is nothing to close", () => {
  const onClose = jest.fn();
  const props = { label: "Staff profile", name: "Asha Rao", tabs: [["a", "Profile"]] as const, tab: "a" as const, onTab: () => undefined };
  const { rerender } = render(<ProfilePanel {...props} onClose={onClose}>text</ProfilePanel>);
  expect(screen.getByRole("dialog", { name: "Staff profile" })).toBeInTheDocument();
  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(onClose).toHaveBeenCalledTimes(2);
  rerender(<ProfilePanel {...props}>text</ProfilePanel>);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
});
