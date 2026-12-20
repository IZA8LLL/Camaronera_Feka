/* ION-03 y ION-01 del lado del cliente: corre en Node, donde no existen window, document ni navigator. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { crearCliente, ServicioNoDisponible, VersionNoCompatible } from '../src/http.ts';
import type { AlmacenSeguro } from '../src/http.ts';

interface Llamada { url: string; init: RequestInit; cuerpo: unknown }
type Respuesta = Response | Error;

/** fetch de mentira: responde en orden lo que el caso preparó y anota cada llamada. */
function redFalsa(respuestas: Respuesta[]) {
  const llamadas: Llamada[] = [];
  const fetch = async (url: string, init: RequestInit = {}) => {
    llamadas.push({ url, init, cuerpo: typeof init.body === 'string' ? JSON.parse(init.body) : undefined });
    const siguiente = respuestas.shift();
    if (!siguiente) throw new Error(`Llamada no prevista a ${url}`);
    if (siguiente instanceof Error) throw siguiente;
    return siguiente;
  };
  return { fetch: fetch as typeof globalThis.fetch, llamadas };
}
const json = (status: number, cuerpo: unknown) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } });
const usuario = { id: 'u1', nombre: 'Operadora', email: 'op@ensayo.invalid', tenant_id: 't1' };
const sesion = (n: number) => ({ access_token: `acceso-${n}`, token_type: 'Bearer', expires_in: 900, user: usuario, refresh_token: `sid.r${n}`, refresh_expires_in: 604800 });

function almacenEnMemoria(): AlmacenSeguro & { datos: Map<string, string> } {
  const datos = new Map<string, string>();
  return {
    datos,
    leer: async clave => datos.get(clave) ?? null,
    guardar: async (clave, valor) => { datos.set(clave, valor); },
    borrar: async clave => { datos.delete(clave); }
  };
}
let contador = 0;
const nativo = (fetch: typeof globalThis.fetch, almacen = almacenEnMemoria(), extra = {}) => ({
  almacen,
  cliente: crearCliente({ base: 'https://api.ensayo.invalid', modo: 'nativo', prefijoApi: '/api/v1', version: '1.3.0',
    almacen, fetch, secreto: () => `secreto-${++contador}`, ...extra })
});

