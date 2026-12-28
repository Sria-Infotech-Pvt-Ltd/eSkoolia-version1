import { render, screen, waitFor } from "@testing-library/react";
import { AuthImage, mediaPath } from "@/components/shared/AuthImage";
import { apiRequestWithRefreshResponse } from "@/lib/api-auth";

jest.mock("@/lib/api-auth", () => ({ apiRequestWithRefreshResponse: jest.fn() }));
const request = apiRequestWithRefreshResponse as jest.Mock;

beforeEach(() => {
  request.mockReset();
  URL.createObjectURL = jest.fn(() => "blob:photo");
  URL.revokeObjectURL = jest.fn();
});

test("loads an uploaded photo through the signed-in request, never from another host", async () => {
  request.mockResolvedValue({ blob: async () => new Blob(["x"]) });
  render(<AuthImage src="https://school.example.com/media/student_photos/a.jpg" alt="Asha" fallback={<i>AS</i>} />);
  expect(screen.getByText("AS")).toBeTruthy();
  await waitFor(() => expect(screen.getByAltText("Asha").getAttribute("src")).toBe("blob:photo"));
  expect(request).toHaveBeenCalledWith("/media/student_photos/a.jpg", { silent401: true });
});

test("shows the initials when the file is refused", async () => {
  request.mockRejectedValue(new Error("403"));
  render(<AuthImage src="/media/student_photos/a.jpg" alt="Asha" fallback={<i>AS</i>} />);
  await waitFor(() => expect(request).toHaveBeenCalled());
  expect(screen.getByText("AS")).toBeTruthy();
  expect(screen.queryByAltText("Asha")).toBeNull();
});

test("shows previews directly", () => {
  render(<AuthImage src="data:image/png;base64,AA" alt="Preview" />);
  expect(screen.getByAltText("Preview").getAttribute("src")).toBe("data:image/png;base64,AA");
  expect(request).not.toHaveBeenCalled();
  expect(mediaPath("https://cdn.example.com/logo.png")).toBeNull();
});
