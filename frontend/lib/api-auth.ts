import { API_BASE_URL } from "@/lib/api";
import { ApiError } from "@/lib/api-error";
import { clearAuthTokens, getAccessToken, getRefreshToken, setAuthTokens } from "@/lib/auth";

const GENERIC_ERROR_MESSAGES = new Set([
  "invalid",
  "error",
  "validation failed",
  "bad request",
  "request failed",
  "an unexpected error occurred",
  "something went wrong",
]);

function cleanMessage(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  if (GENERIC_ERROR_MESSAGES.has(trimmed.toLowerCase())) {
    return null;
  }
  return trimmed;
}

function firstErrorMessage(value: unknown): string | null {
  if (typeof value === "string") {
    return cleanMessage(value);
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const message = firstErrorMessage(item);
      if (message) {
        return message;
      }
    }
    return null;
  }

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      const message = firstErrorMessage(record[key]);
      if (message) {
        return message;
      }
    }
  }

  return null;
}

function formatFieldName(fieldName: string): string {
  return fieldName
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function extractFieldMessage(details: unknown): string | null {
  if (!details || typeof details !== "object" || Array.isArray(details)) {
    return null;
  }

  const payload = details as Record<string, unknown>;
  for (const [field, value] of Object.entries(payload)) {
    const message = firstErrorMessage(value);
    if (!message) {
      continue;
    }
    if (field === "non_field_errors") {
      return message;
    }
    return `${formatFieldName(field)} ${message}`;
  }

  return null;
}

function extractApiErrorMessage(body: unknown, status: number): string {
  if (body && typeof body === "object") {
    const payload = body as Record<string, unknown>;

    // Check `message` first — the backend mixin already extracts the most-relevant
    // human-readable message into this field, so prefer it over field-prefixed errors.
    const fromMessage = firstErrorMessage(payload.message);
    if (fromMessage) {
      return fromMessage;
    }

    const fromErrors = extractFieldMessage(payload.errors);
    if (fromErrors) {
      return fromErrors;
    }

    const fromErrorDetails = extractFieldMessage((payload.error as Record<string, unknown> | undefined)?.details);
    if (fromErrorDetails) {
      return fromErrorDetails;
    }

    const fromErrorMessage = firstErrorMessage((payload.error as Record<string, unknown> | undefined)?.message);
    if (fromErrorMessage) {
      return fromErrorMessage;
    }

    const fromDetail = firstErrorMessage(payload.detail);
    if (fromDetail) {
      return fromDetail;
    }

    const fromNonField = firstErrorMessage(payload.non_field_errors);
    if (fromNonField) {
      return fromNonField;
    }

    const fromDetails = extractFieldMessage(payload.details);
    if (fromDetails) {
      return fromDetails;
    }

    const fromAnyField = firstErrorMessage(payload);
    if (fromAnyField) {
      return fromAnyField;
    }
  }

  return `Request failed with status ${status}`;
}

async function fetchWithRetry(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (error) {
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    const isNetworkLike = message.includes("fetch") || message.includes("network") || message.includes("failed");
    if (!isNetworkLike) {
      throw error;
    }

    // Retry once for transient browser/network failures (e.g., interrupted upload request).
    return fetch(input, init);
  }
}

// Fired before the hard /login redirect below so pages with unsaved work
// (e.g. the multi-step student enrollment form) can persist a draft and drop
// their `beforeunload` guard — otherwise the browser's native "Leave site?"
// dialog blocks this app-initiated redirect and looks like the request hung.
function redirectToLogin() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("eskoolia:session-expired"));
  window.location.href = "/login";
}

export interface RequestOptions extends RequestInit {
  /**
   * Suppress the global redirect-to-login side effect on a 401 response.
   * Use for background/non-critical calls (lookups, master data) where a stray
   * 401 shouldn't force-logout a user with an otherwise-valid session — reserve
   * the hard redirect for primary, user-initiated actions.
   */
  silent401?: boolean;
}

