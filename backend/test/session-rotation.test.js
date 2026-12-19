'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { startIsolatedMongo } = require('../test-support/isolated-mongo');

test('sesión: login, rotación, rechazo de token anterior y cierre', async t => {
  const mongo = await startIsolatedMongo();
  t.after(() => mongo.stop());
  process.env.NODE_ENV = 'development';
  process.env.MONGO_URI = mongo.uri;
  process.env.JWT_SECRET = 'clave-sintetica-para-ensayos-de-sesion-123456';
  process.env.ENCRYPTION_KEY_BASE64 = Buffer.alloc(32, 9).toString('base64');
  process.env.APP_ORIGIN = 'http://127.0.0.1:4200';

  const { app, connectDB } = require('../src/server');
  const { Usuario } = require('../src/models/usuario.model');
  await connectDB({ revisarEsquema: false });
  // Las pruebas corren sobre el mismo esquema que deja la migración en una base nueva.
  await require('../src/db/migrar').migrarTodo(require('mongoose').connection.db, { aplicar: true });
  const tenantId = new mongoose.Types.ObjectId();
  await Usuario.create({
    tenant_id: tenantId, email: 'sesion@ensayo.invalid', nombre: 'Sesión de ensayo',
    password_hash: 'contrasena-sintetica-larga', activo: true
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const cookie = response => response.headers.get('set-cookie')?.split(';')[0];

  const login = await fetch(`${base}/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'sesion@ensayo.invalid', password: 'contrasena-sintetica-larga' })
  });
  assert.equal(login.status, 200);
  const first = await login.json();
  const firstCookie = cookie(login);
  assert.ok(firstCookie?.startsWith('refresh_token='));
  assert.ok(first.access_token);

  const refresh = await fetch(`${base}/auth/refresh`, { method: 'POST', headers: { cookie: firstCookie } });
  assert.equal(refresh.status, 200);
  const second = await refresh.json();
  const secondCookie = cookie(refresh);
  assert.equal(second.user.email, 'sesion@ensayo.invalid');
  assert.notEqual(secondCookie, firstCookie);
  assert.notEqual(second.access_token, first.access_token);

  const stale = await fetch(`${base}/auth/refresh`, { method: 'POST', headers: { cookie: firstCookie } });
  assert.equal(stale.status, 401);
  const oldAccess = await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${first.access_token}` } });
  assert.equal(oldAccess.status, 401);
  const active = await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${second.access_token}` } });
  assert.equal(active.status, 200);

  const logout = await fetch(`${base}/api/logout`, {
    method: 'POST', headers: { authorization: `Bearer ${second.access_token}`, cookie: secondCookie }
  });
  assert.equal(logout.status, 204);
  const revoked = await fetch(`${base}/auth/refresh`, { method: 'POST', headers: { cookie: secondCookie } });
  assert.equal(revoked.status, 401);
});
