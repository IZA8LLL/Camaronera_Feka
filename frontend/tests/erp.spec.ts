import { test, expect, type Page } from '@playwright/test';
import { modules } from '../src/core/extended-modules';

// Datos ficticios. Ninguna prueba se conecta a MongoDB ni envía peticiones al backend.
const ids = { piscina: '111111111111111111111111', granja: '222222222222222222222222', ciclo: '333333333333333333333333', lote: '444444444444444444444444' };
const user = { id: '555555555555555555555555', nombre: 'María Campos', email: 'maria@example.test', tenant_id: '666666666666666666666666' };
const pools = [
  { id: ids.piscina, granja_id: ids.granja, ciclo_id: ids.ciclo, codigo: 'P-01', estado: 'activa', especie: 'Camarón blanco', ciclo_codigo: 'C-2026-01', area_ha: '4.5', oxigeno_mg_l: '6.5', ph: '7.8', salinidad_ppt: '25', temperatura_c: '28', amonio_mg_l: '0.3', biomasa_kg: '12500', fca: '1.4', alerta: false, ultima_lectura_agua: '2026-11-25T10:30:00Z', biomasa_actualizada_at: '2026-11-24T09:00:00Z', fecha_ultimo_consumo: '2026-11-25T08:00:00Z' },
  { id: '777777777777777777777777', granja_id: ids.granja, ciclo_id: ids.ciclo, codigo: 'P-02', estado: 'activa', especie: 'Camarón blanco', area_ha: '3.2', oxigeno_mg_l: '3.5', ph: '7.2', biomasa_kg: '8200', fca: '1.6', alerta: true, ultima_lectura_agua: '2026-11-25T11:00:00Z', biomasa_actualizada_at: '2026-11-24T09:00:00Z', fecha_ultimo_consumo: '2026-11-25T08:00:00Z' },
  { id: '888888888888888888888888', granja_id: ids.granja, ciclo_id: null, codigo: 'P-03', estado: 'mantenimiento', area_ha: '5', alerta: false }
];

async function mockApi(page: Page, authenticated = true) {
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const modulePath = path.split('/')[2];
    const body = path === '/api/piscinas' ? pools
      : path === '/api/granjas' ? [{ id: ids.granja, _id: ids.granja, nombre: 'Granja Principal', codigo: 'G-01' }]
      : path === '/api/ciclos/siguiente' ? {
          year: 2026,
          total_registrados: 1,
          siguiente_codigo: 'C-2026-01',
          siguiente_id: ids.ciclo,
          ciclos_existentes: [{ id: ids.ciclo, codigo: 'C-2026-01', estado: 'activo', piscina_id: ids.piscina, granja_id: ids.granja }]
        }
      : path === '/api/lotes' ? [{ id: ids.lote, _id: ids.lote, codigo_lote: 'L-2026-01', cantidad_actual: 500, granja_id: ids.granja, bodega_id: 'b-01', costo_unitario: 1.5 }]
      : path === '/api/proveedores' && route.request().method() === 'GET' ? [{ id: 'provider-1', nombre: 'Balanceados del Pacífico', email_contacto: 'ventas@example.test', activo: true }]
      : path === '/api/ordenes' ? [{ numero_orden: 'OC-2026-004', fecha: '2026-10-29T12:00:00Z', estado: 'aprobada', total: 2450 }]
      : modules.some(module => module.key === modulePath) && route.request().method() === 'GET'
        ? (path.endsWith('/opciones') ? {} : [])
        : { id: 'registro-prueba', alerta: false };
    await route.fulfill({ json: body });
  });
  await page.route('**/auth/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/auth/config') return route.fulfill({ json: { turnstile_site_key: null } });
    if (path === '/auth/refresh' && !authenticated) return route.fulfill({ status: 401, json: { error: 'Sesión inválida' } });
    if (path === '/auth/logout') return route.fulfill({ status: 204, body: '' });
    return route.fulfill({ json: { access_token: 'test-token', user, token_type: 'Bearer', expires_in: 900 } });
  });
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test('tema claro predeterminado y cambio accesible sin perder el formulario', async ({ page }) => {
  await mockApi(page, false);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/#/login');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  const toggle = page.getByRole('button', { name: 'Modo oscuro', exact: true });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await page.getByLabel('Correo electrónico').fill('maria@example.test');
  await page.getByLabel('Contraseña').fill('test-password');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await expect(page.getByLabel('Correo electrónico')).toHaveValue('maria@example.test');
  await expect(page.getByLabel('Contraseña')).toHaveValue('test-password');
  await page.getByRole('button', { name: 'Iniciar Sesión' }).click();
  await expect(page).toHaveURL(/#\/dashboard$/);
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => localStorage.getItem('by-fekas-theme'))).toBe('light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('ambos temas se aplican en las pantallas sin alterar los datos', async ({ page }, info) => {
  await mockApi(page);
  await page.goto('/#/dashboard');
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await page.getByRole('button', { name: 'Modo oscuro', exact: true }).click();
    for (const path of ['dashboard', 'piscinas', 'form-agua', 'form-muestreo', 'form-alimentacion', 'compras']) {
      await page.goto(`/#/${path}`);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await noOverflow(page);
      if (path === 'dashboard') {
        await expect(page.locator('#stat-total-pools')).toHaveText('3');
        await expect(page.locator('.stat-card').nth(1)).toHaveCSS('background-color', theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(28, 34, 38)');
        await page.screenshot({ path: info.outputPath(`dashboard-${theme}.png`), fullPage: true });
      }
    }
  }
  await page.setViewportSize({ width: 320, height: 740 });
  await noOverflow(page);
  await expect(page.getByRole('button', { name: 'Modo oscuro', exact: true })).toBeVisible();
});

