/**
 * What a person typed can stay behind in the browser, and school computers are shared. This keeps it with its owner:
 * unfinished admissions are put away when somebody signs out and come back when the same person signs in again;
 * lists with names, phone numbers and staff ID or bank details are saved on the server, so their copies here go.
 */
const OWNER = "eskoolia_browser_owner";
const KEPT = "eskoolia_kept:";
const KEEP_DAYS = 30;

const DRAFTS = ["students:add:draft:v1", "students:add:drafts:v2"];
const REMOVED = [
  /^eskoolia_calls_queue$/, /^eskoolia_last_enrolled_student$/, /^hr_onboard_local_draft/, /^hr_staff_form_draft$/,
  /^school_add_draft$/, /^parent_selected_child_id$/, /^teacher-att-meta:/, /^attendance-runtime-meta:/,
];

function personIn(token: string | null): string | null {
  try {
    const { user_id: id } = JSON.parse(atob((token ?? "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { user_id?: number | string };
    return id === undefined ? null : String(id);
  } catch {
    return null;
  }
}

const keys = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? "");

/** The person is leaving this browser. Call it while their access token is still known. */
export function putAway(accessToken: string | null = null): void {
  try {
    const owner = localStorage.getItem(OWNER) ?? personIn(accessToken);
    const drafts = Object.fromEntries(DRAFTS.map((key) => [key, localStorage.getItem(key)]).filter(([, value]) => value));
    if (owner && Object.keys(drafts).length) localStorage.setItem(KEPT + owner, JSON.stringify({ at: Date.now(), drafts }));
    keys().filter((key) => DRAFTS.includes(key) || REMOVED.some((rule) => rule.test(key))).forEach((key) => localStorage.removeItem(key));
    localStorage.removeItem(OWNER);
  } catch {
    // The browser does not allow storage, so nothing was kept in it either.
  }
}

/** Called with every new sign-in or renewed session: brings back this person's drafts and nobody else's. */
export function takeOver(accessToken: string): void {
  try {
    const person = personIn(accessToken);
    if (!person || localStorage.getItem(OWNER) === person) return;
    if (localStorage.getItem(OWNER)) putAway(); // the last person's session ended without signing out
    localStorage.setItem(OWNER, person);
    for (const key of keys().filter((k) => k.startsWith(KEPT))) {
      const kept = JSON.parse(localStorage.getItem(key) ?? "{}") as { at?: number; drafts?: Record<string, string> };
      const mine = key === KEPT + person;
      if (mine) Object.entries(kept.drafts ?? {}).forEach(([name, value]) => localStorage.setItem(name, value));
      if (mine || Date.now() - (kept.at ?? 0) > KEEP_DAYS * 86_400_000) localStorage.removeItem(key);
    }
  } catch {
    // Unreadable or forbidden storage must never stop somebody from signing in.
  }
}
