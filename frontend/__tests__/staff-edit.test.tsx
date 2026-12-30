/** Editing a saved staff member, against the real page with a fake API. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import HrOnboardPage from '@/app/(dashboard)/hr/onboard/page';

const saved = {
  id: 5, status: 'active', first_name: 'Ravi', last_name: 'Kumar', department: 1, designation: 1, role: 1, employment_type: 'Full Time', join_date: '2025-06-02',
  date_of_birth: '1990-01-01', gender: 'male', nationality: 'Indian', phone: '9812345670', personal_email: 'ravi@example.com', basic_salary: '15000.00',
  bank_account_name: 'Ravi Kumar', bank_account_no: '314592653511', bank_name: 'State Bank of India',
  staff_photo: 'http://localhost/media/staff/photos/ravi.jpg',
  probation_value: 6, probation_unit: 'months', custom_field: { probation_value: 6, probation_unit: 'months' },
};
let staff: object;
let patched: Record<string, unknown> | null;

jest.mock('@/lib/api-auth', () => {
  const respond = async (path: string, options?: { method?: string; body?: string }) => {
    let body: unknown = path.includes('/master/') ? [] : { results: [], data: [], count: 0 };
    if (path === '/api/v1/hr/staff/5/') {
      if (options?.method === 'PATCH') patched = JSON.parse(options.body ?? '{}');
      body = staff;
    }
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body), blob: async () => new Blob() };
  };
  return {
    ...jest.requireActual('@/lib/api-auth'),
    apiRequestWithRefreshResponse: respond,
    apiRequestWithRefresh: async (path: string, options?: object) => (await respond(path, options)).json(),
  };
});

const push = jest.fn();
jest.mock('next/navigation', () => ({
  ...jest.requireActual('next/navigation'),
  useRouter: () => ({ push: (to: string) => push(to), replace: jest.fn(), back: jest.fn() }),
}));

const openStep = (name: string) =>
  fireEvent.click(screen.getAllByRole('button').find((b) => b.textContent?.includes(name) && !b.textContent.includes('→'))!);

beforeEach(() => {
  staff = saved;
  patched = null;
  window.localStorage.clear();
  window.scrollTo = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
  URL.createObjectURL = () => 'blob:photo';
  window.history.replaceState({}, '', '/hr/onboard?staff_id=5');
});

test('the Role step opens for someone with a probation period', async () => {
  render(<HrOnboardPage />);
  await screen.findByDisplayValue('Ravi');
  openStep('Role & placement');
  expect(await screen.findByDisplayValue('6')).toBeInTheDocument();
});

test('saving keeps the photo: its address is not sent back as a new photo', async () => {
  render(<HrOnboardPage />);
  await screen.findByDisplayValue('Ravi');
  openStep('Review & onboard');
  fireEvent.click(await screen.findByRole('button', { name: /^Update & Onboard/ }));
  await waitFor(() => expect(patched).not.toBeNull());
  expect(patched).not.toHaveProperty('staff_photo');
  expect(patched).toMatchObject({ first_name: 'Ravi', probation_value: '6' });
  // and it goes back to the profile the edit was opened from
  await waitFor(() => expect(push).toHaveBeenCalledWith('/hr/directory?staff=5'));
});

test('a wrong PAN stops the save', async () => {
  staff = { ...saved, pan: 'ABC1' };
  render(<HrOnboardPage />);
  await screen.findByDisplayValue('Ravi');
  openStep('Review & onboard');
  fireEvent.click(await screen.findByRole('button', { name: /^Update & Onboard/ }));
  expect((await screen.findAllByText('Please enter a valid PAN number.')).length).toBeGreaterThan(0);
  expect(patched).toBeNull();
});