test('el cambio de tema funciona si se bloquea el almacenamiento', async ({ page }) => {
  await mockApi(page, false);
  await page.addInitScript(() => {
    const originalGet = Storage.prototype.getItem;
    Storage.prototype.getItem = function(key) {
      if (key === 'by-fekas-theme') throw new DOMException('Bloqueado', 'SecurityError');
      return originalGet.call(this, key);
    };
    const originalSet = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'by-fekas-theme') throw new DOMException('Bloqueado', 'SecurityError');
      originalSet.call(this, key, value);
    };
  });
  await page.goto('/#/login');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Modo oscuro', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('acceso, error recuperable y cierre de sesión', async ({ page }, info) => {
  await mockApi(page, false);
  await page.addInitScript(() => {
    localStorage.setItem('access_token', 'token-antiguo');
    localStorage.setItem('user', 'usuario-antiguo');
  });
  await page.goto('/#/login');
  expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('user'))).toBeNull();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Iniciar sesión');
  await expect(page.getByText(/Monitoreo satelital|predictivo|6\.8 mg\/L|100%/)).toHaveCount(0);
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('login.png'), fullPage: true });
  await page.getByLabel('Correo electrónico').fill('maria@example.test');
  await page.getByLabel('Contraseña').fill('test-password');
  await page.route('**/auth/login', route => route.fulfill({ status: 401, json: { error: 'Credenciales inválidas' } }));
  await page.getByRole('button', { name: 'Iniciar Sesión' }).click();
  await expect(page.getByRole('alert')).toHaveText('Credenciales inválidas');
  await expect(page.getByRole('button', { name: 'Iniciar Sesión' })).toBeEnabled();
  await page.unroute('**/auth/login');
  await page.getByRole('button', { name: 'Iniciar Sesión' }).click();
  await expect(page).toHaveURL(/#\/dashboard$/);
  expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBeNull();
  page.on('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(page).toHaveURL(/#\/login$/);
  expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBeNull();
});

test('recupera sesión tras recarga y en otra pestaña sin guardar el token', async ({ page, context }) => {
  await mockApi(page);
  await page.goto('/#/dashboard');
  await expect(page.locator('.topbar__name')).toHaveText('María Campos');
  expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBeNull();
  await page.reload();
  await expect(page.locator('#stat-total-pools')).toHaveText('3');
  const otherTab = await context.newPage();
  await mockApi(otherTab);
  await otherTab.goto('/#/piscinas');
  await expect(otherTab.locator('.pool-card')).toHaveCount(3);
  expect(await otherTab.evaluate(() => localStorage.getItem('access_token'))).toBeNull();
});

