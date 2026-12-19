'use strict';
/* OPS-01: con la base caída la API responde 503 (no 401) y el control de disponibilidad lo refleja. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearEscenario } = require('../test-support/escenario');

test('disponibilidad cuando la base cae', async t => {
  const { api, base } = await crearEscenario(t);
  const mongoose = require('mongoose');
  const obtener = async (ruta, opciones = {}) => {
    const respuesta = await fetch(base + ruta, opciones);
    return { status: respuesta.status, data: await respuesta.json(), reintentar: respuesta.headers.get('retry-after') };
  };

  await t.test('con la base arriba: vivo, listo y un token falso sigue siendo 401', async () => {
    assert.equal((await obtener('/health')).status, 200);
    assert.deepEqual((await obtener('/health/ready')).data.status, 'ready');
    const falso = await obtener('/api/me', { headers: { authorization: 'Bearer no-es-un-jwt' } });
    assert.equal(falso.status, 401);
  });

  await t.test('con la base caída: 503 en la API y en disponibilidad, sin expulsar la sesión', async () => {
    await mongoose.disconnect();
    const me = await api('admin', 'GET', '/api/me');
    assert.equal(me.status, 503, 'una sesión válida no se convierte en 401');
    assert.match(me.data.error, /sesión sigue abierta/);
    assert.equal(me.headers.get('retry-after'), '30');

    const renovar = await obtener('/auth/refresh', { method: 'POST',
      headers: { cookie: `refresh_token=${'a'.repeat(24)}.${'b'.repeat(43)}` } });
    assert.equal(renovar.status, 503, 'la renovación tampoco dice «sesión inválida»');

    assert.equal((await obtener('/health')).status, 200, 'el proceso sigue vivo');
    const listo = await obtener('/health/ready');
    assert.equal(listo.status, 503);
    assert.equal(listo.data.status, 'unavailable');
  });

  await t.test('al volver la base, la misma sesión funciona sin iniciar sesión otra vez', async () => {
    await mongoose.connect(process.env.MONGO_URI, { autoIndex: false });
    assert.equal((await api('admin', 'GET', '/api/me')).status, 200);
    assert.equal((await obtener('/health/ready')).status, 200);
  });
});
