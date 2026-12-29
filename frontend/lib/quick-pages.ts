/** The pages offered as shortcuts, most used first. People only ever see the ones in their own menu. */
const QUICK_ORDER = [
  '/students/add', '/attendance/student', '/students/list', '/fees/collection', '/fees/dues-reminders',
  '/library/issue-desk', '/library/catalogue', '/library/members', '/hr/directory', '/hr/leave', '/hr/attendance',
  '/administration/communication-hub', '/admissions/command-center', '/academics/timetable', '/academics/calendar',
  '/exams/schedule', '/exams/marks-register-create', '/transport/live', '/transport/allocation', '/transport/routes',
  '/fees/fee-assignment', '/reports', '/settings/school-info',
];

export function quickPages<T extends { path: string }>(pages: T[], limit = 8): T[] {
  const byPath = new Map([...pages].reverse().map((p) => [p.path, p]));
  const chosen = QUICK_ORDER.flatMap((path) => byPath.get(path) ?? []);
  return (chosen.length ? chosen : pages).slice(0, limit);
}
