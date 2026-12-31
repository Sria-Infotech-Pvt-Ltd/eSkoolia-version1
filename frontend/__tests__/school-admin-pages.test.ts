/** Plan & Billing and Connect are between the school's admin account and eSkoolia. No other menu may show them. */
import { getModulesForUser } from "@/lib/portal-modules";
import { noticeText, rupees } from "@/lib/plan-api";
import type { MeData } from "@/hooks/usePermissions";

const paths = (me: Partial<MeData>) => getModulesForUser({ permission_codes: [], enabled_features: [], role_names: [], ...me } as unknown as MeData)
  .flatMap((module) => [module.path, ...module.sub.map((page) => page.path)]);
const PAGES = ["/settings/plan", "/connect"];

it("shows both pages to the school's admin account", () => {
  expect(paths({ portal_type: "admin", is_school_admin: true })).toEqual(expect.arrayContaining(PAGES));
});

it.each([
  ["an office role with every permission", { portal_type: "admin", permission_codes: ["*"] }],
  ["a role that may open Settings", { portal_type: "custom", permission_codes: ["settings.school_info.view"] }],
  ["a teacher with Settings", { portal_type: "teacher", permission_codes: ["settings.school_info.view", "*"] }],
  ["a parent", { portal_type: "parent" }],
  ["a student", { portal_type: "student" }],
  ["the super user", { portal_type: "admin", is_superuser: true, is_school_admin: true }],
])("hides both pages from %s", (_who, me) => {
  const shown = paths(me as Partial<MeData>);
  PAGES.forEach((page) => expect(shown).not.toContain(page));
});

it("says what is due in one sentence", () => {
  const base = { amount: 10620, due_date: "2027-01-15", invoices: 1 };
  expect(noticeText({ ...base, level: "due", days: 1 }).lead).toBe("₹10,620 for eSkoolia is due in 1 day.");
  expect(noticeText({ ...base, level: "due", days: 0 }).lead).toBe("₹10,620 for eSkoolia is due today.");
  expect(noticeText({ ...base, level: "overdue", days: 3, invoices: 2 }).rest).toBe("It was due on 15 Jan 2027, 3 days ago (2 unpaid invoices).");
  expect(noticeText({ ...base, level: "trial", amount: null, days: 4 }).lead).toBe("Your free trial ends in 4 days.");
  expect(rupees(1234.5)).toBe("₹1,234.50");
});
