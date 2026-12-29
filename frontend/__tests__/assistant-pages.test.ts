/** Asking the assistant for a page, or for a planner entry, in everyday words. */
import { clearWinner, exactMatch, EXTRA_PAGES, findPages, navigationTarget } from "@/lib/aiSearch";
import { parseIntent, plannerDate } from "@/lib/aiBotIntent";
import { FLAT_INDEX } from "@/lib/routes";

const pages = [...FLAT_INDEX, ...EXTRA_PAGES];
const opens = (text: string) => (exactMatch(text, pages) ?? clearWinner(findPages(navigationTarget(text)!, pages)))?.path;

test.each([
  ["navigate to studen enroll", "/students/list"],
  ["open the student list page", "/students/list"],
  ["go to add student", "/students/add"],
  ["go to add staff", "/hr/onboard"],
  ["take me to timetable", "/academics/timetable"],
  ["go to time table", "/academics/timetable"],
  ["open fee colection", "/fees/collection"],
  ["go to fee dues", "/fees/dues-reminders"],
  ["open exam schedule", "/exams/schedule"],
  ["go to marks register", "/exams/marks-register-create"],
  ["open libary settings", "/library/settings"],
  ["go to reports", "/reports"],
  ["open settings", "/settings/school-info"],
  ["go to home", "/home"],
  ["open holiday calender", "/settings/holidays"],
  ["navigate to student atendance", "/attendance/student"],
  ["open bus routes", "/transport/routes"],
  ["go to email setup", "/settings/smtp"],
])("%s", (text, path) => expect(opens(text)).toBe(path));

test("a name is not taken for a page", () => {
  expect(navigationTarget("Rahul Sharma")).toBeNull();
  expect(clearWinner(findPages("rahul sharma", pages))).toBeNull();
});

const now = new Date(2026, 11, 29, 15, 0); // a Tuesday, 3 pm
test.each([
  ["add wednesday 10am Meeting with School Board", "Meeting with School Board", "30/10:00"],
  ["schedule Staff meeting on friday at 2:30 pm", "Staff meeting", "1/14:30"],
  ["add monday 9am Assembly", "Assembly", "4/09:00"], // this week's Monday is over
  ["remind me to call the bus company tomorrow at 11", "call the bus company", "30/11:00"],
  ["add tuesday 4pm Review", "Review", "29/16:00"],
  ["add tuesday 10am Review", "Review", "5/10:00"],
])("%s", (text, title, when) => {
  const intent = parseIntent(text);
  if (intent.kind !== "planner-task") throw new Error(intent.kind);
  const { date, time } = plannerDate(intent.day, intent.time, now)!;
  expect([intent.title, `${date.getDate()}/${time}`]).toEqual([title, when]);
});

import { quickPages } from '@/lib/quick-pages';

describe('shortcuts follow the person’s menu', () => {
  const menu = (codes: string[]) => FLAT_INDEX.filter(p => p.permission && [p.permission].flat().some(need => codes.some(c => c.startsWith(need) || need.startsWith(c))));
  it('an accountant gets fee pages and a librarian library pages', () => {
    const accountant = quickPages(menu(['fees'])).map(p => p.path);
    expect(accountant[0]).toBe('/fees/collection');
    expect(accountant.every(p => p.startsWith('/fees'))).toBe(true);
    expect(quickPages(menu(['library.book_issues.view'])).map(p => p.path)).toContain('/library/issue-desk');
  });
  it('never offers a page twice', () => {
    const paths = quickPages(FLAT_INDEX, 20).map(p => p.path);
    expect(new Set(paths).size).toBe(paths.length);
  });
  it('staff attendance opens the HR page, its report only when asked', () => {
    expect(exactMatch('go to staff attendance', FLAT_INDEX)?.path ?? clearWinner(findPages('staff attendance', FLAT_INDEX))?.path).toBe('/hr/attendance');
  });
});
