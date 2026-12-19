import { test, expect, type Page } from '@playwright/test';

// Datos ficticios: toda la API está simulada.
const granja = '222222222222222222222222', ciclo = '333333333333333333333333';
const piscinas = ['111111111111111111111111', '777777777777777777777777'];
const formularios = [
  { ruta: 'form-agua', prefijo: 'a' }, { ruta: 'form-muestreo', prefijo: 'm' }, { ruta: 'form-alimentacion', prefijo: 'al' }
];

async function simular(page: Page, extra: Record<string, unknown> = {}) {
  await page.route('**/auth/**', route => route.fulfill({ json: route.request().url().endsWith('/config')
    ? { turnstile_site_key: null }
    : { access_token: 't', token_type: 'Bearer', expires_in: 900, user: { id: '5', nombre: 'Ana', email: 'ana@example.test', tenant_id: '6' } } }));
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    const respuestas: Record<string, unknown> = {
      '/api/piscinas': piscinas.map((id, i) => ({ id, granja_id: granja, ciclo_id: ciclo, codigo: `P-0${i + 1}`, estado: 'activa', alerta: false })),
      '/api/granjas': [{ id: granja, _id: granja, nombre: 'Granja', codigo: 'G-1' }],
      '/api/lotes': [],
      '/api/ciclos/siguiente': { year: 2026, total_registrados: 1, siguiente_codigo: 'C-2', siguiente_id: null,
        ciclos_existentes: [{ id: ciclo, codigo: 'C-1', estado: 'activo', piscina_id: url.searchParams.get('piscina_id'), granja_id: granja }] },
      ...extra
    };
    return route.fulfill({ json: respuestas[url.pathname] ?? {} });
  });
}

test.describe('hora de Ecuador', () => {
  test.use({ timezoneId: 'America/Guayaquil' });
  test('los tres formularios proponen la hora local y no la UTC', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-16T02:30:00Z')); // 21:30 del día 15 en Ecuador
    await simular(page);
    for (const { ruta, prefijo } of formularios) {
      await page.goto(`/#/${ruta}`);
      await expect(page.locator(`#${prefijo}-fecha`)).toHaveValue('2026-12-15T21:30');
    }
  });
});

