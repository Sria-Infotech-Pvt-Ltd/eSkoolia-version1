/** P3 display bugs (38, 39, 41-44, 46-48) against the real components with a fake API. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AdminSetupPanel } from '@/components/administration/AdminSetupPanel';
import { PhoneCallLogPanel } from '@/components/administration/PhoneCallLogPanel';
import HolidayCalendarCard from '@/components/academics/foundation/panes/HolidayCalendarCard';
import FeeConfigurationPanel from '@/components/fees/FeeConfigurationPanel';
import { StaffProfile } from '@/components/hr/StaffProfile';
import TeacherPortalLayout from '@/app/(teacher-portal)/layout';

let api: (path: string, options?: RequestInit) => unknown;
let photoStatus = 200;
const sent: string[] = [];
const list = (rows: unknown[]) => ({ count: rows.length, results: rows });

jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), usePathname: () => '/teacher/home',
}));
jest.mock('@/components/layout/AuthGate', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/components/nav/NotificationBell', () => ({ NotificationBell: () => null }));
jest.mock('@/components/notes/PageNotesPanel', () => ({ PageNotesPanel: () => null }));
jest.mock('@/components/home/WidgetManager', () => ({ WidgetManager: () => null }));
jest.mock('@/hooks/useVisibleModules', () => ({ useVisibleModules: () => [] }));
jest.mock('@/hooks/usePermissions', () => {
  const me = { id: 1, first_name: 'Test', last_name: 'Teacher' };
  return { usePermissions: () => ({ me, can: () => false }), clearPermissionsCache: () => undefined };
});
jest.mock('@/lib/api-auth', () => ({
  ...jest.requireActual('@/lib/api-auth'),
  apiRequestWithRefresh: async (path: string, options?: RequestInit) => {
    if (options?.method && options.method !== 'GET') sent.push(`${options.method} ${path}`);
    return api(path, options);
  },
  apiRequestWithRefreshResponse: async () => ({ ok: photoStatus === 200, status: photoStatus, blob: async () => new Blob() }),
}));

beforeEach(() => {
  sent.length = 0;
  photoStatus = 200;
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView = () => undefined;
  URL.createObjectURL = () => 'blob:photo';
  URL.revokeObjectURL = () => undefined;
});

test('BUG-43/44: named icon buttons and correct item counts', async () => {
  api = (path) => list(path.includes('type=1&') ? [{ id: 1, name: 'Meeting' }] : path.includes('type=3&') ? [{ id: 2, name: 'Web' }, { id: 3, name: 'Walk in' }] : []);
  const { container } = render(<AdminSetupPanel />);
  expect((await screen.findByLabelText('Edit Meeting')).title).toBe('Edit Meeting');
  expect(screen.getByLabelText('Delete Meeting').title).toBe('Delete Meeting');
  expect(Array.from(container.querySelectorAll('.cat-badge')).map((b) => b.textContent)).toEqual(['1 item', '0 items', '2 items', '0 items', '0 items']);
});

test('BUG-42: phone call form names the accepted format beside each field', async () => {
  api = () => list([]);
  const { container } = render(<PhoneCallLogPanel />);
  await act(async () => undefined);
  const form = container.querySelector('form')!;
  expect(form.noValidate).toBe(true);
  fireEvent.change(screen.getByPlaceholderText('Enter name'), { target: { value: 'Ravi' } });
  fireEvent.change(screen.getByPlaceholderText('e.g. +919876543210'), { target: { value: '12345' } });
  fireEvent.change(screen.getByPlaceholderText('HH:MM:SS'), { target: { value: '10 min' } });
  await act(async () => { fireEvent.submit(form); });
  expect(screen.getByText(/Enter duration in HH:MM:SS format/)).toBeTruthy();
  expect(screen.getByText(/valid 10-digit Indian mobile number/)).toBeTruthy();
  expect(sent).toEqual([]);
  fireEvent.change(screen.getByPlaceholderText('e.g. +919876543210'), { target: { value: '+919876543210' } });
  fireEvent.change(screen.getByPlaceholderText('HH:MM:SS'), { target: { value: '00:10:00' } });
  await act(async () => { fireEvent.submit(form); });
  expect(sent).toEqual(['POST /api/v1/admissions/phone-call-logs/']);
});

test('BUG-41: holidays are listed in date order', async () => {
  const row = (id: number, name: string, date: string) => ({ id, name, date, end_date: null, holiday_type: 'national', active_status: true, is_day_off: true });
  api = () => list([row(1, 'Republic Day', '2026-01-26'), row(2, 'Sankranti', '2026-01-13'), row(3, 'Christmas', '2025-12-25')]);
  const year = { id: 1, name: '2025-26', start_date: '2025-04-01', end_date: '2026-03-31' };
  render(<HolidayCalendarCard years={[year] as never} currentYear={year as never} showToast={() => undefined} />);
  await screen.findByText('Republic Day');
  const names = screen.getAllByText(/^(Republic Day|Sankranti|Christmas)$/).map((e) => e.textContent);
  expect(names).toEqual(['Christmas', 'Sankranti', 'Republic Day']);
});

test('BUG-38/39: no developer text, and the class box grows with its chips', async () => {
  const classes = Array.from({ length: 15 }, (_, i) => ({ id: i + 1, name: `Class ${i + 1}` }));
  api = (path) => list(path.includes('class') ? classes : []);
  const { container } = render(<FeeConfigurationPanel />);
  for (const tab of ['Concession Rules', 'Late Fee Rules', 'Fee Groups']) {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: tab })); });
    expect(container.textContent).not.toContain('feesApi');
  }
  fireEvent.click(screen.getByText('Select classes'));
  fireEvent.click(screen.getByText('Select all'));
  const chips = screen.getAllByLabelText('Remove class');
  expect(chips).toHaveLength(15);
  expect(chips[0].parentElement!.parentElement!.style.height).toBe('auto');
  fireEvent.click(chips[0]);
  expect(screen.getAllByLabelText('Remove class')).toHaveLength(14);
});

test.each([
  [{ current_pin: '506343', join_date: '2026-12-28', date_of_birth: null }, ['506343', 'Not available', '28/12/2026']],
  [{ join_date: null, date_of_birth: '1990-01-05' }, ['Not available', '05/01/1990']],
])('BUG-46/47: PIN codes and DD/MM/YYYY dates %#', async (staff, expected) => {
  api = (path) => (path.includes('/profile/')
    ? { classes: [], timetable: [], attendance: [], leave: null, documents: [], document_requests: [] }
    : { id: 1, full_name: 'Test Teacher', first_name: 'Test', last_name: 'Teacher', ...staff });
  const { container } = render(<StaffProfile />);
  await screen.findByText('PIN Code (Current Address)');
  expected.forEach((text) => expect(screen.getAllByText(text).length).toBeGreaterThan(0));
  expect(container.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}|Invalid/);
});

describe('BUG-48: header avatar', () => {
  async function header(photo_url: string | null) {
    api = () => ({ photo_url });
    const { container } = render(<TeacherPortalLayout>page</TeacherPortalLayout>);
    await act(async () => undefined);
    return container.querySelector('header')!;
  }
  it('shows the uploaded photo, and initials if it cannot be displayed', async () => {
    const head = await header('http://x/media/staff/photos/p.png');
    await waitFor(() => expect(head.querySelector('img:not([alt="eSkoolia"])')).toBeTruthy());
    expect(head.querySelector('img:not([alt="eSkoolia"])')!.getAttribute('src')).toBe('blob:photo');
    fireEvent.error(head.querySelector('img:not([alt="eSkoolia"])')!);
    expect(head.querySelector('img:not([alt="eSkoolia"])')).toBeNull();
    expect(head.textContent).toContain('TT');
  });
  it('keeps initials without a photo or when it is refused', async () => {
    expect((await header(null)).querySelector('img:not([alt="eSkoolia"])')).toBeNull();
    photoStatus = 404;
    expect((await header('http://x/media/staff/photos/p.png')).querySelector('img:not([alt="eSkoolia"])')).toBeNull();
  });
});
