import { test, expect, request as solicitudes, type Page, type APIRequestContext } from '@playwright/test';
import { CLAVE_E2E } from '../playwright.real.config';

/* TEST-01: interfaz + API + MongoDB reales. Si un contrato entre la web y la API se rompe (como el alta
   de proveedores de COD-04), estas pruebas fallan aunque las simuladas sigan en verde. */
const CORREO = 'admin@fekascorp.com';
const API = 'http://127.0.0.1:3100';

// Fecha para un campo datetime-local: hace 30 minutos, en la hora del navegador.
const haceMediaHora = () => {
  const d = new Date(Date.now() - 30 * 60_000);
  const dos = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}T${dos(d.getHours())}:${dos(d.getMinutes())}`;
};

// El login admite 5 intentos por correo cada 15 minutos (SEC-12): se entra una vez por la web y una
// por la API, y los recorridos comparten esa sesión, en orden.
test.describe.configure({ mode: 'serial' });
let page: Page;
let api: APIRequestContext;
let token = '';

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await entrar(page);
  api = await solicitudes.newContext();
  const login = await api.post(`${API}/auth/login`, { data: { email: CORREO, password: CLAVE_E2E } });
  expect(login.ok()).toBe(true);
  token = (await login.json()).access_token;
});
test.afterAll(async () => { await page?.close(); await api?.dispose(); });

async function entrar(page: Page) {
  await page.goto('/#/login');
  await page.getByLabel('Correo electrónico').fill(CORREO);
  await page.getByLabel('Contraseña').fill(CLAVE_E2E);
  await page.getByRole('button', { name: 'Iniciar Sesión' }).click();
  await expect(page).toHaveURL(/#\/dashboard/);
}

// Consulta directa a la API, para comprobar lo que quedó guardado.
async function consultar(ruta: string) {
  const r = await api.get(`${API}${ruta}`, { headers: { authorization: `Bearer ${token}` } });
  expect(r.ok()).toBe(true);
  return r.json();
}

// Una piscina con ciclo activo, para los formularios de campo.
async function piscinaConCiclo() {
  const piscinas = await consultar('/api/piscinas');
  const p = piscinas.find((x: { ciclo_id: string | null }) => x.ciclo_id);
  expect(p, 'los datos de muestra traen piscinas con ciclo activo').toBeTruthy();
  return p as { codigo: string; ciclo_id: string };
}

test('login real y panel con datos de la base', async () => {
  await page.goto('/#/piscinas');
  await expect(page.locator('.pool-card').first()).toBeVisible();
  expect(await page.locator('.pool-card').count()).toBeGreaterThan(5);
});

test('alta de proveedor: la API acepta lo que envía la web (COD-04)', async () => {
  await page.goto('/#/compras');
  await page.getByRole('button', { name: 'Nuevo proveedor' }).click();
  const codigo = `PROV-E2E-${Date.now() % 100000}`;
  await page.locator('#prov-codigo').fill(codigo);
  await page.locator('#prov-nombre').fill('Proveedor de punta a punta');
  await page.locator('#prov-ruc').fill('0991234567001');
  await page.locator('#prov-contacto').fill('Compras');
  await page.locator('#prov-cuenta').fill('2200334455');
  await page.getByRole('button', { name: 'Guardar proveedor' }).click();
  await expect(page.locator('.toast--success').filter({ hasText: 'Proveedor registrado' })).toBeVisible();
  const proveedores = await consultar('/api/proveedores');
  expect(proveedores.some((p: { codigo: string }) => p.codigo === codigo)).toBe(true);
});

test('parámetros de agua: se guardan y el panel muestra la lectura nueva', async () => {
  const piscina = await piscinaConCiclo();
  await page.goto('/#/piscinas');
  await page.locator('.pool-card').filter({ hasText: piscina.codigo }).getByRole('link', { name: 'Agua', exact: true }).click();
  await expect(page.locator('#a-ciclo')).toHaveValue(piscina.ciclo_id);
  await page.locator('#a-fecha').fill(haceMediaHora());
  for (const [campo, valor] of Object.entries({ oxigeno: '6.4', salinidad: '24', ph: '7.9', temp: '28.5', amonio: '0.3' })) {
    await page.locator(`#a-${campo}`).fill(valor);
  }
  await page.locator('#a-submit').click();
  await expect(page.locator('.toast--success').filter({ hasText: 'Parámetros de agua registrados' })).toBeVisible();
  const despues = (await consultar('/api/piscinas')).find((p: { codigo: string }) => p.codigo === piscina.codigo);
  expect(Number(despues.oxigeno_mg_l)).toBe(6.4);
});

test('alimentación: descuenta el inventario del lote usado', async () => {
  const piscina = await piscinaConCiclo();
  await page.goto('/#/piscinas');
  await page.locator('.pool-card').filter({ hasText: piscina.codigo }).getByRole('link', { name: 'Alimento', exact: true }).click();
  await expect(page.locator('#al-ciclo')).toHaveValue(piscina.ciclo_id);
  const lote = page.locator('#al-lote');
  const opcion = lote.locator('option:not([disabled])').first();
  await expect(opcion).toBeAttached();
  const idLote = await opcion.getAttribute('value');
  const saldoAntes = Number(/saldo ([\d.]+) kg/.exec((await opcion.textContent()) || '')?.[1]);
  expect(saldoAntes).toBeGreaterThan(10);
  await lote.selectOption(idLote!);
  await page.locator('#al-fecha').fill(haceMediaHora());
  await page.locator('#al-cantidad').fill('10');
  await page.locator('#al-submit').click();
  await expect(page.locator('.toast--success').filter({ hasText: 'inventario actualizado' })).toBeVisible();

  const lotes: { id: string; cantidad_actual: string }[] = await consultar('/api/lotes');
  const usado = lotes.find(l => l.id === idLote);
  expect(Number(usado?.cantidad_actual)).toBeCloseTo(saldoAntes - 10, 2);
});