test('«Volver» y «Cancelar» retroceden una sola pantalla', async ({ page }) => {
  await simular(page);
  for (const { ruta, prefijo } of formularios) {
    for (const boton of ['← Volver', 'Cancelar']) {
      await page.goto('/#/dashboard');
      await page.goto('/#/piscinas');
      await page.goto(`/#/${ruta}`);
      await expect(page.locator(`#${prefijo}-ciclo`)).toHaveValue(ciclo);
      await page.getByRole('button', { name: boton }).click();
      await expect(page).toHaveURL(/#\/piscinas$/);
      await page.waitForTimeout(150);
      await expect(page).toHaveURL(/#\/piscinas$/);
    }
  }
});

test('entrar directo a un formulario y volver lleva a las piscinas', async ({ page }) => {
  await simular(page);
  await page.goto('/#/form-agua');
  await expect(page.locator('#a-ciclo')).toHaveValue(ciclo);
  await page.getByRole('button', { name: '← Volver' }).click();
  await expect(page).toHaveURL(/#\/piscinas$/);
});

test('cambiar la fecha hace una sola consulta y una respuesta lenta no pisa a la última', async ({ page }) => {
  await simular(page);
  await page.goto('/#/form-agua');
  await expect(page.locator('#a-ciclo')).toHaveValue(ciclo);

  let consultas = 0;
  page.on('request', request => { if (request.url().includes('/ciclos/siguiente')) consultas++; });
  await page.locator('#a-fecha').fill('2026-12-01T08:00');
  await page.locator('#a-fecha').blur();
  await expect.poll(() => consultas).toBe(1);
  await page.waitForTimeout(150);
  expect(consultas).toBe(1);

  await page.route('**/api/ciclos/siguiente**', async route => {
    const piscina = new URL(route.request().url()).searchParams.get('piscina_id');
    const lenta = piscina === piscinas[1];
    if (lenta) await new Promise(resolve => setTimeout(resolve, 400));
    await route.fulfill({ json: { year: 2026, total_registrados: 1, siguiente_codigo: 'X', siguiente_id: null,
      ciclos_existentes: [{ id: lenta ? 'lento' : 'rapido', codigo: 'C', estado: 'activo', piscina_id: piscina, granja_id: granja }] } })
      .catch(() => { /* La página canceló la consulta anterior, que es lo esperado. */ });
  });
  await page.locator('#a-piscina').selectOption(piscinas[1]);
  await page.locator('#a-piscina').selectOption(piscinas[0]);
  await expect(page.locator('#a-ciclo')).toHaveValue('rapido');
  await page.waitForTimeout(500);
  await expect(page.locator('#a-ciclo')).toHaveValue('rapido');
});

test('reintentar tras un fallo de red reutiliza la clave; cambiar un dato la renueva', async ({ page }) => {
  await simular(page);
  const claves: string[] = [];
  await page.route('**/api/parametros-agua', route => {
    claves.push(route.request().headers()['idempotency-key']);
    return claves.length < 3 ? route.abort() : route.fulfill({ status: 201, json: { id: '1', alerta: false } });
  });
  await page.goto('/#/form-agua');
  await expect(page.locator('#a-ciclo')).toHaveValue(ciclo);
  for (const [campo, valor] of Object.entries({ oxigeno: '6', salinidad: '25', ph: '7.8', temp: '28', amonio: '0.2' })) {
    await page.locator(`#a-${campo}`).fill(valor);
  }
  const enviar = async (total: number) => {
    await expect(page.locator('#a-submit')).toBeEnabled();
    await page.locator('#a-submit').click();
    await expect.poll(() => claves.length).toBe(total);
  };
  await enviar(1);
  await enviar(2);
  await page.locator('#a-oxigeno').fill('6.5');
  await enviar(3);
  expect(claves[0]).toMatch(/^[a-f0-9]{32}$/);
  expect(claves[1]).toBe(claves[0]);
  expect(claves[2]).not.toBe(claves[0]);
});

test('las pantallas nuevas muestran registros, acciones y errores', async ({ page }) => {
  const cuenta = { id: 'c1', tipo: 'pagar', fecha_emision: '2026-12-01T12:00:00Z', monto_original: '255.00', saldo_pendiente: '255.00', estado: 'pendiente' };
  await simular(page, { '/api/cuentas': [cuenta], '/api/cuentas/opciones': {} });
  const claves: string[] = [];
  await page.route('**/api/cuentas/c1/abonar', route => {
    claves.push(route.request().headers()['idempotency-key']);
    if (claves.length === 1) return route.fulfill({ status: 409, json: { error: 'Saldo insuficiente' } });
    cuenta.saldo_pendiente = `${Number(cuenta.saldo_pendiente) - 100}.00`;
    return route.fulfill({ json: { id: 'c1' } });
  });
  await page.goto('/#/cuentas');
  await expect(page.locator('.extended-record')).toHaveCount(1);
  await expect(page.locator('.topbar__title')).toHaveText('Cuentas por pagar y cobrar');
  const abonar = async () => {
    await page.getByRole('button', { name: 'Registrar abono' }).click();
    await page.getByLabel('Monto').last().fill('100');
    await page.getByRole('button', { name: 'Confirmar' }).click();
  };
  await abonar();
  await expect(page.getByRole('alert')).toHaveText('Saldo insuficiente');
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.locator('.extended-record')).toContainText('155.00');
  await abonar(); // Mismo importe después de confirmado: es otro abono.
  await expect(page.locator('.extended-record')).toContainText('55.00');
  expect(claves[1]).toBe(claves[0]);
  expect(claves[2]).not.toBe(claves[1]);
});
