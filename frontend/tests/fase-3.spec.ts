import { test, expect, type Page, type Request } from '@playwright/test';

// Datos ficticios: toda la API está simulada.
const granja = '222222222222222222222222', otraGranja = '999999999999999999999999';
const piscina = '111111111111111111111111', ciclo = '333333333333333333333333';
const ordenAjena = 'aaaaaaaaaaaaaaaaaaaaaaaa', ordenPropia = 'bbbbbbbbbbbbbbbbbbbbbbbb', ordenAprobada = 'cccccccccccccccccccccccc';
const cuenta = 'dddddddddddddddddddddddd', usuarioOtro = 'eeeeeeeeeeeeeeeeeeeeeeee', rolOperador = 'ffffffffffffffffffffffff';

type Respuesta = { status?: number; json: unknown };
async function simular(page: Page, extra: Record<string, (r: Request) => Respuesta | unknown> = {}) {
  const envios: { metodo: string; ruta: string; cuerpo: unknown }[] = [];
  await page.route('**/auth/**', route => route.fulfill({ json: route.request().url().endsWith('/config')
    ? { turnstile_site_key: null }
    : { access_token: 't', token_type: 'Bearer', expires_in: 900, user: { id: '5', nombre: 'Ana', email: 'ana@example.test', tenant_id: '6' } } }));
  await page.route('**/api/**', route => {
    const request = route.request(), url = new URL(request.url());
    const clave = `${request.method()} ${url.pathname}`;
    if (request.method() !== 'GET') envios.push({ metodo: request.method(), ruta: url.pathname + url.search, cuerpo: request.postDataJSON() });
    const base: Record<string, unknown> = {
      'GET /api/piscinas': [{ id: piscina, granja_id: granja, ciclo_id: ciclo, codigo: 'P-01', estado: 'activa', alerta: false }],
      'GET /api/granjas': [{ id: granja, _id: granja, nombre: 'Granja', codigo: 'G-1' }],
      'GET /api/ciclos/siguiente': { year: 2026, total_registrados: 1, siguiente_codigo: 'C-2', siguiente_id: null,
        ciclos_existentes: [{ id: ciclo, codigo: 'C-1', estado: 'activo', piscina_id: piscina, granja_id: granja }] },
      'GET /api/proveedores': [{ id: 'p1', nombre: 'Balanceados del Pacífico', activo: true }]
    };
    const manejador = extra[clave];
    const salida = manejador ? manejador(request) : base[clave];
    const respuesta = (salida && typeof salida === 'object' && 'json' in salida ? salida : { json: salida ?? {} }) as Respuesta;
    return route.fulfill({ status: respuesta.status ?? 200, json: respuesta.json });
  });
  return envios;
}

