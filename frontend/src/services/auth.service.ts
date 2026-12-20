import { apiFetch, clienteWeb, getAccessToken, restoreAccessToken } from './api.service';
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
  const data = await clienteWeb.entrar({
    email, password,
    ...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
    ...(tenantId ? { tenant_id: tenantId } : {})
  });
  currentUser = data.user;
  return data;
}

export async function fetchMe(): Promise<MeResponse> {
  return apiFetch<MeResponse>('/api/me');
}

/** Cierra la sesión en el servidor si hay red; en el navegador se cierra siempre y vuelve al login. */
export async function logout(): Promise<void> {
  currentUser = null;
  await clienteWeb.salir();
}
