/**
 * BUG-26 (onboarding draft left behind), BUG-28 (subject teacher label) and
 * BUG-29 (teacher tab count), against the real pages with a fake API.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import HrOnboardPage from '@/app/(dashboard)/hr/onboard/page';
import LoginPermissionPage from '@/app/(dashboard)/roles/login-permission/page';
import { StaffAssignmentPanels } from '@/components/academics/StaffAssignmentPanels';

type Handler = (path: string, options?: { method?: string; body?: unknown }) => { status?: number; body?: unknown };
let api: Handler;
const calls: string[] = [];

function respond(path: string, options?: { method?: string; body?: unknown }) {
  calls.push(`${options?.method ?? 'GET'} ${path}`);
  const { status = 200, body = {} } = api(path, options);
  return { ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body), blob: async () => new Blob() };
}

jest.mock('@/lib/api-auth', () => ({
  ...jest.requireActual('@/lib/api-auth'),
  apiRequestWithRefreshResponse: async (path: string, options?: object) => respond(path, options),
  apiRequestWithRefresh: async (path: string, options?: object) => {
    const res = respond(path, options);
    if (!res.ok) throw new Error('request failed');
    return res.json();
  },
}));

beforeEach(() => {
  calls.length = 0;
  window.localStorage.clear();
  URL.createObjectURL = () => 'blob:photo';
  window.scrollTo = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
});

// ── BUG-26 ───────────────────────────────────────────────────────────────────
describe('BUG-26 onboarding draft', () => {
  const SNAPSHOT_KEY = 'hr_onboard_local_draft_v1';
  const form = {
    status: 'active', first_name: 'Ravi', last_name: 'Kumar', department: '1', designation: '1', joining_date: '2025-06-02',
    bank_account_name: 'Ravi Kumar', bank_account_no: '314592653511', bank_name: 'State Bank of India', basic_salary_input: '15000',
  };
  let drafts: { id: number; draft_name: string; form_data: object; current_step: number }[];
  let createStatus: number;

  beforeEach(() => {
    createStatus = 201;
    drafts = [7, 8].map((id) => ({ id, draft_name: `Draft ${id}`, form_data: form, current_step: 10 }));
    api = (path, options) => {
      const method = options?.method ?? 'GET';
      const single = path.match(/onboard\/drafts\/(\d+)\/$/);
      if (single && method === 'DELETE') {
        drafts = drafts.filter((d) => d.id !== Number(single[1]));
        return { status: 204 };
      }
      if (path.endsWith('/onboard/drafts/')) return { body: { count: drafts.length, results: [...drafts] } };
      if (path === '/api/v1/hr/staff/' && method === 'POST') {
        return createStatus < 400
          ? { status: createStatus, body: { success: true, data: { id: 1 } } }
          : { status: createStatus, body: { success: false, message: 'Rejected', errors: {} } };
      }
      if (path.includes('/master/')) return { body: [] };
      return { body: { results: [], data: [], count: 0 } };
    };
  });

  const badge = () => document.querySelector('.onboard-hero-action-badge')?.textContent ?? null;

  async function reopenAndSubmit(draftId: number | null) {
    // What the page itself stored before a reload, or before "Save as draft & leave".
    window.localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ form, step: 10, highestStep: 10, draftId }));
    const { container } = render(<HrOnboardPage />);
    await waitFor(() => expect(badge()).toBe('2'));
    const photo = new File(['x'], 'p.png', { type: 'image/png' });
    fireEvent.change(container.querySelector('input[accept="image/jpeg,image/jpg,image/png"]')!, { target: { files: [photo] } });
    await act(async () => { fireEvent.click(screen.getByText('Submit & Onboard')); });
    await waitFor(() => expect(calls).toContain('POST /api/v1/hr/staff/'));
  }

  it('removes only its own draft and updates the count after a reopened form is submitted', async () => {
    await reopenAndSubmit(7);
    await waitFor(() => expect(badge()).toBe('1'));
    expect(drafts.map((d) => d.id)).toEqual([8]);
  });

  it('keeps every draft when the submission fails', async () => {
    createStatus = 400;
    await reopenAndSubmit(7);
    await waitFor(() => expect(screen.getByText('Submit & Onboard')).toBeEnabled());
    expect(badge()).toBe('2');
    expect(drafts.map((d) => d.id)).toEqual([7, 8]);
  });

  it('touches no draft when the form did not come from one, or its draft is gone', async () => {
    await reopenAndSubmit(999);
    await waitFor(() => expect(window.localStorage.getItem(SNAPSHOT_KEY) ?? '').not.toContain('999'));
    expect(calls.filter((c) => c.startsWith('DELETE'))).toEqual([]);
    expect(drafts).toHaveLength(2);
  });

  it('stores the draft link when a draft is loaded, so it survives a reload', async () => {
    render(<HrOnboardPage />);
    await waitFor(() => expect(badge()).toBe('2'));
    fireEvent.click(screen.getByTitle('View saved drafts'));
    fireEvent.click(screen.getAllByText(/^(Load|Continue|Resume)/)[0]);
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem(SNAPSHOT_KEY)!).draftId).toBe(7));
  });
});

// ── BUG-28 ───────────────────────────────────────────────────────────────────
describe('BUG-28 subjects with teachers', () => {
  it('counts only subjects with a teacher and updates after assigning and removing', async () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({
      id: i + 1, class_id: 1, section_id: 1, subject_id: i + 1, subject_name: `Subject ${i}`,
      teacher_id: null as number | null, teacher_name: '', academic_year_id: 1, is_optional: false,
    }));
    api = (path, options) => {
      if (path.includes('academic-years')) return { body: [{ id: 1, name: '2025-2026', is_current: true }] };
      if (path.includes('core/classes')) return { body: [{ id: 1, name: 'Grade 5', numeric_order: 5 }] };
      if (path.includes('core/sections')) return { body: [{ id: 1, school_class: 1, name: 'B' }] };
      if (path.includes('staff/teachers')) return { body: [{ id: 5, full_name: 'Ravi Kumar' }] };
      const patch = path.match(/subject-assignments\/(\d+)\/$/);
      if (patch && options?.method === 'PATCH') {
        rows[Number(patch[1]) - 1].teacher_id = JSON.parse(String(options.body)).teacher_id;
        return { body: { success: true } };
      }
      if (path.includes('subject-assignments')) return { body: rows.map((r) => ({ ...r })) };
      return { body: [] };
    };
    render(<StaffAssignmentPanels />);
    fireEvent.click(await screen.findByText('Grade 5'));
    expect(await screen.findByText(/0 of 10 subjects have teachers/)).toBeInTheDocument();

    fireEvent.click(screen.getByText('Sec B'));
    const cell = screen.getByText('Subject 0').closest('tr')!;
    fireEvent.change(cell.querySelector('select')!, { target: { value: '5' } });
    await act(async () => { fireEvent.click(cell.querySelector('button')!); });
    expect(await screen.findByText(/1 of 10 subjects have teachers/)).toBeInTheDocument();

    rows[0].teacher_id = null; // removed elsewhere, then refreshed
    await act(async () => { fireEvent.click(screen.getByText('Refresh')); });
    expect(await screen.findByText(/0 of 10 subjects have teachers/)).toBeInTheDocument();
  });
});

// ── BUG-29 ───────────────────────────────────────────────────────────────────
describe('BUG-29 teacher tab count', () => {
  it('shows the number of teachers, not the number of teacher roles', async () => {
    const requested: string[] = [];
    global.fetch = (async (url: string) => {
      requested.push(url);
      const body = url.includes('/meta/')
        ? { roles: [{ id: '3', name: 'Teacher', portalType: 'teacher' }, { id: '4', name: 'Class Teacher', portalType: 'teacher' }], classes: [], sections: [] }
        : url.includes('/user-count/') ? { count: 1 }
        : { results: [], page: 1, pageSize: 25, totalPages: 0, filteredCount: 0, counts: { total: 0, active: 0, disabled: 0 } };
      return { ok: true, status: 200, json: async () => body };
    }) as unknown as typeof fetch;
    render(<LoginPermissionPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: /^Teachers/ })).toHaveTextContent(/^Teachers\s*1$/));
    expect(requested.some((u) => u.endsWith('/user-count/?role_ids=3,4'))).toBe(true);
  });
});
