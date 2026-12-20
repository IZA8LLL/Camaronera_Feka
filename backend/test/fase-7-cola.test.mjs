/* ION-05: registros hechos en modo avión llegan exactamente una vez, aunque la respuesta se pierda
   después de que el servidor confirmó. Usa la cola y el cliente reales (packages/client-core) contra la API. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID, randomBytes } from 'node:crypto';

const require = createRequire(import.meta.url);
const { crearEscenario } = require('../test-support/escenario');

test('ION-05: la cola sin red sincroniza cada registro una sola vez', async t => {
  const { db, ids, base, tokens } = await crearEscenario(t);
  const { crearCliente } = await import('../../packages/client-core/src/http.ts');
  const { crearCola, almacenColaEnMemoria } = await import('../../packages/client-core/src/cola.ts');

  // La red del teléfono: sin conexión, o la respuesta se pierde después de llegar al servidor.
  const red = { sinConexion: true, perderRespuestas: 0 };
  const llamadas = [];
  const fetchMovil = async (url, init) => {
    llamadas.push({ url, clave: new Headers(init.headers).get('idempotency-key') });
    if (red.sinConexion) throw new TypeError('Network request failed');
    const respuesta = await fetch(url, init);
    if (red.perderRespuestas > 0 && init.method === 'POST') {
      red.perderRespuestas--;
      throw new TypeError('La conexión se cortó antes de la respuesta');
    }
    return respuesta;
  };
  const almacenSeguro = new Map();
  const cliente = crearCliente({
    base, modo: 'nativo', prefijoApi: '/api/v1', version: '1.0.0', fetch: fetchMovil,
    secreto: () => randomBytes(32).toString('base64url'),
    almacen: { leer: async k => almacenSeguro.get(k) ?? null, guardar: async (k, v) => { almacenSeguro.set(k, v); }, borrar: async k => { almacenSeguro.delete(k); } }
  });
  cliente.fijarToken(tokens.admin);
  const cola = crearCola({ almacen: almacenColaEnMemoria(), cliente, nuevoId: randomUUID });

  const comun = { granja_id: String(ids.granja), piscina_id: String(ids.piscina), ciclo_id: String(ids.ciclo) };
  const hace = minutos => new Date(Date.now() - minutos * 60_000).toISOString();
  await cola.agregar('/api/v1/parametros-agua', { ...comun, fecha: hace(90), oxigeno_mg_l: 5.2, salinidad_ppt: 18, ph: 7.8, temperatura_c: 28, amonio_mg_l: 0.2 });
  await cola.agregar('/api/v1/muestreos', { ...comun, fecha: hace(60), peso_promedio_g: 12.5, talla_promedio_cm: 9, muestra_individuos: 100, biomasa_estimada_kg: 1500 });
  // pH fuera de rango: el servidor lo rechaza y la persona debe corregirlo.
  await cola.agregar('/api/v1/parametros-agua', { ...comun, fecha: hace(30), oxigeno_mg_l: 5, salinidad_ppt: 18, ph: 15, temperatura_c: 28, amonio_mg_l: 0.2 });
  await cola.agregar('/api/v1/parametros-agua', { ...comun, fecha: hace(10), oxigeno_mg_l: 3.1, salinidad_ppt: 18, ph: 7.5, temperatura_c: 29, amonio_mg_l: 0.4 });

  await t.test('en modo avión no se pierde nada y se detiene al primer fallo', async () => {
    const resumen = await cola.sincronizar();
    assert.deepEqual(resumen, { enviados: 0, rechazados: 0, pendientes: 4, detenida: true });
    assert.equal(llamadas.length, 1, 'no insiste con el resto si no hay red');
    assert.equal(await db.collection('parametros_agua').countDocuments({}), 0);
  });

  await t.test('con red inestable: la respuesta se pierde tras confirmar y el reintento no duplica', async () => {
    red.sinConexion = false;
    red.perderRespuestas = 1;
    const primera = await cola.sincronizar();
    assert.equal(primera.detenida, true);
    assert.equal(await db.collection('parametros_agua').countDocuments({}), 1, 'el servidor sí lo guardó');

    // Dos sincronizaciones a la vez (el evento «online» y el botón): una sola recorre la cola.
    const [segunda, otra] = await Promise.all([cola.sincronizar(), cola.sincronizar()]);
    assert.equal(segunda, otra);
    assert.deepEqual(segunda, { enviados: 3, rechazados: 1, pendientes: 0, detenida: false });
  });

  await t.test('cada registro quedó exactamente una vez', async () => {
    assert.equal(await db.collection('parametros_agua').countDocuments({}), 2);
    assert.equal(await db.collection('muestreos_biometricos').countDocuments({}), 1);
    const restantes = await cola.listar();
    assert.equal(restantes.length, 1);
    assert.equal(restantes[0].estado, 'rechazado');
    assert.equal(restantes[0].error, 'Entrada inválida');
    // La clave del registro perdido viajó igual en el envío y en el reintento.
    const claves = llamadas.map(x => x.clave).filter(Boolean);
    assert.equal(new Set(claves).size, 4, 'una clave por registro');
    assert.equal(claves.length, 6, 'el primero salió tres veces: sin red, perdido y repetido');
    await cola.descartar(restantes[0].id);
    assert.deepEqual(await cola.listar(), []);
  });
});
