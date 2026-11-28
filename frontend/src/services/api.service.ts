/* Cliente HTTP compartido: token de acceso, renovación y errores de la API. */
import type { ApiError, UserInfo } from '../core/models/index';

const BASE_URL = ''; // La aplicación usa el mismo origen y el proxy local reenvía la API.

let accessToken: string | null = null;
let refreshPromise: Promise<RefreshResponse | null> | null = null;
interface RefreshResponse { access_token: string; user: UserInfo }

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function restoreAccessToken(): Promise<RefreshResponse | null> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const request = () => fetch(`${BASE_URL}/auth/refresh`, {
          method: 'POST', credentials: 'include',
          headers: { 'Content-Type': 'application/json' }
        });
        const res = navigator.locks
          ? await navigator.locks.request('by-fekas-session-refresh', request)
          : await request();
        if (!res.ok) return null;
        const data = await res.json() as RefreshResponse;
        if (!data.access_token || !data.user) return null;
        accessToken = data.access_token;
        return data;
      } catch {
        return null;
      }
    })().finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  const request = () => fetch(`${BASE_URL}${url}`, { ...options, headers, credentials: 'include' });
  let res = await request();

  // Si el token expiró, intentar refresh
  if (res.status === 401 && accessToken && url !== '/auth/login') {
    const refreshed = await restoreAccessToken();
    if (refreshed) {
      headers.set('Authorization', `Bearer ${refreshed.access_token}`);
      res = await request();
    } else {
      // Sesión expirada, redirigir al login
      accessToken = null;
      window.location.hash = '#/login';
      throw new Error('Sesión expirada');
    }
  }

  if (!res.ok) {
    const body: ApiError = await res.json().catch(() => ({ error: 'Error de conexión' }));
    throw body;
  }

  // 204 No Content
  if (res.status === 204) return undefined as T;

  return res.json();
}
