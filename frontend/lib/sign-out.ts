import { API_BASE_URL } from "@/lib/api";
import { clearAuthTokens, getAccessToken, getRefreshToken } from "@/lib/auth";
import { putAway } from "@/lib/browser-data";
import { clearPermissionsCache } from "@/hooks/usePermissions";
import { saveNotesNow } from "@/lib/notes";
import { clearRecentsLS } from "@/lib/recentsStore";

/**
 * Signs the person out everywhere this browser remembers them: the server cancels the session, the stored
 * keys and caches go, and the page is loaded afresh so nothing of theirs stays in memory for the next person.
 */
export async function signOut(goTo = "/login"): Promise<void> {
  // A note typed a moment ago still goes to its owner; a slow connection does not keep the person signed in.
  await Promise.race([saveNotesNow(), new Promise((done) => setTimeout(done, 2000))]);
  const refresh = getRefreshToken();
  if (refresh) {
    // Without the internet the person is still signed out here; the session then ends on its own.
    await fetch(`${API_BASE_URL}/api/v1/auth/logout/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh }),
      signal: AbortSignal.timeout?.(5000),
    }).catch(() => undefined);
  }
  putAway(getAccessToken());
  clearAuthTokens();
  clearPermissionsCache();
  clearRecentsLS();
  sessionStorage.clear();
  window.location.assign(goTo);
}
