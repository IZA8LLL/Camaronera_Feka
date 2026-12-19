'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearEscenario } = require('../test-support/escenario');
const { areaHa, solape, seCruza, centroide, planoLocal } = require('../src/services/geometria.service');

const cuadrado = (lng, lat, lado = 200) => {
  const plano = planoLocal([lng, lat]), m = lado / 2;
  const puntos = [[-m, -m], [m, -m], [m, m], [-m, m], [-m, -m]].map(plano.aGrados);
  return { type: 'Polygon', coordinates: [puntos] };
};

test('geometría: área, cruces y solape', () => {
  const a = cuadrado(-80, -3.4);
  assert.ok(Math.abs(areaHa(a) - 4) < 0.001);
  assert.equal(seCruza(a.coordinates[0]), false);
  const [p, q, r, s] = a.coordinates[0];
  assert.equal(seCruza([p, r, q, s, p]), true);
  const contiguo = cuadrado(planoLocal([-80, -3.4]).aGrados([200, 0])[0], -3.4);
  assert.ok(solape(a, contiguo) < 0.001);
  assert.ok(solape(a, cuadrado(-80, -3.4, 100)) > 0.95);
});

test('mapa: trazado, alcance y búsqueda por cercanía', async t => {
  const { db, ids, api } = await crearEscenario(t);
  const trazar = (quien, piscina, geometria) => api(quien, 'PUT', `/api/piscinas/${ids[piscina]}/trazado`, { geometria });

  await t.test('el trazado automático ubica cada piscina con su área, sin solapes y una sola vez', async () => {
    const primero = await api('admin', 'POST', '/api/mapa/trazado-automatico', {});
    assert.equal(primero.data.trazadas, 3);
    assert.equal((await api('admin', 'POST', '/api/mapa/trazado-automatico', {})).data.trazadas, 0);
    const mapa = (await api('admin', 'GET', '/api/mapa')).data;
    assert.equal(mapa.type, 'FeatureCollection');
    assert.deepEqual(mapa.features.map(x => x.properties.codigo), ['P-1', 'P-2', 'P-3']);
    for (const { geometry, properties } of mapa.features) {
      assert.ok(Math.abs(properties.area_trazada_ha - Number(properties.area_ha)) <= 0.01, properties.codigo);
      const [lng, lat] = centroide(geometry);
      assert.ok(lng > -80.35 && lng < -79.75 && lat > -3.6 && lat < -3.05, 'dentro de El Oro');
    }
    for (const a of mapa.features) for (const b of mapa.features) {
      if (a.id !== b.id) assert.equal(solape(a.geometry, b.geometry), 0);
    }
    assert.equal(await db.collection('piscinas_estanques').countDocuments({ tenant_id: ids.otroTenant, geometria: { $exists: true } }), 0);
  });

  await t.test('cada usuario ve y edita solo sus piscinas', async () => {
    const mapa = (await api('lector', 'GET', '/api/mapa')).data;
    assert.deepEqual(mapa.features.map(x => x.properties.codigo), ['P-1']);
    assert.equal(mapa.puede_trazar, false);
    assert.equal((await trazar('lector', 'piscina', cuadrado(-80.2, -3.5))).status, 403);
    assert.equal((await trazar('operador', 'piscinaB', cuadrado(-80.2, -3.5))).status, 404);
    assert.equal((await trazar('admin', 'piscinaAjena', cuadrado(-80.2, -3.5))).status, 404);
  });

  await t.test('guarda un trazado manual y rechaza los que pisan otra piscina', async () => {
    const guardado = await trazar('operador', 'piscina', cuadrado(-80.2, -3.5));
    assert.equal(guardado.status, 200);
    assert.equal(guardado.data.area_trazada_ha, 4);
    const choque = await trazar('admin', 'piscinaC', cuadrado(-80.2, -3.5, 150));
    assert.equal(choque.status, 409);
    assert.match(choque.data.error, /P-1/);
    const alLado = planoLocal([-80.2, -3.5]).aGrados([200, 0]);
    assert.equal((await trazar('admin', 'piscinaC', cuadrado(...alLado))).status, 200);
    assert.ok(await db.collection('logs_auditoria').findOne({ accion: 'trazar', recurso_id: ids.piscinaC }));
  });

  await t.test('rechaza geometrías inválidas', async () => {
    const [p, q, r, s] = cuadrado(-80.2, -3.5).coordinates[0];
    const malas = [
      [p, r, q, s, p],                              // lados cruzados
      [p, q, r, s],                                 // sin cerrar
      [p, q, p],                                    // menos de tres vértices
      [p, q, r, s, p].map(([lng, lat]) => [lat, lng]), // latitud y longitud invertidas
      cuadrado(-80.2, -3.5, 5).coordinates[0],      // demasiado pequeña
      cuadrado(-80.2, -3.5, 3000).coordinates[0]    // demasiado grande
    ];
    for (const anillo of malas) {
      assert.equal((await trazar('admin', 'piscina', { type: 'Polygon', coordinates: [anillo] })).status, 400);
    }
    assert.equal((await trazar('admin', 'piscina', { type: 'Point', coordinates: p })).status, 400);
  });

  await t.test('encuentra la piscina donde está parada la persona', async () => {
    const dentro = (await api('operador', 'GET', '/api/mapa/cercanas?lng=-80.2&lat=-3.5&radio_m=500')).data;
    assert.deepEqual(dentro.map(x => [x.codigo, x.distancia_m]), [['P-1', 0]]);
    const todas = (await api('admin', 'GET', '/api/mapa/cercanas?lng=-80.2&lat=-3.5&radio_m=500')).data;
    assert.deepEqual(todas.map(x => x.codigo), ['P-1', 'P-3']);
    assert.equal((await api('admin', 'GET', '/api/mapa/cercanas?lng=200&lat=0')).status, 400);
  });

  await t.test('borra el trazado sin tocar la ficha', async () => {
    assert.equal((await api('admin', 'DELETE', `/api/piscinas/${ids.piscinaC}/trazado`)).status, 200);
    const mapa = (await api('admin', 'GET', '/api/mapa')).data;
    assert.deepEqual(mapa.sin_trazar.map(x => x.codigo), ['P-3']);
    assert.equal(mapa.sin_trazar[0].area_ha, '2.00');
  });

  await t.test('la preparación de la base es repetible y amplía un validador estricto', async () => {
    const { prepararMapa } = require('../src/db/mapa.migracion');
    assert.deepEqual(await prepararMapa(db), []);
    const properties = Object.fromEntries(['_id', 'tenant_id', 'granja_id', 'codigo', 'area_ha', 'estado', 'updated_at'].map(x => [x, {}]));
    await db.command({ collMod: 'piscinas_estanques', validator: { $jsonSchema: { additionalProperties: false, properties } } });
    const consola = console.error;
    console.error = () => {};
    try { assert.equal((await api('admin', 'POST', '/api/mapa/trazado-automatico', {})).status, 409); }
    finally { console.error = consola; }
    assert.equal((await prepararMapa(db)).length, 1);
    assert.equal((await prepararMapa(db, { aplicar: true })).length, 1, 'la simulación no cambia nada');
    assert.deepEqual(await prepararMapa(db), []);
    assert.equal((await api('admin', 'POST', '/api/mapa/trazado-automatico', {})).data.trazadas, 1);
  });
});
