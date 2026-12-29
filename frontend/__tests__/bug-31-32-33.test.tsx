/**
 * BUG-31 (generated fee terms), BUG-32 (category usage) and BUG-33 (student growth),
 * against the real pages with a fake API.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import FeeConfigurationPanel from '@/components/fees/FeeConfigurationPanel';
import { StudentCategoryManagerPanel } from '@/components/students/StudentCategoryManagerPanel';
import { StudentListPanel } from '@/components/students/StudentListPanel';
import { splitIntoTerms } from '@/lib/fees/default-terms';

let api: (path: string) => unknown;

jest.mock('next/font/google', () => ({ Manrope: () => ({ variable: '', className: '' }), Playfair_Display: () => ({ variable: '', className: '' }) }));
jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), usePathname: () => '/',
}));
jest.mock('@/lib/api-auth', () => ({
  ...jest.requireActual('@/lib/api-auth'),
  apiRequestWithRefresh: async (path: string) => api(path),
  apiRequestWithRefreshResponse: async (path: string) => ({ ok: true, status: 200, json: async () => api(path) }),
}));

const empty = { success: true, count: 0, results: [], data: [] };
const DAY = 86400000;

beforeEach(() => {
  window.localStorage.clear();
  window.scrollTo = () => undefined;
});

describe('BUG-31 generated fee terms', () => {
  it.each([
    ['2025-04-01', '2026-03-31'],
    ['2023-04-01', '2024-03-31'], // contains 29 February
    ['2027-06-12', '2028-02-29'], // ends on 29 February
    ['2025-06-01', '2026-04-23'],
    ['2025-01-01', '2025-12-31'],
  ])('covers %s to %s exactly for 1 to 6 terms', (start, end) => {
    for (let count = 1; count <= 6; count++) {
      const terms = splitIntoTerms(start, end, count);
      expect(terms).toHaveLength(count);
      expect(terms[0].startDate).toBe(start);
      expect(terms[count - 1].endDate).toBe(end);
      terms.forEach((term, i) => {
        expect(term.startDate <= term.dueDate && term.dueDate <= term.endDate).toBe(true);
        if (i > 0) expect(Date.parse(term.startDate) - Date.parse(terms[i - 1].endDate)).toBe(DAY);
      });
    }
  });

  it('caps the due date in short terms and rejects unusable ranges', () => {
    expect(splitIntoTerms('2025-04-01', '2025-04-10', 1)[0].dueDate).toBe('2025-04-10');
    expect(splitIntoTerms('2025-04-10', '2025-04-01', 2)).toEqual([]);
    expect(splitIntoTerms('', '', 2)).toEqual([]);
  });

  const year = { id: 1, name: '2025-26', start_date: '2025-04-01', end_date: '2026-03-31', is_current: true, number_of_terms: '3' };
  const saved = [
    { id: 11, academic_year: 1, term_number: 1, term_name: 'Monsoon', start_date: '2025-04-05', end_date: '2025-09-20', default_due_date: '2025-04-30' },
    { id: 12, academic_year: 1, term_number: 2, term_name: 'Winter', start_date: '2025-10-01', end_date: '2026-03-20', default_due_date: '2025-10-15' },
  ];
  const dates = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLInputElement>('input[type="date"]')).map((i) => i.value).slice(0, 8);
  const countSelect = () => screen.getByText('2 Terms per year').closest('select')!;

  async function openPage(terms: object[]) {
    api = (path) => {
      const rows = path.includes('academic-years') ? [year] : path.includes('term-settings') ? terms : [];
      return { success: true, count: rows.length, results: rows, data: rows };
    };
    const view = render(<FeeConfigurationPanel />);
    await waitFor(() => expect(dates(view.container)[0]).toMatch(/^2025-04/));
    return view.container;
  }

  it('suggests terms ending on the last day of the academic year', async () => {
    const page = await openPage([]);
    expect(dates(page).filter(Boolean).at(-1)).toBe('2026-03-31');
    fireEvent.change(countSelect(), { target: { value: '4' } });
    expect(dates(page)[7]).toBe('2026-03-31');
  });

  it('shows saved terms unchanged, including after trying another count', async () => {
    const page = await openPage(saved);
    const savedDates = ['2025-04-05', '2025-09-20', '2025-10-01', '2026-03-20'];
    expect(dates(page).slice(0, 4)).toEqual(savedDates);
    fireEvent.change(countSelect(), { target: { value: '3' } });
    fireEvent.change(countSelect(), { target: { value: '2' } });
    expect(dates(page).slice(0, 4)).toEqual(savedDates);
    expect(screen.getByDisplayValue('Monsoon')).toBeTruthy();
  });
});

describe('BUG-32 category usage', () => {
  async function openSummary(row: object) {
    const category = { id: 1, name: 'Sports Quota', code: 'SQ', description: 'd', status: 'active', ...row };
    api = (path) => path.includes('/summary/')
      ? { total_count: 1, active_count: 1, inactive_count: 0, attention_count: 0, top_total_students: 0, top_categories: [], recent_activity: [] }
      : { count: 1, results: [category] };
    const { container } = render(<StudentCategoryManagerPanel />);
    fireEvent.click(await screen.findByLabelText('View Sports Quota'));
    const summary = screen.getByRole('dialog', { name: /Summary for/ }).textContent!;
    fireEvent.click(screen.getByTitle('Open Sports Quota details'));
    const drawer = container.querySelector('.status-drawer-body')!.textContent!;
    return { summary, drawer };
  }

  it('says a new category is not in use', async () => {
    const { summary, drawer } = await openSummary({ students_count: 0, archived_students_count: 0 });
    expect(summary).toContain('Not in use.');
    expect(summary).toContain('Used in modulesNone');
    expect(summary).not.toMatch(/Moderate|Admissions|Fees|Reports/);
    expect(drawer).toContain('Used in modulesNone');
    expect(drawer).not.toMatch(/admissions/i);
  });

  it('shows real usage when students are assigned', async () => {
    const { summary } = await openSummary({ students_count: 1 });
    expect(summary).toContain('In use. 1 student assigned');
    expect(summary).toContain('Used in modulesStudent records');
    expect(summary).not.toMatch(/Moderate|Admissions|Fees|Reports/);
  });

  it('explains when only archived students remain', async () => {
    const { summary } = await openSummary({ students_count: 0, archived_students_count: 2 });
    expect(summary).toContain('2 archived students still assigned');
  });
});

describe('BUG-33 student growth', () => {
  async function hint(data: object | null) {
    api = (path) => {
      if (!path.includes('/students/summary/')) return empty;
      if (!data) throw new Error('unavailable');
      return { success: true, data };
    };
    render(<StudentListPanel />);
    const card = (await screen.findByText('Total enrolled')).closest('.stat-card')!;
    await waitFor(() => expect(card.querySelector('.stat-value')!.textContent).not.toBe('...'));
    await act(async () => undefined);
    return card.querySelector('.stat-hint')!.textContent!.trim();
  }

  it('shows no growth for an empty school', async () => {
    expect(await hint({ total_count: 0, new_last_7_days_count: 0 })).toBe('No new students in the last 7 days');
  });
  it('shows the real number', async () => {
    expect(await hint({ total_count: 9, new_last_7_days_count: 4 })).toBe('+4 in the last 7 days');
  });
  it('hides the indicator when the figure is unavailable', async () => {
    expect(await hint(null)).toBe('');
  });
});
