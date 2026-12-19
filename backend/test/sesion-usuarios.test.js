'use strict';
/* Fase 3: sesión y cuentas (SEC-06, SEC-08) y la migración que prepara una base existente. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearEscenario } = require('../test-support/escenario');

test('sesiones, contraseñas, gestión de usuarios y migración', async t => {
  const { db, ids, api, base } = await crearEscenario(t);
  const { hashContrasena } = require('../src/models/usuario.model');
  const mongoose = require('mongoose');
  const INICIAL = 'contrasena-inicial-de-ensayo', NUEVA = 'contrasena-nueva-de-ensayo-2026';
  for (const quien of ['operador', 'lector']) {
    await db.collection('usuarios').updateOne({ _id: ids[quien] }, { $set: { password_hash: await hashContrasena(INICIAL) } });
  }
  const cookie = r => r.headers.get('set-cookie')?.split(';')[0];
  async function entrar(email, password) {
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }) });
    return { status: r.status, cookie: cookie(r), ...(r.ok ? await r.json() : {}) };
  }
  const renovar = async galleta => {
    const r = await fetch(`${base}/auth/refresh`, { method: 'POST', headers: { cookie: galleta } });
    return { status: r.status, cookie: cookie(r), ...await r.json() };
  };
  const yo = token => fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${token}` } }).then(r => r.status);
  const como = (token, metodo, ruta, cuerpo) => fetch(base + ruta, { method: metodo,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) })
    .then(async r => ({ status: r.status, data: await r.json().catch(() => null) }));
  const auditado = filtro => db.collection('logs_auditoria').countDocuments(filtro);

  await t.test('SEC-06: un token rotado que reaparece tarde cierra la sesión; dentro de la gracia, no', async () => {
    const sesion = await entrar('lector@ensayo.invalid', INICIAL);
    assert.equal(sesion.status, 200);
    const segunda = await renovar(sesion.cookie);
    assert.equal(segunda.status, 200);
    // Una pestaña que llega tarde con el token anterior: 401, pero la sesión sigue.
    assert.equal((await renovar(sesion.cookie)).status, 401);
    const tercera = await renovar(segunda.cookie);
    assert.equal(tercera.status, 200, 'la sesión sobrevive a una repetición dentro de la gracia');
    // Pasada la gracia, el token anterior es señal de copia: se revoca toda la sesión.
    const sid = new mongoose.Types.ObjectId(segunda.cookie.split('=')[1].split('.')[0]);
    await db.collection('sesiones_activas').updateOne({ _id: sid }, { $set: { rotada_en: new Date(Date.now() - 60_000) } });
    assert.equal((await renovar(segunda.cookie)).status, 401);
    assert.equal((await renovar(tercera.cookie)).status, 401, 'el ladrón y la víctima pierden la sesión');
    assert.equal(await yo(tercera.access_token), 401);
    const revocada = await db.collection('sesiones_activas').findOne({ _id: sid });
    assert.equal(revocada.revocada_motivo, 'refresh_reutilizado');
    assert.equal(await auditado({ accion: 'refresh', resultado: 'denegado' }), 1);
  });

  await t.test('SEC-06: ninguna sesión supera los 30 días', async () => {
    const sesion = await entrar('lector@ensayo.invalid', INICIAL);
    const sid = new mongoose.Types.ObjectId(sesion.cookie.split('=')[1].split('.')[0]);
    await db.collection('sesiones_activas').updateOne({ _id: sid }, { $set: { created_at: new Date(Date.now() - 31 * 86_400_000) } });
    const vencida = await renovar(sesion.cookie);
    assert.equal(vencida.status, 401);
    assert.match(vencida.error, /vuelva a iniciar sesión/);
  });

  await t.test('SEC-08: cambiar la contraseña propia cierra las demás sesiones', async () => {
    const aqui = await entrar('operador@ensayo.invalid', INICIAL), alla = await entrar('operador@ensayo.invalid', INICIAL);
    assert.deepEqual([aqui.status, alla.status], [200, 200]);
    assert.equal((await como(aqui.access_token, 'POST', '/api/cuenta/contrasena', { actual: 'otra-cosa-cualquiera', nueva: NUEVA })).status, 403);
    assert.equal((await como(aqui.access_token, 'POST', '/api/cuenta/contrasena', { actual: INICIAL, nueva: 'corta' })).status, 400);
    const cambio = await como(aqui.access_token, 'POST', '/api/cuenta/contrasena', { actual: INICIAL, nueva: NUEVA });
    assert.equal(cambio.status, 200);
    assert.ok(cambio.data.sesiones_cerradas >= 2, 'la otra sesión y la del escenario');
    assert.equal(await yo(alla.access_token), 401);
    assert.equal(await yo(aqui.access_token), 200, 'la sesión desde la que se cambió sigue abierta');
    assert.equal((await entrar('operador@ensayo.invalid', INICIAL)).status, 401);
    assert.equal((await entrar('operador@ensayo.invalid', NUEVA)).status, 200);
    assert.equal(await auditado({ accion: 'cambiar_contrasena', resultado: 'exito' }), 1);
    assert.equal(await auditado({ accion: 'cambiar_contrasena', resultado: 'denegado' }), 1);
  });

  await t.test('SEC-08: un administrador gestiona el ciclo de vida de una cuenta y todo queda auditado', async () => {
    assert.equal((await api('lector', 'GET', '/api/usuarios')).status, 403);
    const opciones = await api('admin', 'GET', '/api/usuarios/opciones');
    assert.ok(opciones.data.roles.some(r => r.codigo === 'administrador'));
    const alta = { email: 'Nuevo@Ensayo.invalid', nombre: 'Nuevo', contrasena: 'contrasena-temporal-1234',
      rol_ids: [String(ids.rolOperador)], granja_ids: [String(ids.granja)], piscina_ids: [String(ids.piscina)] };
    assert.equal((await api('admin', 'POST', '/api/usuarios', { ...alta, piscina_ids: [String(ids.piscinaB)] })).status, 400, 'piscina de otra granja');
    const creado = await api('admin', 'POST', '/api/usuarios', alta);
    assert.equal(creado.status, 201);
    assert.equal((await api('admin', 'POST', '/api/usuarios', alta)).status, 409);
    const nuevo = await entrar('nuevo@ensayo.invalid', alta.contrasena);
    assert.equal(nuevo.status, 200);

    // Cambiar granjas retira las piscinas que ya no corresponden.
    assert.equal((await api('admin', 'PATCH', `/api/usuarios/${creado.data.id}`, { granja_ids: [String(ids.granjaB)] })).status, 200);
    assert.deepEqual((await db.collection('usuarios').findOne({ email: 'nuevo@ensayo.invalid' })).piscina_ids, []);

    const temporal = await api('admin', 'POST', `/api/usuarios/${creado.data.id}/contrasena`, { nueva: 'otra-contrasena-temporal' });
    assert.equal(temporal.status, 200);
    assert.equal(temporal.data.sesiones_cerradas, 1);
    assert.equal(await yo(nuevo.access_token), 401);
    const otra = await entrar('nuevo@ensayo.invalid', 'otra-contrasena-temporal');
    assert.equal(otra.status, 200);
    const baja = await api('admin', 'PATCH', `/api/usuarios/${creado.data.id}`, { activo: false });
    assert.deepEqual([baja.status, baja.data.sesiones_cerradas], [200, 1]);
    assert.equal(await yo(otra.access_token), 401);
    assert.equal((await entrar('nuevo@ensayo.invalid', 'otra-contrasena-temporal')).status, 401);

    assert.equal((await api('admin', 'PATCH', `/api/usuarios/${ids.admin}`, { activo: false })).status, 403, 'no se da de baja a sí mismo');
    for (const accion of ['crear', 'actualizar', 'restablecer_contrasena', 'desactivar']) {
      assert.equal(await auditado({ recurso: 'usuarios', accion }), 1, accion);
    }
  });

  await t.test('SEC-08: quien gestiona sin ser administrador no puede escalar privilegios', async () => {
    const permiso = new mongoose.Types.ObjectId();
    await db.collection('permisos').insertOne({ _id: permiso, tenant_id: ids.tenant, codigo: 'usuarios:gestionar', recurso: 'usuarios', accion: 'gestionar' });
    await db.collection('roles').updateOne({ _id: ids.rolLector }, { $push: { permiso_ids: permiso } });
    const opciones = await api('lector', 'GET', '/api/usuarios/opciones');
    assert.ok(!opciones.data.roles.some(r => r.codigo === 'administrador'), 'no se le ofrece el rol administrador');
    const alta = { email: 'gestionado@ensayo.invalid', nombre: 'Gestionado', contrasena: 'contrasena-temporal-5678',
      rol_ids: [String(ids.rolLector)], granja_ids: [String(ids.granja)] };
    assert.equal((await api('lector', 'POST', '/api/usuarios', { ...alta, rol_ids: [String(ids.rolAdmin)] })).status, 403);
    assert.equal((await api('lector', 'POST', '/api/usuarios', { ...alta, granja_ids: [String(ids.granjaB)] })).status, 403);
    assert.equal((await api('lector', 'PATCH', `/api/usuarios/${ids.supervisor}`, { activo: false })).status, 403, 'otro administrador');
    assert.equal((await api('lector', 'PATCH', `/api/usuarios/${ids.lector}`, { rol_ids: [String(ids.rolAdmin)] })).status, 403, 'a sí mismo');
    assert.equal((await api('lector', 'POST', '/api/usuarios', alta)).status, 201);
  });

  await t.test('la migración amplía validadores estrictos, informa duplicados y es repetible', async () => {
    const { prepararReglas } = require('../src/db/reglas.migracion');
    const otra = mongoose.connection.client.db('migracion_ensayo');
    await otra.createCollection('facturas_venta', { validator: { $jsonSchema: {
      bsonType: 'object', additionalProperties: false, properties: { _id: {}, total: { bsonType: 'decimal' } } } } });
    const tenant_id = new mongoose.Types.ObjectId(), factura_id = new mongoose.Types.ObjectId();
    await otra.collection('roles').insertOne({ tenant_id, codigo: 'administrador', permiso_ids: [] });
    await otra.collection('cuentas_por_pagar_cobrar').insertMany([{ tenant_id, factura_id }, { tenant_id, factura_id }]);

    const pendientes = await prepararReglas(otra);
    assert.ok(pendientes.some(p => p.includes('Validador de facturas_venta: admitir peso_kg')));
    assert.ok(pendientes.some(p => p.includes('impiden «una cuenta por venta»')));
    assert.equal(await otra.collection('permisos').countDocuments(), 0, 'sin --aplicar no escribe');

    await prepararReglas(otra, { aplicar: true });
    const [info] = await otra.listCollections({ name: 'facturas_venta' }).toArray();
    assert.ok(info.options.validator.$jsonSchema.properties.peso_kg);
    assert.equal(await otra.collection('permisos').countDocuments({ tenant_id }), 3);
    assert.equal((await otra.collection('roles').findOne({ tenant_id })).permiso_ids.length, 3);
    const indices = (await otra.collection('cuentas_por_pagar_cobrar').indexes()).map(x => x.name);
    assert.ok(!indices.includes('uniq_cuenta_factura'), 'con duplicados no se crea');
    assert.ok(indices.includes('uniq_cuenta_orden'));

    const segunda = await prepararReglas(otra, { aplicar: true });
    assert.deepEqual(segunda.filter(p => !p.includes('impiden')), [], 'repetible: solo queda el aviso de duplicados');
  });
});
