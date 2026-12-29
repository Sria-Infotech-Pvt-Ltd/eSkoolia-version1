import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ShareParentDialog, hasParentNews } from "@/components/students/ShareParentDialog";
import { apiRequestWithRefresh } from "@/lib/api-auth";

jest.mock("@/lib/api-auth", () => ({ apiRequestWithRefresh: jest.fn() }));
const api = apiRequestWithRefresh as jest.Mock;
const share = { parent_name: "Ravi", username: "9848011111", email: "ravi@family.test", problem: "" };

function open(logins: Parameters<typeof ShareParentDialog>[0]["logins"]) {
  const onDone = jest.fn();
  render(<ShareParentDialog studentId={7} childName="Asha" logins={logins} onDone={onDone} />);
  return onDone;
}

beforeEach(() => api.mockReset());

test("sends only after Yes, then goes on", async () => {
  api.mockResolvedValue({});
  const onDone = open({ share, parent: { username: share.username, password: "Ab12Cd34Ef" } });
  expect(screen.getByText("Ab12Cd34Ef")).toBeTruthy();
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Yes, send"));
  await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  expect(api).toHaveBeenCalledWith("/api/v1/students/students/7/share-parent-dashboard/", { method: "POST" });
});

test("Not now goes on without sending", () => {
  const onDone = open({ share });
  fireEvent.click(screen.getByText("Not now"));
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(api).not.toHaveBeenCalled();
});

test("a failed send is shown and staff can still go on", async () => {
  api.mockRejectedValue(new Error("Email is not set up yet."));
  const onDone = open({ share });
  fireEvent.click(screen.getByText("Yes, send"));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Email is not set up yet.");
  expect(onDone).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Not now"));
  expect(onDone).toHaveBeenCalledTimes(1);
});

test("without an email there is only Continue", () => {
  const onDone = open({ share: { ...share, email: "", problem: "The parent has no email address." } });
  expect(screen.queryByText("Yes, send")).toBeNull();
  expect(screen.queryByText("Not now")).toBeNull();
  fireEvent.click(screen.getByText("Continue"));
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(hasParentNews({})).toBe(false);
});
