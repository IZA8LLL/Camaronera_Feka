import { test, expect, type Page } from '@playwright/test';

// API e imágenes de fondo simuladas: ninguna prueba sale a Internet.
const granjas = ['a', 'b'].map((x, i) => ({ id: x.repeat(24), codigo: `G-${i + 1}`, nombre: `Granja ${i ? 'Sur' : 'Norte'}`, ubicacion: 'El Oro',
  centro: [-80.02 + i * .05, -3.42], centro_aproximado: false, piscinas: 2 - i, trazadas: 1 }));
const ficha = (id: string, codigo: string, granja: number, extra = {}) => ({ id: id.repeat(24), codigo, granja_id: granjas[granja].id, granja_nombre: granjas[granja].nombre,
  estado: 'activa', area_ha: '4.50', ciclo_id: null, ciclo_codigo: null, especie: null, biomasa_kg: null, oxigeno_mg_l: null, ph: null, alerta: false, ultima_lectura_agua: null, ...extra });
const trazada = (datos: ReturnType<typeof ficha>, lng: number, origen = 'automatico') => {
  const [o, e, s, n] = [lng - .001, lng + .001, -3.421, -3.419];
  return { type: 'Feature', id: datos.id, geometry: { type: 'Polygon', coordinates: [[[o, s], [e, s], [e, n], [o, n], [o, s]]] },
    properties: { ...datos, area_trazada_ha: 4.94, centro: [lng, -3.42], trazado_origen: origen } };
};
const peligrosa = '<img src=x onerror="window.atacado=1">';

