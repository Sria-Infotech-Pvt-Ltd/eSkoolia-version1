import { refreshAccessToken } from "@/lib/api-auth";
import { getAccessToken, getRefreshToken } from "@/lib/auth";

const RENEW_BEFORE_MS = 10 * 60_000;
const LOOK_EVERY_MS = 60_000;

/** When the access token stops working, in milliseconds; null when it cannot be read. */
export function expiresAt(token: string): number | null {
  try {
    const body = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { exp } = JSON.parse(atob(body)) as { exp?: number };
    return typeof exp === "number" ? exp * 1000 : null;
  } catch {
    return null;
  }
}

export async function renewIfNeeded(now = Date.now()): Promise<void> {
  const token = getAccessToken();
  if (!token || !getRefreshToken()) return;
  const end = expiresAt(token);
  if (end === null || end - now > RENEW_BEFORE_MS) return;
  // Quiet: with no connection the next look tries again, and a real refusal is shown by the next action.
  await refreshAccessToken(true).catch(() => null);
}

/** Renews the session while the page is open, so nobody is stopped in the middle of a form. */
export function keepSession(): () => void {
  const look = () => { void renewIfNeeded(); };
  const seen = () => { if (document.visibilityState === "visible") look(); };
  look();
  const timer = window.setInterval(look, LOOK_EVERY_MS);
  document.addEventListener("visibilitychange", seen);
  window.addEventListener("online", look);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", seen);
    window.removeEventListener("online", look);
  };
}
