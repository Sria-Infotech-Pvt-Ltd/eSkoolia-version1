import { expiresAt, renewIfNeeded } from "@/lib/session-keeper";
import { refreshAccessToken } from "@/lib/api-auth";
import { setAuthTokens } from "@/lib/auth";

jest.mock("@/lib/api-auth", () => ({ refreshAccessToken: jest.fn().mockResolvedValue("new") }));

const NOW = Date.UTC(2026, 11, 30, 10);
const token = (minutes: number) => `x.${btoa(JSON.stringify({ exp: NOW / 1000 + minutes * 60 })).replace(/=+$/, "")}.y`;

beforeEach(() => { localStorage.clear(); jest.clearAllMocks(); });

test("reads when a session ends, and nothing from a broken one", () => {
  expect(expiresAt(token(5))).toBe(NOW + 5 * 60_000);
  expect(expiresAt("broken")).toBeNull();
});

test("renews quietly shortly before the end, not earlier and not when signed out", async () => {
  await renewIfNeeded(NOW);
  setAuthTokens(token(60), "r");
  await renewIfNeeded(NOW);
  expect(refreshAccessToken).not.toHaveBeenCalled();
  setAuthTokens(token(8), "r");
  await renewIfNeeded(NOW);
  expect(refreshAccessToken).toHaveBeenCalledWith(true);
});

test("a renewal that fails for lack of connection does not disturb the page", async () => {
  (refreshAccessToken as jest.Mock).mockRejectedValueOnce(new Error("Failed to fetch"));
  setAuthTokens(token(1), "r");
  await expect(renewIfNeeded(NOW)).resolves.toBeUndefined();
});
