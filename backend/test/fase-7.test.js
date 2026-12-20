'use strict';
/* Fase 7: base para la app nativa. CORS por origen (ION-02), sesión nativa (ION-01), Turnstile en la
   app (ION-04) y versión de la API (ION-07). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearEscenario } = require('../test-support/escenario');

const NATIVO = 'capacitor://localhost';
Object.assign(process.env, {
  ORIGENES_NATIVOS: `${NATIVO}, https://localhost`,
  TURNSTILE_HOSTNAMES_NATIVOS: 'app-movil.ensayo.invalid',
  VERSION_MINIMA_MOVIL: '1.2.0'
});

test('fase 7: CORS, versión de la API y sesión nativa', async t => {
  const { db, ids, base, tokens } = await crearEscenario(t);
  const mongoose = require('mongoose');
  const { hashContrasena } = require('../src/models/usuario.model');
  const CLAVE = 'contrasena-de-ensayo-movil';
  // Dos usuarios: el login admite 5 intentos por correo cada 15 minutos.
  for (const quien of ['operador', 'lector']) {
    await db.collection('usuarios').updateOne({ _id: ids[quien] }, { $set: { password_hash: await hashContrasena(CLAVE) } });
  }
  const MOVIL = { 'content-type': 'application/json', 'x-cliente': 'movil/1.2.0' };

  const preflight = origen => fetch(`${base}/api/usuarios/${ids.lector}`, { method: 'OPTIONS', headers: {
    origin: origen, 'access-control-request-method': 'PATCH', 'access-control-request-headers': 'authorization,content-type,x-cliente'
  } });
  const entrarNativo = (cabeceras = MOVIL, quien = 'operador') => fetch(`${base}/auth/nativo/login`, { method: 'POST',
    headers: cabeceras, body: JSON.stringify({ email: `${quien}@ensayo.invalid`, password: CLAVE }) });
  const nuevoSecreto = () => require('node:crypto').randomBytes(32).toString('base64url');
  const renovarNativo = async (token, siguiente = nuevoSecreto()) => {
    const r = await fetch(`${base}/auth/nativo/refresh`, { method: 'POST', headers: MOVIL,
      body: JSON.stringify({ refresh_token: token, siguiente }) });
    return { status: r.status, cookie: r.headers.get('set-cookie'), ...await r.json() };
  };
  const yo = (token, ruta = '/api/me') => fetch(base + ruta, { headers: { authorization: `Bearer ${token}` } }).then(r => r.status);
  const sesionDe = token => db.collection('sesiones_activas').findOne({ _id: new mongoose.Types.ObjectId(token.split('.')[0]) });

  await t.test('ION-02: la web con credenciales, la app sin ellas, un origen ajeno sin cabeceras', async () => {
    const web = await preflight('http://127.0.0.1:4200');
    assert.equal(web.status, 204);
    assert.equal(web.headers.get('access-control-allow-origin'), 'http://127.0.0.1:4200');
    assert.equal(web.headers.get('access-control-allow-credentials'), 'true');
    assert.match(web.headers.get('access-control-allow-methods'), /PATCH/);

    for (const origen of [NATIVO, 'https://localhost']) {
      const app = await preflight(origen);
      assert.equal(app.headers.get('access-control-allow-origin'), origen);
      assert.equal(app.headers.get('access-control-allow-credentials'), null, 'la app no recibe cookies');
      assert.match(app.headers.get('access-control-allow-methods'), /PATCH/);
      assert.match(app.headers.get('access-control-allow-headers'), /x-cliente/i);
    }
    // Ni un origen parecido ni uno inventado reciben el origen de vuelta.
    for (const ajeno of ['https://evil.ensayo.invalid', 'capacitor://localhost.evil', 'null', 'http://localhost']) {
      assert.equal((await preflight(ajeno)).headers.get('access-control-allow-origin'), null, ajeno);
    }
  });

  await t.test('ION-02: las rutas PATCH funcionan desde el origen nativo', async () => {
    const r = await fetch(`${base}/api/v1/usuarios/${ids.lector}`, { method: 'PATCH',
      headers: { origin: NATIVO, authorization: `Bearer ${tokens.admin}`, 'content-type': 'application/json' },
      body: JSON.stringify({ nombre: 'Lector desde la app' }) });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('access-control-allow-origin'), NATIVO);
  });

  await t.test('ION-07: /api/v1 y /api conviven; una app antigua recibe 426', async () => {
    assert.equal(await yo(tokens.lector, '/api/v1/me'), 200);
    assert.equal(await yo(tokens.lector, '/api/me'), 200);
    const inexistente = await fetch(`${base}/api/v1/no-existe`, { headers: { authorization: `Bearer ${tokens.lector}` } });
    assert.equal(inexistente.status, 404);

    const con = cliente => fetch(`${base}/api/v1/me`, { headers: { authorization: `Bearer ${tokens.lector}`, 'x-cliente': cliente } });
    const antigua = await con('movil/1.1.9');
    assert.equal(antigua.status, 426);
    assert.equal((await antigua.json()).version_minima, '1.2.0');
    assert.equal((await con('movil/1.2.0')).status, 200);
    assert.equal((await con('movil/2.0.0')).status, 200);
    assert.equal((await con('movil/10.0.0')).status, 200, 'compara números, no texto');
    assert.equal((await con('movil/1.2')).status, 400);
    assert.equal((await entrarNativo({ 'content-type': 'application/json', 'x-cliente': 'movil/1.0.0' })).status, 426,
      'el login nativo también exige la versión mínima');
  });

  await t.test('ION-01: login nativo devuelve el refresh en el cuerpo, sin cookie', async () => {
    assert.equal((await entrarNativo({ 'content-type': 'application/json' })).status, 400, 'exige X-Cliente');
    const r = await entrarNativo();
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('set-cookie'), null);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const sesion = await r.json();
    assert.match(sesion.refresh_token, /^[a-f\d]{24}\.[A-Za-z0-9_-]{43}$/);
    assert.equal((await sesionDe(sesion.refresh_token)).cliente, 'nativo');
    assert.equal(await yo(sesion.access_token), 200);
  });

  await t.test('ION-01: una renovación interrumpida se repite igual, aunque pase una hora sin red', async () => {
    const inicio = await (await entrarNativo()).json();
    const secreto = nuevoSecreto();
    const segunda = await renovarNativo(inicio.refresh_token, secreto);
    assert.equal(segunda.status, 200);
    assert.equal(segunda.cookie, null);
    assert.equal(segunda.refresh_token, `${inicio.refresh_token.split('.')[0]}.${secreto}`, 'el servidor usa el secreto propuesto');
    // La respuesta se perdió y la app estuvo una hora sin red: repite la misma petición.
    const { _id } = await sesionDe(inicio.refresh_token);
    await db.collection('sesiones_activas').updateOne({ _id }, { $set: { rotada_en: new Date(Date.now() - 3600_000) } });
    const repetida = await renovarNativo(inicio.refresh_token, secreto);
    assert.equal(repetida.status, 200, 'la repetición exacta no se toma por una copia');
    assert.equal(repetida.refresh_token, segunda.refresh_token);
    assert.equal(await yo(segunda.access_token), 401, 'el acceso de la respuesta perdida ya no vale');
    assert.equal(await yo(repetida.access_token), 200);
    assert.equal((await sesionDe(inicio.refresh_token)).revocada, false);

    const tercera = await renovarNativo(repetida.refresh_token, nuevoSecreto());
    assert.equal(tercera.status, 200);
    assert.equal(await yo(tercera.access_token), 200);
  });

  await t.test('ION-01: el token anterior sin el secreto siguiente es una copia y cierra la sesión', async () => {
    const inicio = await (await entrarNativo()).json();
    const segunda = await renovarNativo(inicio.refresh_token, nuevoSecreto());
    // Dentro de la gracia se rechaza sin cerrar la sesión.
    assert.equal((await renovarNativo(inicio.refresh_token, nuevoSecreto())).status, 401);
    assert.equal(await yo(segunda.access_token), 200);
    const { _id } = await sesionDe(inicio.refresh_token);
    await db.collection('sesiones_activas').updateOne({ _id }, { $set: { rotada_en: new Date(Date.now() - 60_000) } });
    assert.equal((await renovarNativo(inicio.refresh_token, nuevoSecreto())).status, 401);
    assert.equal(await yo(segunda.access_token), 401, 'el ladrón y la víctima pierden la sesión');
    assert.equal((await sesionDe(inicio.refresh_token)).revocada_motivo, 'refresh_reutilizado');
  });

  await t.test('ION-01: la renovación nativa exige un secreto siguiente válido', async () => {
    const inicio = await (await entrarNativo()).json();
    const pedir = cuerpo => fetch(`${base}/auth/nativo/refresh`, { method: 'POST', headers: MOVIL, body: JSON.stringify(cuerpo) })
      .then(r => r.status);
    assert.equal(await pedir({ refresh_token: inicio.refresh_token }), 400);
    assert.equal(await pedir({ refresh_token: inicio.refresh_token, siguiente: 'corto' }), 400);
    assert.equal(await pedir({ refresh_token: inicio.refresh_token, siguiente: inicio.refresh_token.split('.')[1] }), 400,
      'el secreto siguiente debe ser nuevo');
    assert.equal((await renovarNativo(inicio.refresh_token, nuevoSecreto())).status, 200, 'los rechazos no cerraron la sesión');
  });

  await t.test('ION-01: la sesión nativa sobrevive 24 h sin uso', async () => {
    const inicio = await (await entrarNativo()).json();
    const { _id } = await sesionDe(inicio.refresh_token);
    const ayer = new Date(Date.now() - 25 * 3600_000);
    await db.collection('sesiones_activas').updateOne({ _id }, { $set: { created_at: ayer } });
    const r = await renovarNativo(inicio.refresh_token);
    assert.equal(r.status, 200);
    assert.ok(r.refresh_expires_in > 6 * 86_400, 'el refresh se extiende 7 días más');
    assert.equal(await yo(r.access_token, '/api/v1/me'), 200);
  });

  await t.test('ION-01: una sesión web y una nativa no se intercambian', async () => {
    const nativa = await (await entrarNativo(MOVIL, 'lector')).json();
    const comoCookie = await fetch(`${base}/auth/refresh`, { method: 'POST', headers: { cookie: `refresh_token=${nativa.refresh_token}` } });
    assert.equal(comoCookie.status, 401);

    const web = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'lector@ensayo.invalid', password: CLAVE }) });
    assert.equal(web.status, 200);
    const galleta = web.headers.get('set-cookie').split(';')[0].split('=')[1];
    assert.equal('refresh_token' in await web.json(), false, 'la web no recibe el token en el cuerpo');
    assert.equal((await renovarNativo(galleta)).status, 401);
    assert.equal((await renovarNativo('no-es-un-token')).status, 401);
    assert.equal((await renovarNativo(['a', 'b'])).status, 401);
    assert.equal((await renovarNativo({ $ne: null })).status, 400, 'el saneador rechaza operadores');
  });

  await t.test('ION-01: cerrar sesión en la app revoca su refresh', async () => {
    const sesion = await (await entrarNativo(MOVIL, 'lector')).json();
    const salida = await fetch(`${base}/api/v1/logout`, { method: 'POST', headers: { authorization: `Bearer ${sesion.access_token}` } });
    assert.equal(salida.status, 204);
    assert.equal((await renovarNativo(sesion.refresh_token)).status, 401);
  });
});

test('ION-04: Turnstile sigue activo en la app y solo acepta sus dominios', async t => {
  const original = global.fetch;
  t.after(() => { global.fetch = original; });
  const { crearCheckBot } = require('../src/middlewares/bot.middleware');
  const { hostnamesNativos } = require('../src/config/env');
  assert.deepEqual(hostnamesNativos, ['app-movil.ensayo.invalid']);

  let respuesta;
  global.fetch = async () => ({ json: async () => respuesta });
  const probar = async (dominios, cuerpo = { turnstile_token: 'token-de-ensayo' }) => {
    let status = 'siguiente';
    const req = { body: cuerpo, ip: '127.0.0.1', get: () => 'Mozilla/5.0 (Linux; Android 14) WebView' };
    const res = { status(s) { status = s; return this; }, json() { return this; } };
    await crearCheckBot(() => dominios, { omitir: false })(req, res, () => {});
    return status;
  };
  const web = ['app.ensayo.invalid'], app = ['app.ensayo.invalid', ...hostnamesNativos];

  respuesta = { success: true, hostname: 'app-movil.ensayo.invalid', action: 'login' };
  assert.equal(await probar(app), 'siguiente');
  assert.equal(await probar(web), 403, 'el dominio de la app no sirve en el login web');
  assert.equal(await probar(app, {}), 403, 'sin token no hay login nativo');
  respuesta = { success: true, hostname: 'otro.ensayo.invalid', action: 'login' };
  assert.equal(await probar(app), 403);
  respuesta = { success: false, hostname: 'app-movil.ensayo.invalid', action: 'login' };
  assert.equal(await probar(app), 403);
});
