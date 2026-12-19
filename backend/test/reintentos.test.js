'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const { startIsolatedMongo } = require('../test-support/isolated-mongo');

test('un reintento no duplica la operación y la auditoría se confirma con ella', async t => {
  const mongo = await startIsolatedMongo();
  t.after(() => mongo.stop());
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = mongo.uri;
  process.env.JWT_SECRET = 'clave-sintetica-para-reintentos-de-ensayo-12345';
  process.env.ENCRYPTION_KEY_BASE64 = Buffer.alloc(32, 5).toString('base64');
  process.env.APP_ORIGIN = 'http://127.0.0.1:4200';
  const { app, connectDB } = require('../src/server');
  const { sha, dec } = require('../src/config/helpers');
  const { Auditoria } = require('../src/models/auditoria.model');
  await connectDB({ revisarEsquema: false });
  // Las pruebas corren sobre el mismo esquema que deja la migración en una base nueva.
  await require('../src/db/migrar').migrarTodo(require('mongoose').connection.db, { aplicar: true });
  const db = mongoose.connection.db;
  const oid = () => new mongoose.Types.ObjectId();
  const tenant_id = oid(), granja_id = oid(), piscina_id = oid(), piscinaLibre = oid(), ciclo = oid();
  const lote = oid(), cuenta = oid(), usuario = oid(), rol = oid(), sid = oid(), jti = randomUUID();

  await db.collection('granjas_camaroneras').insertOne({ _id: granja_id, tenant_id, codigo: 'G-1', nombre: 'Granja' });
  await db.collection('piscinas_estanques').insertMany([
    { _id: piscina_id, tenant_id, granja_id, codigo: 'P-1' }, { _id: piscinaLibre, tenant_id, granja_id, codigo: 'P-2' }
  ]);
  await db.collection('ciclos_cultivo').insertOne({ _id: ciclo, tenant_id, granja_id, piscina_id, codigo: 'C-1', estado: 'activo' });
  const producto = oid();
  await db.collection('insumos_productos').insertOne({ _id: producto, tenant_id, sku: 'BAL-1', nombre: 'Balanceado', categoria: 'balanceado', activo: true });
  await db.collection('lotes_inventario').insertOne({ _id: lote, tenant_id, granja_id, bodega_id: oid(), producto_id: producto, codigo_lote: 'L-1', cantidad_actual: dec(100) });
  await db.collection('cuentas_por_pagar_cobrar').insertOne({ _id: cuenta, tenant_id, granja_id, tipo: 'pagar', saldo_pendiente: dec('255.00'), estado: 'pendiente' });
  await db.collection('roles').insertOne({ _id: rol, tenant_id, codigo: 'administrador', activo: true, permiso_ids: [] });
  await db.collection('usuarios').insertOne({ _id: usuario, tenant_id, email: 'a@ensayo.invalid', nombre: 'A', activo: true, rol_ids: [rol], granja_ids: [], piscina_ids: [] });
  await db.collection('sesiones_activas').insertOne({ _id: sid, tenant_id, usuario_id: usuario, jti_hash: sha(jti), revocada: false, expires_at: new Date(Date.now() + 3600000) });
  const token = jwt.sign({ sub: String(usuario), tenant_id: String(tenant_id), sid: String(sid), jti }, process.env.JWT_SECRET,
    { algorithm: 'HS256', audience: 'by-fekas-erp', issuer: 'by-fekas-corp', expiresIn: '1h' });

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function enviar(metodo, ruta, cuerpo, clave) {
    const r = await fetch(base + ruta, { method: metodo, body: JSON.stringify(cuerpo),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(clave ? { 'idempotency-key': clave } : {}) } });
    return { status: r.status, data: await r.json(), repetida: r.headers.get('idempotent-replay') };
  }
  const contar = (coleccion, filtro = {}) => db.collection(coleccion).countDocuments(filtro);
  const saldo = async () => Number((await db.collection('lotes_inventario').findOne({ _id: lote })).cantidad_actual);
  const alimento = { granja_id: String(granja_id), piscina_id: String(piscina_id), ciclo_id: String(ciclo),
    lote_id: String(lote), fecha: '2026-12-01T12:00:00.000Z', cantidad_kg: 10 };

  await t.test('la misma clave devuelve la respuesta original sin descontar otra vez', async () => {
    const clave = randomUUID();
    const primera = await enviar('POST', '/api/alimentacion', alimento, clave);
    const segunda = await enviar('POST', '/api/alimentacion', alimento, clave);
    assert.equal(primera.status, 201);
    assert.equal(segunda.status, 201);
    assert.equal(segunda.data.id, primera.data.id);
    assert.equal(segunda.repetida, 'true');
    assert.equal(await saldo(), 90);
    assert.equal(await contar('movimientos_kardex'), 1);
    assert.equal(await contar('logs_auditoria'), 1);
    assert.equal((await enviar('POST', '/api/alimentacion', { ...alimento, cantidad_kg: 11 }, clave)).status, 409);
    assert.equal((await enviar('POST', '/api/alimentacion', alimento, 'corta')).status, 400);
  });

  await t.test('ocho envíos simultáneos registran uno solo', async () => {
    const clave = randomUUID();
    const r = await Promise.all(Array.from({ length: 8 }, () => enviar('POST', '/api/alimentacion', alimento, clave)));
    assert.deepEqual([...new Set(r.map(x => x.status))], [201]);
    assert.equal(new Set(r.map(x => x.data.id)).size, 1);
    assert.equal(await saldo(), 80);
  });

  await t.test('sin clave, dos envíos siguen siendo dos registros', async () => {
    await enviar('POST', '/api/alimentacion', alimento);
    await enviar('POST', '/api/alimentacion', alimento);
    assert.equal(await saldo(), 60);
  });

  await t.test('si la auditoría falla, no queda nada a medias', async () => {
    const antes = { saldo: await saldo(), consumos: await contar('consumo_alimento_diario'), claves: await contar('operaciones_idempotentes') };
    const original = Auditoria.create, consola = console.error, clave = randomUUID();
    Auditoria.create = async () => { throw new Error('fallo simulado'); };
    console.error = () => {};
    try { assert.equal((await enviar('POST', '/api/alimentacion', alimento, clave)).status, 500); }
    finally { Auditoria.create = original; console.error = consola; }
    assert.deepEqual({ saldo: await saldo(), consumos: await contar('consumo_alimento_diario'), claves: await contar('operaciones_idempotentes') }, antes);
    assert.equal((await enviar('POST', '/api/alimentacion', alimento, clave)).status, 201);
    assert.equal(await saldo(), antes.saldo - 10);
  });

  await t.test('un abono repetido no se cobra dos veces', async () => {
    const clave = randomUUID(), ruta = `/api/cuentas/${cuenta}/abonar`;
    for (let i = 0; i < 2; i++) {
      assert.equal((await enviar('PATCH', ruta, { monto: 100 }, clave)).data.saldo_pendiente, '155.00');
    }
    assert.equal(await contar('logs_auditoria', { accion: 'abonar' }), 1);
    assert.equal(await contar('pagos_cuentas', { cuenta_id: cuenta }), 1);
    assert.equal((await enviar('PATCH', ruta, { monto: 100 }, randomUUID())).data.saldo_pendiente, '55.00');
    assert.equal(await contar('pagos_cuentas', { cuenta_id: cuenta }), 2);
  });

  await t.test('repetir la apertura de un ciclo devuelve el mismo ciclo y no un conflicto', async () => {
    const clave = randomUUID(), cuerpo = { granja_id: String(granja_id), piscina_id: String(piscinaLibre), fecha_inicio: '2026-12-01T12:00:00.000Z' };
    const primera = await enviar('POST', '/api/ciclos', cuerpo, clave), segunda = await enviar('POST', '/api/ciclos', cuerpo, clave);
    assert.deepEqual([primera.status, segunda.status, segunda.data.id], [201, 201, primera.data.id]);
    assert.equal((await enviar('POST', '/api/ciclos', cuerpo)).status, 409);
  });
});
