/* ION-05: reglas de la cola sin red. La prueba contra la API real está en backend/test/fase-7-cola.test.mjs. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearCola, almacenColaEnMemoria, ColaLlena } from '../src/cola.ts';

type Pedir = (ruta: string, init?: RequestInit) => Promise<unknown>;
function preparar(pedir: Pedir) {
  let n = 0;
  return crearCola({ almacen: almacenColaEnMemoria(), cliente: { pedir: pedir as never }, nuevoId: () => `registro-de-prueba-${++n}` });
}
const error = (status: number, texto = 'fallo') => ({ status, error: texto });

test('envía en orden con su Idempotency-Key y vacía la cola', async () => {
  const enviados: Array<{ ruta: string; clave: string | null; cuerpo: unknown }> = [];
  const cola = preparar(async (ruta, init) => {
    enviados.push({ ruta, clave: new Headers(init?.headers).get('idempotency-key'), cuerpo: JSON.parse(String(init?.body)) });
    return { id: 'x' };
  });
  await cola.agregar('/api/v1/parametros-agua', { ph: 7 });
  await cola.agregar('/api/v1/muestreos', { peso: 12 });
  assert.deepEqual(await cola.sincronizar(), { enviados: 2, rechazados: 0, pendientes: 0, detenida: false });
  assert.deepEqual(enviados, [
    { ruta: '/api/v1/parametros-agua', clave: 'registro-de-prueba-1', cuerpo: { ph: 7 } },
    { ruta: '/api/v1/muestreos', clave: 'registro-de-prueba-2', cuerpo: { peso: 12 } }
  ]);
  assert.deepEqual(await cola.listar(), []);
});

test('sin red, servidor caído, sesión vencida o app antigua: espera y no marca nada como rechazado', async () => {
  for (const status of [0, 401, 426, 429, 500, 503]) {
    let llamadas = 0;
    const cola = preparar(async () => { llamadas++; throw error(status); });
    await cola.agregar('/a', {});
    await cola.agregar('/b', {});
    assert.deepEqual(await cola.sincronizar(), { enviados: 0, rechazados: 0, pendientes: 2, detenida: true }, String(status));
    assert.equal(llamadas, 1, `${status}: se detiene al primero`);
    const [primero] = await cola.listar();
    assert.equal(primero?.intentos, 1);
    assert.equal(primero?.estado, 'pendiente');
  }
});

test('un rechazo del servidor queda para revisar y la cola sigue con el resto', async () => {
  const cola = preparar(async ruta => { if (ruta === '/malo') throw error(400, 'Entrada inválida'); return {}; });
  await cola.agregar('/malo', { ph: 15 });
  await cola.agregar('/bueno', { ph: 7 });
  assert.deepEqual(await cola.sincronizar(), { enviados: 1, rechazados: 1, pendientes: 0, detenida: false });
  const [rechazado] = await cola.listar();
  assert.equal(rechazado?.estado, 'rechazado');
  assert.equal(rechazado?.error, 'Entrada inválida');
  // Un rechazado no se reenvía solo.
  assert.deepEqual(await cola.sincronizar(), { enviados: 0, rechazados: 0, pendientes: 0, detenida: false });
});

test('dos sincronizaciones a la vez comparten el mismo recorrido', async () => {
  let llamadas = 0;
  let soltar: () => void = () => {};
  const cola = preparar(async () => { llamadas++; await new Promise<void>(r => { soltar = r; }); return {}; });
  await cola.agregar('/a', {});
  const una = cola.sincronizar(), otra = cola.sincronizar();
  assert.equal(una, otra);
  await new Promise(r => setImmediate(r));
  soltar();
  await una;
  assert.equal(llamadas, 1);
});

test('con otra persona en el teléfono, los registros ajenos esperan a su autor', async () => {
  let usuario: string | null = 'ana';
  const rutas: string[] = [];
  let n = 0;
  const cola = crearCola({ almacen: almacenColaEnMemoria(), nuevoId: () => `registro-de-prueba-${++n}`, autor: () => usuario,
    cliente: { pedir: (async (ruta: string) => { rutas.push(ruta); return {}; }) as never } });
  await cola.agregar('/de-ana', {});
  usuario = 'luis';
  await cola.agregar('/de-luis', {});
  assert.deepEqual(await cola.sincronizar(), { enviados: 1, rechazados: 0, pendientes: 1, detenida: false });
  assert.deepEqual(rutas, ['/de-luis']);
  usuario = null;
  assert.equal((await cola.sincronizar()).enviados, 0, 'sin saber quién es, no envía lo de nadie');
  usuario = 'ana';
  assert.equal((await cola.sincronizar()).enviados, 1);
  assert.deepEqual(rutas, ['/de-luis', '/de-ana']);
});

test('agregar mientras sincroniza no pierde el registro nuevo', async () => {
  let soltar: () => void = () => {};
  const cola = preparar(async () => { await new Promise<void>(r => { soltar = r; }); return {}; });
  await cola.agregar('/a', {});
  const enCurso = cola.sincronizar();
  await new Promise(r => setImmediate(r));
  await cola.agregar('/b', { nuevo: true });
  soltar();
  await enCurso;
  const restantes = await cola.listar();
  assert.deepEqual(restantes.map(x => x.ruta), ['/b']);
});

test('con la cola llena no se aceptan más registros y no se pierde ninguno de los guardados', async () => {
  let n = 0;
  const cola = crearCola({ almacen: almacenColaEnMemoria(), cliente: { pedir: (async () => ({})) as never },
    nuevoId: () => `registro-de-prueba-${++n}`, maximo: 3 });
  for (let i = 0; i < 3; i++) await cola.agregar('/a', { i });
  await assert.rejects(cola.agregar('/a', { i: 3 }), (e: unknown) => e instanceof ColaLlena && e.maximo === 3);
  assert.deepEqual((await cola.listar()).map(x => (x.cuerpo as { i: number }).i), [0, 1, 2]);
  // Al enviar se libera espacio y vuelve a aceptar.
  await cola.sincronizar();
  await cola.agregar('/a', { i: 4 });
  assert.equal((await cola.listar()).length, 1);
});

test('por omisión el tope es 500 registros', async () => {
  let n = 0;
  const cola = crearCola({ almacen: almacenColaEnMemoria(), cliente: { pedir: (async () => ({})) as never },
    nuevoId: () => `registro-de-prueba-${++n}` });
  for (let i = 0; i < 500; i++) await cola.agregar('/a', {});
  await assert.rejects(cola.agregar('/a', {}), ColaLlena);
});