test('ION-03: el código compartido no usa APIs del navegador', () => {
  const carpeta = new URL('../src/', import.meta.url);
  for (const archivo of readdirSync(carpeta)) {
    const codigo = readFileSync(new URL(archivo, carpeta), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(codigo, /\b(window|document|navigator|localStorage|sessionStorage|location)\b/, archivo);
  }
});

test('ION-01: login nativo guarda el refresh en el almacén seguro y envía X-Cliente', async () => {
  const red = redFalsa([json(200, sesion(1))]);
  const { cliente, almacen } = nativo(red.fetch);
  await cliente.entrar({ email: 'op@ensayo.invalid', password: 'x' });
  assert.equal(red.llamadas[0]?.url, 'https://api.ensayo.invalid/auth/nativo/login');
  assert.equal(new Headers(red.llamadas[0]?.init.headers).get('x-cliente'), 'movil/1.3.0');
  assert.equal(red.llamadas[0]?.init.credentials, 'omit', 'la app no usa cookies');
  assert.deepEqual(JSON.parse(almacen.datos.get('camaronera.refresh') ?? ''), { actual: 'sid.r1', usuario });
  assert.equal(cliente.token(), 'acceso-1');

  // La app se cierra y vuelve a abrir sin red: sabe quién tiene la sesión sin preguntar al servidor.
  const sinRed = nativo(redFalsa([]).fetch, almacen).cliente;
  assert.equal(sinRed.usuario(), null);
  assert.deepEqual(await sinRed.recuperarUsuario(), usuario);
});

test('ION-01: si la renovación se corta, el reintento repite el mismo secreto', async () => {
  const red = redFalsa([
    json(200, sesion(1)),
    json(401, { error: 'Token inválido' }), new TypeError('sin red'),
    json(401, { error: 'Token inválido' }), json(200, sesion(2)), json(200, { ok: true })
  ]);
  const { cliente, almacen } = nativo(red.fetch);
  await cliente.entrar({ email: 'op@ensayo.invalid', password: 'x' });

  await assert.rejects(cliente.pedir('/api/v1/piscinas'), ServicioNoDisponible);
  const tras = JSON.parse(almacen.datos.get('camaronera.refresh') ?? '');
  assert.equal(tras.actual, 'sid.r1', 'el token no cambia hasta tener respuesta');
  assert.ok(tras.siguiente, 'el secreto propuesto quedó guardado antes de enviar');
  assert.equal(cliente.token(), 'acceso-1', 'sin red la sesión sigue');

  assert.deepEqual(await cliente.pedir('/api/v1/piscinas'), { ok: true });
  const renovaciones = red.llamadas.filter(x => x.url.endsWith('/auth/nativo/refresh')).map(x => x.cuerpo);
  assert.equal(renovaciones.length, 2);
  assert.deepEqual(renovaciones[0], renovaciones[1], 'la misma petición, el servidor la reconoce');
  assert.deepEqual(JSON.parse(almacen.datos.get('camaronera.refresh') ?? ''), { actual: 'sid.r2', usuario });
  assert.equal(new Headers(red.llamadas.at(-1)?.init.headers).get('authorization'), 'Bearer acceso-2');
});

test('ION-01: dos peticiones que caducan a la vez renuevan una sola vez', async () => {
  const red = redFalsa([json(200, sesion(1)), json(401, {}), json(401, {}), json(200, sesion(2)), json(200, 'a'), json(200, 'b')]);
  const { cliente } = nativo(red.fetch);
  await cliente.entrar({ email: 'op@ensayo.invalid', password: 'x' });
  const resultados = await Promise.all([cliente.pedir('/api/v1/a'), cliente.pedir('/api/v1/b')]);
  assert.deepEqual(resultados.sort(), ['a', 'b']);
  assert.equal(red.llamadas.filter(x => x.url.endsWith('/refresh')).length, 1);
});

test('ION-01: sesión rechazada al renovar: borra el llavero y lleva al login', async () => {
  let cerrada = 0;
  const red = redFalsa([json(200, sesion(1)), json(401, {}), json(401, { error: 'Sesión inválida' })]);
  const { cliente, almacen } = nativo(red.fetch, almacenEnMemoria(), { alCerrarSesion: () => { cerrada++; } });
  await cliente.entrar({ email: 'op@ensayo.invalid', password: 'x' });
  await assert.rejects(cliente.pedir('/api/v1/piscinas'), { status: 401, error: 'Sesión expirada' });
  assert.equal(almacen.datos.size, 0);
  assert.equal(cerrada, 1);
  assert.equal(cliente.token(), null);
});

test('ION-01: un servidor caído al renovar no cierra la sesión', async () => {
  const red = redFalsa([json(200, sesion(1)), json(401, {}), json(503, { error: 'Caído' })]);
  const { cliente, almacen } = nativo(red.fetch);
  await cliente.entrar({ email: 'op@ensayo.invalid', password: 'x' });
  await assert.rejects(cliente.pedir('/api/v1/piscinas'), ServicioNoDisponible);
  assert.ok(almacen.datos.has('camaronera.refresh'));
});

test('ION-05: la app que arrancó sin red obtiene su acceso con el refresh guardado', async () => {
  const almacen = almacenEnMemoria();
  await almacen.guardar('camaronera.refresh', JSON.stringify({ actual: 'sid.r1' }));
  const red = redFalsa([json(200, sesion(2)), json(201, { id: 'x' })]);
  const { cliente } = nativo(red.fetch, almacen);
  assert.deepEqual(await cliente.pedir('/api/v1/parametros-agua', { method: 'POST', body: '{}' }), { id: 'x' });
  assert.deepEqual(red.llamadas.map(x => x.url.replace('https://api.ensayo.invalid', '')), ['/auth/nativo/refresh', '/api/v1/parametros-agua']);
  assert.equal(new Headers(red.llamadas[1]?.init.headers).get('authorization'), 'Bearer acceso-2');
});

test('ION-07: una versión antigua recibe VersionNoCompatible con la mínima', async () => {
  const red = redFalsa([json(426, { error: 'Actualice', version_minima: '2.0.0' })]);
  const { cliente } = nativo(red.fetch);
  await assert.rejects(cliente.entrar({ email: 'op@ensayo.invalid', password: 'x' }),
    (error: unknown) => error instanceof VersionNoCompatible && error.version_minima === '2.0.0');
});

test('web: renueva con la cookie, en exclusiva y sin X-Cliente', async () => {
  let exclusivas = 0;
  const red = redFalsa([json(200, sesion(1))]);
  const cliente = crearCliente({ base: '', modo: 'web', prefijoApi: '/api', fetch: red.fetch,
    exclusivo: trabajo => { exclusivas++; return trabajo(); } });
  assert.equal(await cliente.restaurar(), true);
  assert.equal(red.llamadas[0]?.url, '/auth/refresh');
  assert.equal(red.llamadas[0]?.init.credentials, 'include');
  assert.equal(new Headers(red.llamadas[0]?.init.headers).get('x-cliente'), null);
  assert.equal(exclusivas, 1);
});

test('el modo nativo exige almacén seguro y generador de secretos', () => {
  assert.throws(() => crearCliente({ base: '', modo: 'nativo', prefijoApi: '/api/v1' }), /almacén seguro/);
});