test('login envía el token real del desafío configurado', async ({ page }) => {
  await mockApi(page, false);
  await page.route('**/auth/config', route => route.fulfill({ json: { turnstile_site_key: 'clave-publica-de-ensayo' } }));
  await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', route => route.fulfill({
    contentType: 'application/javascript',
    body: 'window.turnstile={render:(_el,opts)=>{opts.callback("token-de-ensayo");return "widget-1"},reset:()=>{},remove:()=>{}};'
  }));
  await page.goto('/#/login');
  await page.getByLabel('Correo electrónico').fill('maria@example.test');
  await page.getByLabel('Contraseña').fill('test-password');
  const request = page.waitForRequest(req => req.url().endsWith('/auth/login'));
  await page.getByRole('button', { name: 'Iniciar Sesión' }).click();
  expect((await request).postDataJSON().turnstile_token).toBe('token-de-ensayo');
});

test('dashboard conserva indicadores, alertas y enlaces', async ({ page }, info) => {
  await mockApi(page);
  await page.goto('/#/dashboard');
  await expect(page.locator('#stat-total-pools')).toHaveText('3');
  await expect(page.locator('#stat-active-pools')).toHaveText('2');
  await expect(page.locator('#stat-alerts')).toHaveText('1');
  await expect(page.locator('#stat-biomass')).toHaveText((20700).toLocaleString('es-EC', { maximumFractionDigits: 0 }));
  await expect(page.locator('#dashboard-status')).toContainText('Última lectura de agua:');
  await expect(page.locator('#stat-biomass-source')).toContainText('Actualizada:');
  await expect(page.locator('.alert-tile')).toHaveCount(1);
  await expect(page.locator('.table tbody tr')).toHaveCount(3);
  await expect(page.locator('.table th').last()).toHaveText('Última lectura de agua');
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('dashboard.png'), fullPage: true });
  await page.locator('.quick-action').filter({ hasText: 'Calidad del agua' }).click();
  await expect(page.locator('#agua-form')).toBeVisible();
});