async function simular(page: Page, { puede = true, features = [
  trazada(ficha('1', 'P-01', 0, { alerta: true, ciclo_id: '9'.repeat(24), ciclo_codigo: 'C-1', oxigeno_mg_l: '3.10' }), -80.02),
  trazada(ficha('2', peligrosa, 1, { estado: 'mantenimiento' }), -79.97, 'manual')
] } = {}) {
  const mapa = { type: 'FeatureCollection', features, granjas, sin_trazar: [ficha('3', 'P-03', 0)], puede_trazar: puede };
  await page.route(/arcgisonline|openstreetmap/, route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#345"/></svg>' }));
  await page.route('**/auth/**', route => route.fulfill({ json: route.request().url().endsWith('/config') ? { turnstile_site_key: null }
    : { access_token: 't', token_type: 'Bearer', expires_in: 900, user: { id: '5', nombre: 'Ana', email: 'ana@example.test', tenant_id: '6' } } }));
  await page.route('**/api/**', route => route.fulfill({ json: new URL(route.request().url()).pathname === '/api/mapa' ? mapa : {} }));
  return mapa;
}
const lista = (page: Page) => page.locator('.mapa-lista button');
const tocar = async (page: Page, puntos: [number, number][]) => {
  for (const [x, y] of puntos) {
    const caja = (await page.locator('.mapa-lienzo').boundingBox())!;
    await page.locator('.mapa-lienzo').click({ position: { x: caja.width * x, y: caja.height * y } });
  }
};
const CUADRO: [number, number][] = [[.35, .45], [.65, .45], [.65, .7], [.35, .7]];

test('muestra las piscinas, su ficha y filtra por granja sin ejecutar texto ajeno', async ({ page }) => {
  await simular(page);
  await page.goto('/#/piscinas');
  await page.getByRole('link', { name: 'Ver en el mapa' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mapa de piscinas');
  await expect(lista(page)).toHaveCount(3);
  await expect(page.locator('.leaflet-overlay-pane path')).toHaveCount(2);

  await page.getByLabel('Granja').selectOption(granjas[1].id);
  await expect(lista(page)).toHaveCount(1);
  await expect(page.locator('.leaflet-overlay-pane path')).toHaveCount(1);
  await expect(page.locator('.mapa-rotulo')).toHaveCount(1); // Los anteriores se desvanecen en 0,2 s.
  await expect(page.locator('.mapa-rotulo')).toHaveText(peligrosa);
  expect(await page.evaluate(() => 'atacado' in window)).toBe(false);

  await page.getByLabel('Granja').selectOption('');
  await lista(page).filter({ hasText: 'P-01' }).click();
  const panel = page.getByRole('complementary', { name: 'Piscinas' });
  await expect(panel).toContainText('Alerta de agua');
  await expect(panel).toContainText('4,94 ha');
  await expect(panel).toContainText('Posición aproximada');
  await expect(panel.getByRole('link', { name: 'Agua' })).toHaveAttribute('href', new RegExp(`form-agua\\?piscina=${'1'.repeat(24)}`));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('traza una piscina nueva, avisa del rechazo y la guarda cerrada', async ({ page }) => {
  const mapa = await simular(page);
  const envios: { cuerpo: { geometria: { coordinates: number[][][] } }; clave: string }[] = [];
  await page.route('**/api/piscinas/*/trazado', async route => {
    envios.push({ cuerpo: route.request().postDataJSON(), clave: route.request().headers()['idempotency-key'] });
    if (envios.length === 1) return route.fulfill({ status: 409, json: { error: 'El trazado se superpone con la piscina P-01' } });
    mapa.features.push(trazada(ficha('3', 'P-03', 0), -80.015, 'manual'));
    mapa.sin_trazar = [];
    return route.fulfill({ json: { id: '3'.repeat(24), area_trazada_ha: 2.5 } });
  });
  await page.goto('/#/mapa');
  await lista(page).filter({ hasText: 'P-03' }).click();
  await page.getByRole('button', { name: 'Trazar en el mapa' }).click();
  const guardar = page.getByRole('button', { name: 'Guardar trazado' });
  await expect(guardar).toBeDisabled();
  await tocar(page, CUADRO);
  await expect(page.locator('.punto--vertice')).toHaveCount(4);
  await expect(page.locator('.mapa-edicion__area')).toContainText(' ha');

  await guardar.click();
  await expect(page.getByRole('alert')).toContainText('se superpone con la piscina P-01');
  await expect(page.locator('.punto--vertice')).toHaveCount(4); // No se pierde lo dibujado.
  await guardar.click();
  await expect(page.locator('.toast--success')).toContainText('P-03 guardada: 2,5 ha');
  await expect(page.locator('.mapa-edicion')).toHaveCount(0);
  await expect(page.locator('.leaflet-overlay-pane path')).toHaveCount(3);

  const [anillo] = envios[1].cuerpo.geometria.coordinates;
  expect(anillo).toHaveLength(5);
  expect(anillo[4]).toEqual(anillo[0]);
  for (const [lng, lat] of anillo) { expect(lng).toBeLessThan(-79); expect(lat).toBeGreaterThan(-5); }
  expect(envios[1].clave).toBe(envios[0].clave);
});

test('corregir: mover con el teclado, añadir y quitar puntos, y cancelar lo deja como estaba', async ({ page }) => {
  await simular(page);
  await page.goto('/#/mapa');
  await lista(page).filter({ hasText: 'P-01' }).click();
  await page.getByRole('button', { name: 'Corregir trazado' }).click();
  await expect(page.locator('.punto--vertice')).toHaveCount(4);
  const area = page.locator('.mapa-edicion__area'), inicial = await area.textContent();
  await page.locator('.punto--vertice').nth(1).focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await expect(area).not.toHaveText(inicial!);

  await page.locator('.punto--intermedio').first().click();
  await expect(page.locator('.punto--vertice')).toHaveCount(5);
  await expect(page.getByRole('button', { name: 'Quitar punto elegido' })).toBeDisabled();
  await page.locator('.punto--vertice').nth(1).click();
  await page.getByRole('button', { name: 'Quitar punto elegido' }).click();
  await expect(page.locator('.punto--vertice')).toHaveCount(4);
  await page.getByRole('button', { name: 'Cancelar' }).click();
  await expect(page.locator('.punto')).toHaveCount(0);
  await expect(page.locator('.leaflet-overlay-pane path')).toHaveCount(2);
});

test('quitar del mapa pide confirmación y quien solo lee no ve las acciones', async ({ page }) => {
  await simular(page);
  let borrados = 0;
  await page.route('**/api/piscinas/*/trazado', route => { borrados++; return route.fulfill({ json: { id: '1' } }); });
  await page.goto('/#/mapa');
  await lista(page).filter({ hasText: 'P-01' }).click();
  await page.getByRole('button', { name: 'Quitar del mapa' }).click();
  expect(borrados).toBe(0);
  await page.getByRole('button', { name: 'Sí, quitar' }).click();
  await expect.poll(() => borrados).toBe(1);

  await page.unrouteAll();
  await simular(page, { puede: false });
  await page.reload();
  await lista(page).filter({ hasText: 'P-01' }).click();
  await expect(page.getByRole('link', { name: 'Agua', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /trazado|Trazar|Quitar/ })).toHaveCount(0);
});

test('sin imagen de fondo o sin API, la pantalla lo explica', async ({ page }) => {
  await simular(page);
  await page.route(/arcgisonline/, route => route.abort());
  await page.goto('/#/mapa');
  await expect(page.getByText('No se pudo cargar la imagen de fondo')).toBeVisible();
  await expect(page.locator('.leaflet-overlay-pane path')).toHaveCount(2);

  await page.route('**/api/mapa', route => route.fulfill({ status: 500, json: { error: 'Error interno' } }));
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('Error interno');
  await page.route('**/api/mapa', route => route.fallback());
  await page.unroute('**/api/mapa');
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(lista(page)).toHaveCount(3);
});

test.describe('ubicación', () => {
  test.use({ permissions: ['geolocation'], geolocation: { longitude: -80.02, latitude: -3.42 } });
  test('indica la piscina donde está la persona', async ({ page }) => {
    await simular(page);
    let consulta = '';
    await page.route('**/api/mapa/cercanas**', route => { consulta = new URL(route.request().url()).search; return route.fulfill({ json: [{ ...ficha('1', 'P-01', 0), distancia_m: 0 }] }); });
    await page.goto('/#/mapa');
    await page.getByRole('button', { name: 'Dónde estoy' }).click();
    await expect(page.locator('.toast')).toHaveText('Estás en la piscina P-01.');
    expect(consulta).toContain('lng=-80.020000&lat=-3.420000');
  });
});

test('elegir y editar sin pausa lleva el mapa a la piscina', async ({ page }) => {
  await simular(page);
  await page.goto('/#/mapa');
  await expect(lista(page)).toHaveCount(3);
  // Todo en el mismo instante, como un toque rápido en un equipo lento.
  await page.evaluate(async () => {
    const pulsar = (texto: string) => [...document.querySelectorAll('button')].find(b => b.textContent!.includes(texto))!.click();
    const granja = document.querySelector<HTMLSelectElement>('#mapa-granja')!;
    granja.value = granja.options[1].value;
    granja.dispatchEvent(new Event('change'));
    await new Promise(requestAnimationFrame);
    pulsar('P-01');
    await new Promise(requestAnimationFrame);
    pulsar('Corregir trazado');
  });
  const [a, b] = [await page.locator('.punto--vertice').nth(0).boundingBox(), await page.locator('.punto--vertice').nth(1).boundingBox()];
  expect(Math.hypot(a!.x - b!.x, a!.y - b!.y)).toBeGreaterThan(80);
});