async function requestWithRefreshResponse(path: string, options?: RequestOptions): Promise<Response> {
  const silent401 = options?.silent401 ?? false;
  let token = getAccessToken();
  if (!token) {
    const refreshed = await refreshAccessToken(silent401);
    if (!refreshed) {
      if (!silent401) {
        redirectToLogin();
      }
      throw new Error("401");
    }
    token = refreshed;
  }

  let response = await fetchWithRetry(`${API_BASE_URL}${path}`, {
    ...options,
    headers:
      options?.body instanceof FormData
        ? withAuthHeaders(token, options?.headers)
        : withAuthHeaders(token, {
            "Content-Type": "application/json",
            ...(options?.headers as Record<string, string> | undefined),
          }),
    cache: options?.cache ?? "no-store",
  });

  if (response.status === 401) {
    const refreshed = await refreshAccessToken(silent401);
    if (!refreshed) throw new Error("401");

    response = await fetchWithRetry(`${API_BASE_URL}${path}`, {
      ...options,
      headers:
        options?.body instanceof FormData
          ? withAuthHeaders(refreshed, options?.headers)
          : withAuthHeaders(refreshed, {
              "Content-Type": "application/json",
              ...(options?.headers as Record<string, string> | undefined),
            }),
      cache: options?.cache ?? "no-store",
    });
  }

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    if (response.status === 401 && !silent401) {
      clearAuthTokens();
      redirectToLogin();
    }
    throw ApiError.from(extractApiErrorMessage(body, response.status), response.status, body);
  }

  return response;
}

// Prevents concurrent refresh attempts when multiple hooks hit 401 simultaneously.
// The HR Onboarding page fires 10+ concurrent hooks; without this lock all 10 call
// refreshAccessToken() at once — any failure in a secondary call triggers
// clearAuthTokens() + window.location redirect → spurious logout.
let _refreshLock: Promise<string | null> | null = null;

export async function refreshAccessToken(silent401 = false): Promise<string | null> {
  if (_refreshLock) return _refreshLock;
  _refreshLock = _doRefresh(silent401).finally(() => { _refreshLock = null; });
  return _refreshLock;
}

async function _doRefresh(silent401 = false): Promise<string | null> {
  const refresh = getRefreshToken();
  if (!refresh) return null;

  const res = await fetchWithRetry(`${API_BASE_URL}/api/v1/auth/refresh/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh }),
  });

  if (!res.ok) {
    if (!silent401) {
      clearAuthTokens();
      redirectToLogin();
    }
    return null;
  }

  const data = (await res.json()) as { access?: string; refresh?: string };
  if (!data.access) {
    if (!silent401) {
      clearAuthTokens();
      redirectToLogin();
    }
    return null;
  }

  setAuthTokens(data.access, data.refresh ?? refresh);
  return data.access;
}

function withAuthHeaders(token: string, headers?: HeadersInit): HeadersInit {
  const base: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (headers && typeof headers === "object" && !Array.isArray(headers)) {
    return { ...base, ...(headers as Record<string, string>) };
  }
  return base;
}

function toNumericId(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeIdsDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeIdsDeep(item));
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  const source = value as Record<string, unknown>;
  const normalized: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(source)) {
    normalized[key] = normalizeIdsDeep(item);
  }

  const currentId = toNumericId(normalized.id);
  if (currentId !== null) {
    normalized.id = currentId;
    return normalized;
  }

  const pkId = toNumericId(normalized.pk);
  if (pkId !== null) {
    normalized.id = pkId;
    return normalized;
  }

  const idLikeKeys = Object.keys(normalized).filter((key) => key.endsWith("_id") && toNumericId(normalized[key]) !== null);
  if (idLikeKeys.length === 1) {
    const key = idLikeKeys[0];
    const fallbackId = toNumericId(normalized[key]);
    if (fallbackId !== null) {
      normalized.id = fallbackId;
    }
  }

  return normalized;
}

export async function apiRequestWithRefresh<T>(path: string, options?: RequestOptions): Promise<T> {
  const response = await requestWithRefreshResponse(path, options);

  if (response.status === 204) {
    return undefined as T;
  }
  const text = await response.text();
  if (!text) {
    return undefined as T;
  }
  const parsed = JSON.parse(text) as unknown;
  return normalizeIdsDeep(parsed) as T;
}

export async function apiRequestWithRefreshResponse(path: string, options?: RequestOptions): Promise<Response> {
  return requestWithRefreshResponse(path, options);
}
