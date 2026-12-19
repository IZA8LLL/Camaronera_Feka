import { test, expect, type Page } from '@playwright/test';

// OPS-01: si el servidor no responde, la web no da la sesión por perdida. API simulada.
const sesion = { access_token: 't', token_type: 'Bearer', expires_in: 900, user: { id: '5', nombre: 'Ana', email: 'ana@example.test', tenant_id: '6' } };

async function simular(page: Page, refresh: { status: number; json: unknown }) {
  await page.route('**/auth/**', route => route.request().url().endsWith('/config')
    ? route.fulfill({ json: { turnstile_site_key: null } })
    : route.fulfill(refresh));
  await page.route('**/api/**', route => route.fulfill({ json: [] }));
}

test('al abrir la app con el servidor caído, avisa que la sesión sigue abierta', async ({ page }) => {
  await simular(page, { status: 503, json: { error: 'El servicio no está disponible' } });
  await page.goto('/#/dashboard');
  await expect(page).toHaveURL(/#\/login$/);
  await expect(page.getByRole('alert').filter({ hasText: 'Su sesión sigue abierta' })).toBeVisible();
});

test('con la sesión vencida de verdad, pide iniciar sesión como antes', async ({ page }) => {
  await simular(page, { status: 401, json: { error: 'Sesión inválida' } });
  await page.goto('/#/dashboard');
  await expect(page).toHaveURL(/#\/login$/);
  await expect(page.getByRole('status').filter({ hasText: 'Debe iniciar sesión' })).toBeVisible();
});

test('si el servidor cae a mitad de la sesión, la pantalla se queda y no vuelve al login', async ({ page }) => {
  await simular(page, { status: 200, json: sesion });
  await page.goto('/#/dashboard');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.route('**/auth/refresh', route => route.fulfill({ status: 503, json: { error: 'El servicio no está disponible' } }));
  await page.route('**/api/piscinas', route => route.fulfill({ status: 401, json: { error: 'Token inválido' } }));
  await page.goto('/#/piscinas');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/#\/piscinas$/);
});