async function sinDesborde(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

const linea = { producto_id: 'prod1', producto: 'Balanceado 35 %', cantidad: 500, precio_unitario: 1.25 };
const ordenes = [
  { id: ordenAjena, numero_orden: 'OC-010', proveedor: 'Balanceados del Pacífico', fecha: '2026-12-10T12:00:00Z', estado: 'borrador', total: 625, propia: false, lineas: [linea] },
  { id: ordenPropia, numero_orden: 'OC-011', proveedor: 'Balanceados del Pacífico', fecha: '2026-12-11T12:00:00Z', estado: 'borrador', total: 625, propia: true, lineas: [linea] },
  { id: ordenAprobada, numero_orden: 'OC-012', proveedor: 'Balanceados del Pacífico', fecha: '2026-12-12T12:00:00Z', estado: 'aprobada', total: 1250, propia: true,
    lineas: [linea, { ...linea, producto_id: 'prod2', producto: 'Balanceado 28 %' }] }
];

test('compras: crear, aprobar lo ajeno y recibir crea un lote por línea', async ({ page }) => {
  const envios = await simular(page, {
    'GET /api/ordenes': () => ordenes,
    'GET /api/ordenes/opciones': () => ({ granjas: [{ id: granja, nombre: 'Granja' }], bodegas: [{ id: 'b1', nombre: 'Bodega central', granja_id: granja }],
      productos: [{ id: 'prod1', nombre: 'Balanceado 35 %', sku: 'B35', categoria: 'balanceado', unidad: 'kg' }],
      proveedores: [{ id: 'p1', nombre: 'Balanceados del Pacífico' }] }),
    'POST /api/ordenes': () => ({ status: 201, json: { id: 'nueva', numero: 'OC-020', total: '75.00' } }),
    [`PATCH /api/ordenes/${ordenAjena}/estado`]: () => ({ json: { id: ordenAjena, estado: 'aprobada' } }),
    [`POST /api/ordenes/${ordenAprobada}/recepcion`]: () => ({ status: 201, json: { id: ordenAprobada, estado: 'recibida' } })
  });
  await page.goto('/#/compras');
  const filas = page.getByRole('table', { name: 'Órdenes de compra' }).getByRole('row');
  await expect(filas.filter({ hasText: 'OC-010' }).getByRole('button', { name: 'Aprobar' })).toBeVisible();
  await expect(filas.filter({ hasText: 'OC-011' }).getByRole('button', { name: 'Aprobar' })).toHaveCount(0);
  await expect(filas.filter({ hasText: 'OC-011' })).toContainText('Debe aprobarla otra persona');

  await page.getByRole('button', { name: 'Nueva orden' }).click();
  await expect(page.locator('#oc-bodega')).toHaveValue('b1');
  await page.locator('#oc-numero').fill('OC-020');
  await page.locator('[data-campo="cantidad"]').fill('50');
  await page.locator('[data-campo="precio_unitario"]').fill('1.5');
  await expect(page.locator('#oc-total')).toContainText('75');
  await sinDesborde(page);
  await page.getByRole('button', { name: 'Crear orden' }).click();
  await expect(page.locator('#panel-orden')).toBeHidden();
  expect(envios.find(e => e.metodo === 'POST' && e.ruta === '/api/ordenes')?.cuerpo).toEqual({ granja_id: granja, bodega_id: 'b1', proveedor_id: 'p1',
    numero: 'OC-020', lineas: [{ producto_id: 'prod1', cantidad: 50, precio_unitario: 1.5 }] });

  await filas.filter({ hasText: 'OC-010' }).getByRole('button', { name: 'Aprobar' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Orden aprobada' })).toBeVisible();
  expect(envios.find(e => e.ruta === `/api/ordenes/${ordenAjena}/estado`)?.cuerpo).toEqual({ estado: 'aprobada' });

  await filas.filter({ hasText: 'OC-012' }).getByRole('button', { name: 'Recibir' }).click();
  const recepcion = page.getByRole('form', { name: 'Recepción de la orden OC-012' });
  await expect(recepcion.locator('[name="codigo_lote"]')).toHaveCount(2);
  await expect(recepcion.locator('[name="codigo_lote"]').first()).toBeFocused();
  await expect(recepcion.locator('[name="codigo_lote"]').nth(1)).toHaveValue('OC-012-2');
  await recepcion.locator('[name="vence_at"]').first().fill('2027-03-31');
  await sinDesborde(page);
  await recepcion.getByRole('button', { name: 'Confirmar recepción' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Orden recibida: 2 lotes en bodega' })).toBeVisible();
  const lotes = (envios.find(e => e.ruta.endsWith('/recepcion'))?.cuerpo as { lotes: { codigo_lote: string; vence_at?: string }[] }).lotes;
  expect(lotes.map(l => l.codigo_lote)).toEqual(['OC-012-1', 'OC-012-2']);
  expect(lotes[0].vence_at).toMatch(/^2027-0[34]-/);
  expect(lotes[1].vence_at).toBeUndefined();
});

test('compras: el error del servidor se muestra tal cual', async ({ page }) => {
  await simular(page, {
    'GET /api/ordenes': () => ordenes,
    [`PATCH /api/ordenes/${ordenAjena}/estado`]: () => ({ status: 403, json: { error: 'Quien crea la orden no puede aprobarla' } })
  });
  await page.goto('/#/compras');
  await page.getByRole('row').filter({ hasText: 'OC-010' }).getByRole('button', { name: 'Aprobar' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Quien crea la orden no puede aprobarla' })).toBeVisible();
});

test('alimentación: solo ofrece lotes de alimento vigentes de la granja, con producto y vencimiento', async ({ page }) => {
  let consulta = '';
  await simular(page, {
    'GET /api/lotes': request => {
      consulta = new URL(request.url()).search;
      return [
        { id: 'l1', _id: 'l1', granja_id: granja, bodega_id: 'b1', codigo_lote: 'OC-012-1', producto: 'Balanceado 35 %', cantidad_actual: 500, costo_unitario: 1.25, vence_at: '2027-03-31T12:00:00Z' },
        { id: 'l2', _id: 'l2', granja_id: otraGranja, bodega_id: 'b9', codigo_lote: 'AJENO-1', producto: 'Balanceado 28 %', cantidad_actual: 90, costo_unitario: 1, vence_at: null }
      ];
    }
  });
  await page.goto('/#/form-alimentacion');
  await expect(page.locator('#al-ciclo')).toHaveValue(ciclo);
  expect(consulta).toBe('?uso=alimentacion');
  const opciones = page.locator('#al-lote option');
  await expect(opciones).toHaveCount(1);
  await expect(opciones.first()).toHaveText(/OC-012-1 · Balanceado 35 % · saldo 500 kg · vence /);
});

test('cuentas: el abono lleva medio y referencia, y el historial se consulta', async ({ page }) => {
  const envios = await simular(page, {
    'GET /api/cuentas': () => [{ id: cuenta, tipo: 'pagar', fecha_emision: '2026-12-01T12:00:00Z', monto_original: '625.00', saldo_pendiente: '425.00', estado: 'parcial' }],
    'GET /api/cuentas/opciones': () => ({}),
    [`PATCH /api/cuentas/${cuenta}/abonar`]: () => ({ json: { id: cuenta, estado: 'parcial', saldo_pendiente: '325.00' } }),
    [`GET /api/cuentas/${cuenta}/pagos`]: () => [
      { id: 'pg1', fecha: '2026-12-05T15:00:00Z', monto: '200.00', saldo_anterior: '625.00', saldo_posterior: '425.00', medio: 'transferencia', referencia: 'TRX-881', responsable: 'Ana' }
    ]
  });
  await page.goto('/#/cuentas');
  await page.getByRole('button', { name: 'Ver abonos' }).click();
  const tabla = page.getByRole('table', { name: 'Abonos registrados' });
  await expect(tabla).toContainText('TRX-881');
  await expect(tabla).toContainText('Transferencia');
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click();

  await page.getByRole('button', { name: 'Registrar abono' }).click();
  const accion = page.getByRole('region', { name: 'Acción sobre registro' });
  await accion.locator('[name="monto"]').fill('100');
  await accion.locator('[name="medio"]').selectOption('cheque');
  await accion.locator('[name="referencia"]').fill('CH-0042');
  await accion.getByRole('button', { name: 'Confirmar' }).click();
  await expect(accion).toBeHidden();
  expect(envios.find(e => e.ruta.endsWith('/abonar'))?.cuerpo).toEqual({ monto: 100, medio: 'cheque', referencia: 'CH-0042' });
});

test('mi cuenta: valida antes de enviar y avisa cuántas sesiones cerró', async ({ page }) => {
  const envios = await simular(page, { 'POST /api/cuenta/contrasena': () => ({ json: { sesiones_cerradas: 2 } }) });
  await page.goto('/#/cuenta');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mi cuenta');
  await page.getByLabel('Contraseña actual').fill('contrasena-de-hoy');
  await page.getByLabel('Contraseña nueva', { exact: true }).fill('una frase nueva y larga');
  await page.getByLabel('Repita la contraseña nueva').fill('otra frase distinta');
  await page.getByRole('button', { name: 'Cambiar contraseña' }).click();
  await expect(page.getByRole('alert')).toHaveText('Las dos contraseñas nuevas no coinciden.');
  expect(envios).toHaveLength(0);
  await page.getByLabel('Repita la contraseña nueva').fill('una frase nueva y larga');
  await page.getByRole('button', { name: 'Cambiar contraseña' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Se cerraron 2 sesiones en otros dispositivos' })).toBeVisible();
  expect(envios[0].cuerpo).toEqual({ actual: 'contrasena-de-hoy', nueva: 'una frase nueva y larga' });
  await expect(page.getByLabel('Contraseña actual')).toHaveValue('');
  await sinDesborde(page);
});

test('usuarios: alta con roles, granjas y piscinas, y baja con cierre de sesiones', async ({ page }) => {
  const envios = await simular(page, {
    'GET /api/usuarios': () => [
      { id: '5', nombre: 'Ana', email: 'ana@example.test', activo: true, propio: true, rol_ids: [], granja_ids: [], piscina_ids: [], ultimo_acceso: null },
      { id: usuarioOtro, nombre: 'Luis', email: 'luis@example.test', activo: true, propio: false, rol_ids: [rolOperador], granja_ids: [granja], piscina_ids: [piscina], ultimo_acceso: '2026-12-18T13:00:00Z' }
    ],
    'GET /api/usuarios/opciones': () => ({ roles: [{ id: rolOperador, codigo: 'operador', nombre: 'Operador de campo' }],
      granjas: [{ id: granja, nombre: 'Granja Santa Rosa' }], piscinas: [{ id: piscina, codigo: 'P-01', granja_id: granja }] }),
    'POST /api/usuarios': () => ({ status: 201, json: { id: 'nuevo' } }),
    [`PATCH /api/usuarios/${usuarioOtro}`]: () => ({ json: { id: usuarioOtro, sesiones_cerradas: 1 } })
  });
  await page.goto('/#/usuarios');
  const luis = page.locator('.extended-record').filter({ hasText: 'luis@example.test' });
  await expect(luis).toContainText('Operador de campo');
  await expect(luis).toContainText('Granja Santa Rosa');
  await expect(page.locator('.extended-record').filter({ hasText: '(usted)' }).getByRole('button')).toHaveCount(0);

  await page.getByRole('button', { name: 'Nuevo usuario' }).click();
  const panel = page.getByRole('region', { name: 'Nuevo usuario' });
  await panel.getByLabel('Correo').fill('maria@example.test');
  await panel.getByLabel('Nombre').fill('María');
  await panel.getByLabel('Contraseña temporal').fill('contrasena-temporal-1');
  await panel.getByLabel('Operador de campo').check();
  await expect(panel.getByLabel('P-01')).toHaveCount(0);
  await panel.getByLabel('Granja Santa Rosa').check();
  await panel.getByLabel('P-01').check();
  await sinDesborde(page);
  await panel.getByRole('button', { name: 'Crear usuario' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Usuario María creado' })).toBeVisible();
  expect(envios.find(e => e.ruta === '/api/usuarios')?.cuerpo).toEqual({ nombre: 'María', email: 'maria@example.test', contrasena: 'contrasena-temporal-1',
    rol_ids: [rolOperador], granja_ids: [granja], piscina_ids: [piscina] });

  await luis.getByRole('button', { name: 'Desactivar' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Luis desactivado; sus sesiones se cerraron' })).toBeVisible();
  expect(envios.find(e => e.ruta === `/api/usuarios/${usuarioOtro}`)?.cuerpo).toEqual({ activo: false });
});

test('usuarios: sin permiso se explica en lugar de mostrar una pantalla vacía', async ({ page }) => {
  await simular(page, {
    'GET /api/usuarios': () => ({ status: 403, json: { error: 'Permiso denegado' } }),
    'GET /api/usuarios/opciones': () => ({ status: 403, json: { error: 'Permiso denegado' } })
  });
  await page.goto('/#/usuarios');
  await expect(page.getByRole('alert')).toHaveText('Su rol no permite gestionar usuarios.');
  await expect(page.getByRole('button', { name: 'Nuevo usuario' })).toHaveCount(0);
});
