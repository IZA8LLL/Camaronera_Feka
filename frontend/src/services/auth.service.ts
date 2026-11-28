import { apiFetch, getAccessToken, restoreAccessToken, setAccessToken } from './api.service';
import type { AuthResponse, MeResponse, UserInfo } from '../core/models/index';

let currentUser: UserInfo | null = null;
let restorePromise: Promise<boolean> | null = null;

export function clearLegacySessionStorage(): void {
  try {
    localStorage.removeItem('access_token');
    localStorage.removeItem('user');
  } catch {
    // La sesión nueva no depende del almacenamiento del navegador.
  }
}

export function getUser(): UserInfo | null {
  return currentUser;
}

export async function isAuthenticated(): Promise<boolean> {
  if (getAccessToken()) return true;
  if (!restorePromise) {
    restorePromise = restoreAccessToken().then(data => {
      currentUser = data?.user ?? null;
      return !!data;
    }).finally(() => { restorePromise = null; });
  }
  return restorePromise;
}

export async function login(
  email: string,
  password: string,
  turnstileToken?: string,
  tenantId?: string
): Promise<AuthResponse> {
  const payload: Record<string, string> = { email, password };
  if (turnstileToken) payload.turnstile_token = turnstileToken;
  if (tenantId) payload.tenant_id = tenantId;

  const data = await apiFetch<AuthResponse>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload)
  });

  setAccessToken(data.access_token);
  currentUser = data.user;

  return data;
}

export async function fetchMe(): Promise<MeResponse> {
  return apiFetch<MeResponse>('/api/me');
}

export async function logout(): Promise<void> {
  try {
    if (await isAuthenticated()) await apiFetch('/api/logout', { method: 'POST' });
  } catch {
    // Ignorar errores de logout
  } finally {
    setAccessToken(null);
    currentUser = null;
    window.location.hash = '#/login';
  }
}