test('mediciones muestran unidad, fecha y origen con teclado y en tableta', async ({ page }) => {
  await mockApi(page);
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/#/dashboard');
  const tableRegion = page.getByRole('region', { name: 'Desplazar tabla de estado de piscinas' });
  await tableRegion.focus();
  await expect(tableRegion).toBeFocused();
  await expect(page.locator('#dashboard-status')).toContainText('2026');
  await page.getByRole('button', { name: 'Modo oscuro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const longCode = `PISCINA-${'A'.repeat(64)}`;
  await page.route('**/api/piscinas', route => route.fulfill({ json: [{ ...pools[0], codigo: longCode }] }));
  await page.goto('/#/piscinas');
  await expect(page.locator('.pool-card__code')).toHaveText(longCode);
  await expect(page.locator('.pool-card').first()).toContainText('Última lectura de agua:');
  await expect(page.locator('.pool-card').first()).toContainText('Última alimentación');
  await expect(page.locator('.pool-card').first()).toContainText('O₂ (mg/L)');
  await noOverflow(page);
  await page.setViewportSize({ width: 320, height: 740 });
  await noOverflow(page);
});

test('menú móvil accesible y navegación entre todos los módulos', async ({ page }, info) => {
  await mockApi(page);
  await page.goto('/#/dashboard');
  const toggle = page.getByRole('button', { name: 'Abrir menú' });
  if (info.project.name === 'mobile') {
    await expect(page.locator('#app-sidebar')).toHaveJSProperty('inert', true);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await page.getByRole('link', { name: 'Mi cuenta', exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'By Fekas Corp., inicio' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  }
  for (const [name, path] of [['Piscinas y estanques', '/piscinas'], ['Muestreo biométrico', '/form-muestreo'], ['Calidad del agua', '/form-agua'], ['Alimentación', '/form-alimentacion'], ['Compras y proveedores', '/compras']]) {
    if (info.project.name === 'mobile') await toggle.click();
    await page.getByRole('navigation').getByRole('link', { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#${path}$`));
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await noOverflow(page);
    await expect(page.locator('.layout__content')).toHaveJSProperty('inert', false);
  }
});

test('los nueve módulos nuevos son navegables y clientes registra datos', async ({ page }) => {
  await mockApi(page);
  for (const module of modules) {
    await page.goto(`/#/${module.key}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(module.title);
    await expect(page.getByText('No hay registros visibles en este módulo.')).toBeVisible();
    await noOverflow(page);
  }
  await page.goto('/#/clientes');
  await page.getByLabel('Código').fill('CL-TEST');
  await page.getByLabel('Razón social').fill('Empacadora de ensayo');
  await page.getByLabel('RUC').fill('1234567890123');
  const request = page.waitForRequest(req => req.url().endsWith('/api/clientes') && req.method() === 'POST');
  await page.getByRole('button', { name: 'Guardar registro' }).click();
  expect((await request).postDataJSON()).toEqual({ codigo: 'CL-TEST', nombre: 'Empacadora de ensayo', ruc: '1234567890123' });
});

const operations = [
  { path: 'form-agua', endpoint: '/api/parametros-agua', prefix: 'a', link: 'Agua', fields: { oxigeno: '6.5', salinidad: '25', ph: '7.8', temp: '28', amonio: '0.5' }, expected: { oxigeno_mg_l: 6.5, salinidad_ppt: 25, ph: 7.8, temperatura_c: 28, amonio_mg_l: 0.5 } },
  { path: 'form-muestreo', endpoint: '/api/muestreos', prefix: 'm', link: 'Muestreo', fields: { peso: '18.5', talla: '12.3', individuos: '50', biomasa: '4500', obs: 'Muestra de prueba' }, expected: { peso_promedio_g: 18.5, talla_promedio_cm: 12.3, muestra_individuos: 50, biomasa_estimada_kg: 4500, observacion: 'Muestra de prueba' } },
  { path: 'form-alimentacion', endpoint: '/api/alimentacion', prefix: 'al', link: 'Alimento', fields: { lote: ids.lote, cantidad: '125.5', fca: '1.4', biomasa: '4500', obs: 'Consumo de prueba' }, expected: { lote_id: ids.lote, cantidad_kg: 125.5, fca: 1.4, biomasa_kg: 4500, observacion: 'Consumo de prueba' } }
];
for (const operation of operations) {
  test(`${operation.path}: prellenado, validación y contrato del envío`, async ({ page }, info) => {
    await mockApi(page);
    await page.goto('/#/piscinas');
    await page.locator('.pool-card').first().getByRole('link', { name: operation.link, exact: true }).click();
    for (const key of ['granja', 'piscina', 'ciclo'] as const) await expect(page.locator(`#${operation.prefix}-${key}`)).toHaveValue(ids[key]);
    await page.locator(`#${operation.prefix}-fecha`).fill('2026-10-30T09:30');
    for (const [field, value] of Object.entries(operation.fields)) {
      const locator = page.locator(`#${operation.prefix}-${field}`);
      const tagName = await locator.evaluate(el => el.tagName.toLowerCase());
      if (tagName === 'select') {
        await locator.selectOption(value!);
      } else {
        await locator.fill(value!);
      }
    }
    if (operation.path === 'form-agua') {
      await page.locator('#a-oxigeno').fill('3.5');
      await expect(page.locator('#a-preview')).toContainText('O₂ bajo');
      await page.locator('#a-oxigeno').fill('31');
      expect(await page.locator('#a-oxigeno').evaluate((input: HTMLInputElement) => input.validity.rangeOverflow)).toBe(true);
      await page.locator('#a-oxigeno').fill('6.5');
      await expect(page.locator('#a-preview')).toBeHidden();
    }
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`${operation.path}.png`), fullPage: true });
    expect(await page.locator('form').evaluate((form: HTMLFormElement) => form.checkValidity())).toBe(true);
    const request = page.waitForRequest(request => request.url().endsWith(operation.endpoint) && request.method() === 'POST');
    await page.locator(`#${operation.prefix}-submit`).click();
    const sent = await request;
    expect(sent.postDataJSON()).toEqual({ ...operation.expected, granja_id: ids.granja, piscina_id: ids.piscina, ciclo_id: ids.ciclo, fecha: await page.evaluate(() => new Date('2026-10-30T09:30').toISOString()) });
    expect(sent.headers().authorization).toBe('Bearer test-token');
    await expect(page.locator('.toast--success')).toBeVisible();
  });
}

test('crear un ciclo exige una acción explícita', async ({ page }) => {
  await mockApi(page);
  let creations = 0;
  await page.route('**/api/ciclos**', async route => {
    if (route.request().method() === 'POST') {
      creations += 1;
      await route.fulfill({ status: 201, json: { id: ids.ciclo, codigo: 'CIC-2026-P01' } });
      return;
    }
    await route.fulfill({ json: {
      year: 2026, total_registrados: creations, siguiente_codigo: 'CIC-2026-P01', siguiente_id: null,
      ciclos_existentes: creations ? [{ id: ids.ciclo, codigo: 'CIC-2026-P01', estado: 'activo', piscina_id: ids.piscina, granja_id: ids.granja }] : []
    } });
  });
  await page.goto('/#/piscinas');
  await page.locator('.pool-card').first().getByRole('link', { name: 'Agua', exact: true }).click();
  await expect(page.locator('#a-ciclo')).toHaveValue('');
  await expect(page.locator('#a-crear-ciclo')).toBeVisible();
  expect(creations).toBe(0);
  await page.locator('#a-crear-ciclo').click();
  await expect(page.locator('#a-ciclo')).toHaveValue(ids.ciclo);
  await expect(page.locator('#a-crear-ciclo')).toBeHidden();
  expect(creations).toBe(1);
});

test('compras mantiene el formulario de proveedor y sus datos', async ({ page }, info) => {
  await mockApi(page);
  await page.goto('/#/compras');
  await expect(page.getByText('OC-2026-004')).toBeVisible();
  await page.getByRole('button', { name: 'Nuevo proveedor' }).click();
  await expect(page.locator('#prov-codigo')).toBeFocused();
  await page.locator('#prov-codigo').fill('PROV-9');
  await page.locator('#prov-nombre').fill('Proveedor de prueba');
  await page.locator('#prov-ruc').fill('0991234567001');
  await page.locator('#prov-contacto').fill('Ana');
  await page.locator('#prov-cuenta').fill('1234567890');
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('compras.png'), fullPage: true });
  const request = page.waitForRequest(request => request.url().endsWith('/api/proveedores') && request.method() === 'POST');
  await page.getByRole('button', { name: 'Guardar proveedor' }).click();
  expect((await request).postDataJSON()).toEqual({ codigo: 'PROV-9', nombre: 'Proveedor de prueba', ruc: '0991234567001', contacto: 'Ana', cuenta_bancaria: '1234567890' });
  await expect(page.locator('#modal-prov')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Nuevo proveedor' })).toHaveAttribute('aria-expanded', 'false');
});

test('datos vacíos, errores y texto dinámico seguro', async ({ page }) => {
  await mockApi(page);
  await page.route('**/api/piscinas', route => route.fulfill({ json: [] }));
  await page.goto('/#/dashboard');
  await expect(page.getByText('No hay piscinas registradas', { exact: true })).toBeVisible();
  await page.goto('/#/piscinas');
  await expect(page.getByText('No hay piscinas asignadas a tu cuenta.')).toBeVisible();
  await page.route('**/api/piscinas', route => route.fulfill({ status: 500, json: { error: 'Error de prueba' } }));
  await page.goto('/#/dashboard');
  await expect(page.getByText('Sin datos disponibles.')).toBeVisible();
  await expect(page.locator('#dashboard-status')).toContainText('No se pudieron cargar');
  await page.goto('/#/form-agua?codigo=' + encodeURIComponent('<img src=x onerror=alert(1)>') + '&granja=' + encodeURIComponent('" autofocus onfocus="alert(1)'));
  await expect(page.getByRole('heading', { level: 1 })).toContainText('<img src=x onerror=alert(1)>');
  await expect(page.locator('#router-outlet img')).toHaveCount(0);
  expect(await page.locator('#a-granja').getAttribute('onfocus')).toBeNull();
});

test('pantallas sin desbordamiento a 320px y con movimiento reducido', async ({ page }) => {
  await mockApi(page);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const path of ['dashboard', 'piscinas', 'form-agua', 'form-muestreo', 'form-alimentacion', 'compras']) {
    await page.goto(`/#/${path}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    if (path === 'piscinas') await expect(page.locator('.pool-card')).toHaveCount(3);
    if (path === 'dashboard') await expect(page.locator('#stat-total-pools')).toHaveText('3');
    if (path === 'compras') await expect(page.getByText('OC-2026-004')).toBeVisible();
    await noOverflow(page);
  }
});
