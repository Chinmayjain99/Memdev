import {
  authResponseSchema, createMemoryRequestSchema, syncBootstrapResponseSchema,
  syncChangesResponseSchema, syncMutationsResponseSchema, type AuthResponse,
  type CreateMemoryRequest, type PublicUser, type SyncMutation, type SyncMutationsResponse,
} from '@memdev/contracts';
import { defaultBlockedSiteList } from '../lib/blocked-sites';

export class ExtensionApiError extends Error {
  constructor(readonly status: number, message: string, readonly code = 'REQUEST_FAILED') { super(message); }
}

const defaultApiBaseUrl = import.meta.env.VITE_MEMDEV_API_BASE_URL ?? 'http://localhost:4000';
let accessToken: string | null = null;
let refreshPromise: Promise<PublicUser> | null = null;

async function settings(): Promise<{ apiBaseUrl: string; blockedDomains: string[] }> {
  const saved = await chrome.storage.local.get(['apiBaseUrl', 'blockedDomains']);
  const base = typeof saved.apiBaseUrl === 'string' ? saved.apiBaseUrl : defaultApiBaseUrl;
  const blockedDomains = Array.isArray(saved.blockedDomains) ? saved.blockedDomains.filter((item): item is string => typeof item === 'string') : [];
  return { apiBaseUrl: validateApiBaseUrl(base).origin, blockedDomains };
}

export async function getApiBaseUrl(): Promise<string> { return (await settings()).apiBaseUrl; }

export async function hasApiPermission(): Promise<boolean> {
  const { apiBaseUrl } = await settings();
  return chrome.permissions.contains({ origins: [`${new URL(apiBaseUrl).origin}/*`] });
}

export function validateApiBaseUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('Enter a valid API URL.'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Use an HTTPS API origin, or localhost for development.');
  }
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('Non-local API servers must use HTTPS.');
  }
  return url;
}

export async function saveApiBaseUrl(value: string): Promise<void> {
  const url = validateApiBaseUrl(value);
  const originPattern = `${url.origin}/*`;
  const granted = await chrome.permissions.request({ origins: [originPattern] });
  if (!granted) throw new Error('MemDev needs permission to contact this API origin.');
  await chrome.storage.local.set({ apiBaseUrl: url.origin });
}

export async function getBlockedDomains(): Promise<string[]> {
  const saved = await chrome.storage.local.get('blockedDomains');
  return Array.isArray(saved.blockedDomains)
    ? saved.blockedDomains.filter((item): item is string => typeof item === 'string')
    : defaultBlockedSiteList();
}
export async function saveBlockedDomains(blockedDomains: string[]): Promise<void> {
  await chrome.storage.local.set({ blockedDomains: [...new Set(blockedDomains)] });
}

async function request<T>(path: string, options: { method?: string; body?: unknown; authenticated?: boolean; retryAuth?: boolean } = {}): Promise<T> {
  const { apiBaseUrl } = await settings();
  if (!await hasApiPermission()) throw new ExtensionApiError(0, 'Save and allow the API origin in connection settings first.');
  const headers = new Headers();
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  if (options.authenticated !== false && accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  if (['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout', '/auth/logout-all'].includes(path)) {
    headers.set('X-Memdev-Request', '1');
  }
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, { method: options.method ?? 'GET', headers,
      credentials: 'include', signal: AbortSignal.timeout(20_000),
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }) });
  } catch { throw new ExtensionApiError(0, 'The API could not be reached. Check your connection.'); }
  if (response.status === 401 && options.authenticated !== false && options.retryAuth !== false) {
    try { await refreshSession(); return request<T>(path, { ...options, retryAuth: false }); }
    catch { accessToken = null; throw new ExtensionApiError(401, 'Sign in again to synchronize.'); }
  }
  if (response.status === 204) return undefined as T;
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok && !(path === '/sync/mutations' && (response.status === 400 || response.status === 409))) {
    const record = typeof payload === 'object' && payload !== null && 'error' in payload ? payload.error : null;
    const message = typeof record === 'object' && record !== null && 'message' in record && typeof record.message === 'string'
      ? record.message : response.status === 401 ? 'Sign in to continue.' : `The API returned ${response.status}.`;
    throw new ExtensionApiError(response.status, message,
      typeof record === 'object' && record !== null && 'code' in record && typeof record.code === 'string' ? record.code : 'REQUEST_FAILED');
  }
  return payload as T;
}

async function refreshSession(): Promise<PublicUser> {
  if (!refreshPromise) {
    refreshPromise = request<AuthResponse>('/auth/refresh', { method: 'POST', authenticated: false, retryAuth: false })
      .then((raw) => {
        const parsed = authResponseSchema.safeParse(raw);
        if (!parsed.success) throw new ExtensionApiError(502, 'The API returned an invalid sign-in response.');
        accessToken = parsed.data.accessToken;
        return parsed.data.user;
      }).finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

export async function signIn(email: string, password: string, register = false, displayName?: string): Promise<PublicUser> {
  const raw = await request<AuthResponse>(register ? '/auth/register' : '/auth/login', {
    method: 'POST', authenticated: false, retryAuth: false,
    body: { email, password, ...(register && displayName?.trim() ? { displayName: displayName.trim() } : {}) },
  });
  const parsed = authResponseSchema.safeParse(raw);
  if (!parsed.success) throw new ExtensionApiError(502, 'The API returned an invalid sign-in response.');
  accessToken = parsed.data.accessToken;
  return parsed.data.user;
}

export async function currentUser(): Promise<PublicUser> {
  if (!accessToken) await refreshSession();
  const raw = await request<{ user: PublicUser }>('/auth/me');
  if (!raw?.user?.id) throw new ExtensionApiError(502, 'The API returned invalid account details.');
  return raw.user;
}

export async function signOut(): Promise<void> {
  try { await request<void>('/auth/logout', { method: 'POST', authenticated: false, retryAuth: false }); }
  finally { accessToken = null; }
}

export async function bootstrap(pageToken?: string) {
  const params = new URLSearchParams({ limit: '100' });
  if (pageToken) params.set('pageToken', pageToken);
  const result = await request<unknown>(`/sync/bootstrap?${params}`);
  const parsed = syncBootstrapResponseSchema.safeParse(result);
  if (!parsed.success) throw new ExtensionApiError(502, 'The API returned an invalid bootstrap page.');
  return parsed.data;
}

export async function pullChanges(cursor: string) {
  const result = await request<unknown>(`/sync/changes?${new URLSearchParams({ cursor, limit: '100' })}`);
  const parsed = syncChangesResponseSchema.safeParse(result);
  if (!parsed.success) throw new ExtensionApiError(502, 'The API returned invalid changes.');
  return parsed.data;
}

export async function pushMutations(mutations: SyncMutation[]): Promise<SyncMutationsResponse> {
  const raw = await request<unknown>('/sync/mutations', { method: 'POST', body: { mutations } });
  const parsed = syncMutationsResponseSchema.safeParse(raw);
  if (!parsed.success) throw new ExtensionApiError(502, 'The API returned invalid mutation results.');
  return parsed.data;
}

export function validateCapture(value: unknown): CreateMemoryRequest {
  const parsed = createMemoryRequestSchema.safeParse(value);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Capture details are invalid.');
  return parsed.data;
}
