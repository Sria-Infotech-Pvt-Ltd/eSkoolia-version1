import { Home, UserPlus } from 'lucide-react';
import { FLAT_INDEX, MODULES } from '@/lib/routes';

export type PageEntry = (typeof FLAT_INDEX)[number];

/** Pages people ask the assistant for that have no menu entry of their own. */
export const EXTRA_PAGES: PageEntry[] = [
  { modId: 'home', label: 'Home', path: '/home', icon: Home, bg: '#EEF2FF', ic: '#4F46E5', permission: undefined },
  { modId: 'students', label: 'Enroll New Student', path: '/students/add', icon: UserPlus, bg: '#FEF3F2', ic: '#B42318', permission: 'student_info.add_student.add' },
  { modId: 'hr', label: 'Add Staff Member', path: '/hr/onboard', icon: UserPlus, bg: '#EEEAFF', ic: '#6D4AFF', permission: 'human_resource.staff.add' },
];

/** Other everyday words for a page, by path. */
const OTHER_WORDS: Record<string, string> = {
  '/students/add': 'enrol enrolment add register admission onboard',
  '/students/list': 'students enrol',
  '/attendance/student': 'mark present absent',
  '/hr/onboard': 'teacher employee onboard new',
  '/hr/directory': 'staff teachers employees',
  '/hr/attendance': 'staff teacher employee',
  '/fees/collection': 'fee collect pay payment receipt',
  '/fees/dues-reminders': 'fee due pending unpaid',
  '/fees/configuration': 'structure setup',
  '/exams/schedule': 'exam timetable hall seating',
  '/exams/marks-register-create': 'exam enter marks register',
  '/exams/result-publish': 'exam report card',
  '/academics/timetable': 'time table period routine',
  '/transport/live': 'bus gps map',
  '/library/issue-desk': 'book borrow return',
  '/settings/holidays': 'academic',
  '/settings/smtp': 'email sms message setup',
  '/administration/communication-hub': 'broadcast notice announcement message send',
  '/admissions/command-center': 'admission enquiry inquiry lead',
  '/roles': 'permission access',
  '/inbox': 'approve approval approvals request requests pending waiting',
  '/teacher/inbox': 'approve approval approvals request requests pending waiting',
  '/parent/inbox': 'approve approval approvals request requests pending waiting',
};

const FILLER = new Set(['the', 'a', 'an', 'page', 'screen', 'tab', 'section', 'module', 'menu', 'to', 'for', 'of', 'my', 'me', 'please', 'and', 'in', 'on']);
const MODULE_NAME = Object.fromEntries(MODULES.map(m => [m.id, m.name]));
const MODULE_WORDS: Record<string, string> = { ...MODULE_NAME, transport: 'transport bus' };

const NAV_VERB = /^(?:please\s+)?(?:open|go\s*to|take\s+me\s+to|bring\s+me\s+to|navigate(?:\s+me)?(?:\s+to)?|switch\s+to|jump\s+to)\s+(.+)$/i;

/** "navigate to student enroll" gives "student enroll"; anything else gives null. */
export function navigationTarget(q: string): string | null {
  return q.trim().replace(/[?.!]+$/, '').match(NAV_VERB)?.[1].trim() ?? null;
}

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(w => w && !FILLER.has(w));

/** Typing mistakes between two words: added, missing, wrong or swapped letters. */
function mistakes(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

function wordScore(typed: string, word: string): number {
  if (typed === word) return 3;
  if (typed.length >= 3 && word.startsWith(typed)) return 2.5;
  if (word.length >= 4 && typed.startsWith(word)) return 2.5;
  const allowed = typed.length >= 7 ? 2 : typed.length >= 4 ? 1 : 0;
  return allowed && mistakes(typed, word) <= allowed ? 2 : 0;
}

export interface PageMatch { page: PageEntry; score: number; /** every word typed belongs to this page */ full: boolean }

/** Pages that fit what was typed, best first. Small typing mistakes are forgiven. */
export function findPages(q: string, pages: PageEntry[]): PageMatch[] {
  const typed = words(q);
  if (!typed.length) return [];
  const seen = new Set<string>();
  return pages
    .map(page => {
      const label = words(page.label);
      const others = [...words(OTHER_WORDS[page.path] ?? ''), ...words(MODULE_WORDS[page.modId] ?? ''), ...words(page.path)];
      const scores = typed.map(t => Math.max(0, ...label.map(w => wordScore(t, w)), ...others.map(w => wordScore(t, w) * 0.8)));
      const total = scores.reduce((a, b) => a + b, 0);
      // Of two pages that fit equally, prefer the one whose name has fewer words left over.
      const used = label.filter(w => typed.some(t => wordScore(t, w) > 0)).length;
      const fit = label.length ? used / label.length : 0;
      // Then the everyday page over its report, and a module's own page over the pages inside it.
      const plain = page.path.startsWith('/reports/') && !typed.some(t => wordScore(t, 'reports') > 0) ? -1 : 0;
      const main = page.label === MODULE_NAME[page.modId] ? 0.1 : EXTRA_PAGES.includes(page) ? -0.1 : 0;
      return { page, score: total + fit + plain + main, full: scores.every(s => s > 0) };
    })
    .filter(m => m.score >= 1)
    .sort((a, b) => Number(b.full) - Number(a.full) || b.score - a.score)
    .filter(m => !seen.has(m.page.path) && seen.add(m.page.path));
}

/** The page to open straight away, or null when several fit equally well. */
export function clearWinner(matches: PageMatch[]): PageEntry | null {
  const [first, second] = matches;
  return first?.full && !(second?.full && first.score - second.score < 0.05) ? first.page : null;
}

/** A page named exactly. A module beats a page inside another module ("Reports", "Settings"). */
export function exactMatch(q: string, pages: PageEntry[]): PageEntry | null {
  const typed = (navigationTarget(q) ?? q).toLowerCase().trim().replace(/[?.!]+$/, '').replace(/\s+page$/, '').replace(/\s+/g, ' ');
  const reports = typed.includes('report');
  const same = pages.filter(p => (p.label.toLowerCase() === typed || p.path === typed) && (reports || p.modId !== 'reports' || p.path === typed));
  return same.find(p => p.label === MODULE_NAME[p.modId] || p.modId === 'home') ?? (same.length === 1 ? same[0] : null);
}
