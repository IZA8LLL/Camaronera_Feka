'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const { startIsolatedMongo } = require('../test-support/isolated-mongo');

test('módulos productivos, comerciales y nómina respetan tenant y relaciones', async t => {
  const mongo = await startIsolatedMongo();
  t.after(() => mongo.stop());
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = mongo.uri;
  process.env.JWT_SECRET = 'clave-sintetica-para-modulos-de-ensayo-12345';
  process.env.ENCRYPTION_KEY_BASE64 = Buffer.alloc(32, 4).toString('base64');
  process.env.APP_ORIGIN = 'http://127.0.0.1:4200';
  const { app, connectDB } = require('../src/server');
  const { sha } = require('../src/config/helpers');
  await connectDB({ revisarEsquema: false });
  // Las pruebas corren sobre el mismo esquema que deja la migración en una base nueva.
  await require('../src/db/migrar').migrarTodo(require('mongoose').connection.db, { aplicar: true });
  const db = mongoose.connection.db;
  const oid = () => new mongoose.Types.ObjectId();
  const tenant = oid(), otherTenant = oid(), farm = oid(), otherFarm = oid(), pool = oid(), cycle = oid();
  const admin = oid(), approver = oid(), reader = oid(), role = oid(), supplier = oid(), product = oid();
  await db.collection('granjas_camaroneras').insertMany([
    { _id: farm, tenant_id: tenant, codigo: 'G-01', nombre: 'Granja ensayo' },
    { _id: otherFarm, tenant_id: otherTenant, codigo: 'G-02', nombre: 'Otra granja' }
  ]);
  await db.collection('piscinas_estanques').insertOne({ _id: pool, tenant_id: tenant, granja_id: farm, codigo: 'P-01' });
  await db.collection('ciclos_cultivo').insertOne({ _id: cycle, tenant_id: tenant, granja_id: farm, piscina_id: pool, codigo: 'C-01', estado: 'activo' });
  await db.collection('proveedores').insertOne({ _id: supplier, tenant_id: tenant, codigo: 'PR-01', nombre: 'Proveedor', activo: true });
  await db.collection('insumos_productos').insertOne({ _id: product, tenant_id: tenant, sku: 'BAL-01', nombre: 'Balanceado', activo: true });
  await db.collection('roles').insertOne({ _id: role, tenant_id: tenant, codigo: 'administrador', activo: true, permiso_ids: [] });
  await db.collection('usuarios').insertMany([
    { _id: admin, tenant_id: tenant, email: 'admin@ensayo.invalid', nombre: 'Administrador', activo: true, rol_ids: [role], granja_ids: [farm], piscina_ids: [pool] },
    // Separación de funciones: lo que registra un administrador lo aprueba otro.
    { _id: approver, tenant_id: tenant, email: 'aprobador@ensayo.invalid', nombre: 'Aprobador', activo: true, rol_ids: [role], granja_ids: [farm], piscina_ids: [pool] },
    { _id: reader, tenant_id: tenant, email: 'lector@ensayo.invalid', nombre: 'Lector', activo: true, rol_ids: [], granja_ids: [farm], piscina_ids: [pool] }
  ]);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function tokenFor(user) {
    const sid = oid(), jti = randomUUID();
    await db.collection('sesiones_activas').insertOne({ _id: sid, tenant_id: tenant, usuario_id: user,
      jti_hash: sha(jti), revocada: false, expires_at: new Date(Date.now() + 3600000) });
    return jwt.sign({ sub: String(user), tenant_id: String(tenant), sid: String(sid), jti }, process.env.JWT_SECRET,
      { algorithm: 'HS256', audience: 'by-fekas-erp', issuer: 'by-fekas-corp', expiresIn: '1h' });
  }
  const adminToken = await tokenFor(admin), readerToken = await tokenFor(reader), approverToken = await tokenFor(approver);
  async function call(path, method = 'GET', body, token = adminToken) {
    const response = await fetch(base + path, { method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json() };
  }
  const iso = '2026-11-28T12:00:00.000Z', farmId = String(farm), poolId = String(pool), cycleId = String(cycle);
  assert.equal((await call('/api/siembras', 'GET', null, readerToken)).status, 403);
  assert.equal((await call('/api/siembras', 'POST', { granja_id: String(otherFarm), ciclo_id: cycleId,
    proveedor_id: String(supplier), fecha: iso, cantidad: 1000, densidad_m2: 10,
    lote_larvas: 'L-01', supervivencia_estimada_pct: 80 })).status, 400);

  const customer = await call('/api/clientes', 'POST', { codigo: 'CL-01', nombre: 'Empacadora de ensayo', ruc: '1234567890123' });
  assert.equal(customer.status, 201);
  const seed = await call('/api/siembras', 'POST', { granja_id: farmId, ciclo_id: cycleId, proveedor_id: String(supplier),
    fecha: iso, cantidad: 1000, densidad_m2: 10, lote_larvas: 'L-01', supervivencia_estimada_pct: 80 });
  assert.equal(seed.status, 201);
  const plan = await call('/api/planes-alimentacion', 'POST', { granja_id: farmId, ciclo_id: cycleId,
    producto_id: String(product), fecha_inicio: iso, fecha_fin: '2026-12-28T12:00:00.000Z',
    racion_diaria_kg: 20, frecuencia_diaria: 3 });
  assert.equal(plan.status, 201);
  assert.equal((await call(`/api/planes-alimentacion/${plan.data.id}/estado`, 'PATCH', { estado: 'aprobado' })).status, 403);
  assert.equal((await call(`/api/planes-alimentacion/${plan.data.id}/estado`, 'PATCH', { estado: 'aprobado' }, approverToken)).status, 200);
  assert.equal((await call('/api/mortalidad', 'POST', { granja_id: farmId, piscina_id: poolId,
    ciclo_id: cycleId, fecha: iso, cantidad: 12, causa: 'Muestra observada' })).status, 201);
  const harvest = await call('/api/cosechas', 'POST', { granja_id: farmId, piscina_id: poolId, ciclo_id: cycleId, fecha: iso });
  assert.equal(harvest.status, 201);
  assert.equal((await call(`/api/cosechas/${harvest.data.id}/ejecutar`, 'PATCH',
    { peso_bruto_kg: 510, peso_neto_kg: 500, cantidad_estimada: 30000 })).status, 200);
  assert.equal((await db.collection('ciclos_cultivo').findOne({ _id: cycle })).estado, 'cerrado');
  const quality = await call('/api/calidad-cosecha', 'POST', { granja_id: farmId,
    cosecha_id: harvest.data.id, fecha: iso, gramaje_g: 20, metabisulfito_ppm: 40, textura: 'firme' });
  assert.equal(quality.status, 201);
  assert.equal((await call(`/api/calidad-cosecha/${quality.data.id}/decision`, 'PATCH', { aprobado: true })).status, 403);
  assert.equal((await call(`/api/calidad-cosecha/${quality.data.id}/decision`, 'PATCH', { aprobado: true }, approverToken)).status, 200);
  const invoice = await call('/api/facturas', 'POST', { granja_id: farmId, cliente_id: customer.data.id,
    cosecha_id: harvest.data.id, numero: 'INT-001', fecha: iso,
    vence_at: '2026-12-28T12:00:00.000Z', subtotal: 500, impuestos: 0 });
  assert.equal(invoice.status, 201);
  const account = await call('/api/cuentas', 'POST', { granja_id: farmId, tipo: 'cobrar',
    cliente_id: customer.data.id, factura_id: invoice.data.id, fecha_emision: iso,
    vence_at: '2026-12-28T12:00:00.000Z', monto_original: 500 });
  assert.equal(account.status, 201);
  const payment = await call(`/api/cuentas/${account.data.id}/abonar`, 'PATCH', { monto: 200 });
  assert.equal(payment.status, 200);
  assert.equal(payment.data.saldo_pendiente, '300.00');
  const payroll = await call('/api/nomina', 'POST', { granja_id: farmId, usuario_id: String(reader),
    periodo_inicio: '2026-11-01T00:00:00.000Z', periodo_fin: '2026-11-30T23:59:59.000Z',
    dias_trabajados: 30, sueldo_bruto: 1000, deducciones: 100, cuenta_bancaria: 'CUENTA-ENSAYO-001' });
  assert.equal(payroll.status, 201);
  assert.equal((await call(`/api/nomina/${payroll.data.id}/estado`, 'PATCH', { estado: 'aprobada' })).status, 403);
  assert.equal((await call(`/api/nomina/${payroll.data.id}/estado`, 'PATCH', { estado: 'aprobada' }, approverToken)).status, 200);

  const paths = ['siembras', 'planes-alimentacion', 'mortalidad', 'cosechas', 'calidad-cosecha',
    'clientes', 'facturas', 'cuentas', 'nomina'];
  for (const path of paths) {
    const response = await call(`/api/${path}`);
    assert.equal(response.status, 200, path);
    assert.equal(response.data.length, 1, path);
    assert.equal(response.data[0].tenant_id, String(tenant), path);
    assert.ok(!('cuenta_cifrada' in response.data[0]), path);
    assert.ok(!('ruc_cifrado' in response.data[0]), path);
  }
});
