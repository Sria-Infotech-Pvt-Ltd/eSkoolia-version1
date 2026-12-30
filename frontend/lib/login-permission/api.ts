import type {
  ListParams,
  PageResult,
  LPUser,
  BulkPayload,
  CredentialResult,
  CredentialAction,
  MetaResult,
  StatusFilter,
} from './types';
import { API_BASE_URL } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';

// ── Auth helper ───────────────────────────────────────────────────────────────
function getAuthHeaders(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const token = localStorage.getItem('school_erp_access_token') || '';
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

const API_BASE = `${API_BASE_URL}/api/v1/access-control`;

// ── Public API ────────────────────────────────────────────────────────────────
export interface LoginSlip { name: string; username: string; password: string }

async function bulkAnswer<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { detail?: string; message?: string };
  if (!res.ok) throw new Error(data.detail || data.message || 'This did not work. Please try again.');
  return data;
}

export const loginPermissionApi = {
  // 0. Fetch roles, classes, sections for filter dropdowns
  async fetchMeta(): Promise<MetaResult> {
    const res = await fetch(`${API_BASE}/login-permission/meta/`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) throw new Error(`Failed to load meta (${res.status})`);
    return res.json() as Promise<MetaResult>;
  },

  // 0b. Unique people of this school holding any of the given roles
  async fetchUserCount(roleIds: string[]): Promise<number> {
    const res = await fetch(`${API_BASE}/login-permission/user-count/?role_ids=${roleIds.join(',')}`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) throw new Error(`Failed to load user count (${res.status})`);
    return ((await res.json()) as { count: number }).count;
  },

  // 1. List users (paginated)
  async listUsers(params: ListParams): Promise<PageResult> {
    const qs = new URLSearchParams({
      role: params.role,
      page: String(params.page),
      page_size: String(params.pageSize),
      ...(params.search ? { search: params.search } : {}),
      ...(params.status && params.status !== 'all'
        ? { status: params.status }
        : {}),
      ...(params.classFilter ? { class_id: params.classFilter } : {}),
      ...(params.sectionFilter ? { section_id: params.sectionFilter } : {}),
    });

    const res = await fetch(`${API_BASE}/login-permission/users/?${qs}`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) throw new Error(`Failed to list users (${res.status})`);
    return res.json() as Promise<PageResult>;
  },

  // 2. Toggle single user login access
  async toggleAccess(
    id: string,
    loginAccess: boolean
  ): Promise<{ id: string; loginAccess: boolean }> {
    const res = await fetch(`${API_BASE}/login-permission/toggle/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ id, loginAccess }),
    });
    if (!res.ok) throw new Error(`Failed to toggle access (${res.status})`);
    return res.json();
  },

  // 3. Single user credential action (reset temp password)
  async singleCredential(
    id: string,
    _action: CredentialAction,
    _initialPassword?: string
  ): Promise<CredentialResult> {
    const res = await fetch(`${API_BASE}/login-permission/reset-password/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ id }),
    });
    if (!res.ok) throw new Error(`Failed to reset the password (${res.status})`);
    return res.json() as Promise<CredentialResult>;
  },

  // 3a. Email a parent how to open their dashboard
  async shareDashboard(id: string): Promise<string> {
    const res = await fetch(`${API_BASE}/login-permission/share/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ id }),
    });
    const data = await res.json().catch(() => ({})) as { message?: string; detail?: string };
    if (!res.ok) throw new Error(data.detail || `Could not send the email (${res.status})`);
    return data.message || 'Sign-in details are on their way.';
  },

  // 3b. Set initial password (made by the server, or typed in) — only for users who never logged in
  async setInitialPassword(
    id: string,
    mode: 'default' | 'manual',
    password?: string
  ): Promise<CredentialResult> {
    const body: Record<string, string> = { id, mode };
    if (mode === 'manual' && password) body.password = password;
    const res = await fetch(`${API_BASE}/login-permission/set-initial-password/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({})) as CredentialResult & { detail?: string };
    if (!res.ok) {
      return { ok: false, passwordBackup: '', message: data.detail || `Error: ${res.status}` };
    }
    return data;
  },

  // 4. Bulk toggle login access
  async bulkAccess(payload: BulkPayload): Promise<{ affected: number }> {
    const res = await fetch(`${API_BASE}/login-permission/bulk-access/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(payload),
    });
    return bulkAnswer(res);
  },

  // 5. Bulk password reset
  async bulkReset(
    payload: Omit<BulkPayload, 'login_access'>
  ): Promise<{ affected: number; passwords: LoginSlip[] }> {
    const res = await fetch(`${API_BASE}/login-permission/bulk-reset/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(payload),
    });
    return bulkAnswer(res);
  },

  // 5b. Email many parents how to open their dashboard. The server does a few per request.
  async bulkShare(payload: Omit<BulkPayload, 'login_access'>): Promise<{ sent: number; leftOut: Array<{ name: string; problem: string }> }> {
    const sum = { sent: 0, leftOut: [] as Array<{ name: string; problem: string }> };
    for (let after: number | null = 0; after !== null;) {
      const res = await fetch(`${API_BASE}/login-permission/bulk-share/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ ...payload, after }),
      });
      const part: { sent: number; left_out: Array<{ name: string; problem: string }>; next: number | null } = await bulkAnswer(res);
      sum.sent += part.sent;
      sum.leftOut.push(...part.left_out);
      after = part.next;
    }
    return sum;
  },

  // 6. Export: everyone the filters find, page by page.
  async exportUsers(role: string, search?: string, status?: string): Promise<void> {
    const users: LPUser[] = [];
    for (let page = 1; ; page += 1) {
      const found = await loginPermissionApi.listUsers({ role: role as import('./types').Role, page, pageSize: 200, search, status: status as StatusFilter });
      users.push(...found.results);
      if (found.results.length === 0 || page >= found.totalPages) break;
    }
    downloadCsv(`login-permission-${role}.csv`, [
      { header: 'ID', value: (u) => u.staffId }, { header: 'Name', value: (u) => u.name }, { header: 'Email', value: (u) => u.email },
      { header: 'Role', value: (u) => u.role }, { header: 'Login', value: (u) => (u.loginAccess ? 'On' : 'Off') },
      { header: 'Last sign-in', value: (u) => (u.lastLogin ? new Date(u.lastLogin).toLocaleString('en-IN') : 'Never') },
    ], users);
  },
};
