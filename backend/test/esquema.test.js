'use strict';
/* DB-01, DB-02 y DB-07 sobre una MongoDB temporal vacía. */
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { startIsolatedMongo } = require('../test-support/isolated-mongo');

test('esquema: una base vacía queda completa con la migración y el bootstrap', async t => {
  const mongo = await startIsolatedMongo('esquema_nuevo');
  t.after(() => mongo.stop());
  Object.assign(process.env, {
    NODE_ENV: 'test', MONGO_URI: mongo.uri, MONGO_TLS_CA_FILE: '', MONGO_TLS_CERT_KEY_FILE: '',
    JWT_SECRET: 'clave-sintetica-para-escenarios-de-ensayo-12345',
    ENCRYPTION_KEY_BASE64: Buffer.alloc(32, 5).toString('base64'), APP_ORIGIN: 'http://127.0.0.1:4200',
    BOOTSTRAP_EMAIL: 'admin@ejemplo.test', BOOTSTRAP_PASSWORD: 'frase-sintetica-de-arranque-1'
  });
  const { bootstrap, connectDB } = require('../src/server');
  const { INDICES, prepararEsquema, revisarEsquema } = require('../src/db/esquema.migracion');
  const { migrarTodo, ACCIONES } = require('../src/db/migrar');
  const conectar = async () => { await connectDB({ revisarEsquema: false }); return mongoose.connection.db; };
  const tenant_id = new mongoose.Types.ObjectId();

  await t.test('DB-07: si el bootstrap falla a mitad, no deja permisos, roles ni usuarios', async () => {
    const db = await conectar();
    await db.createCollection('usuarios', { validator: { $jsonSchema: { required: ['campo_que_nadie_envia'] } } });
    await mongoose.disconnect();
    await assert.rejects(bootstrap(), /no se completó y no dejó datos/);
    const despues = await conectar();
    for (const coleccion of ['permisos', 'roles', 'usuarios']) {
      assert.equal(await despues.collection(coleccion).countDocuments(), 0, coleccion);
    }
    await despues.command({ collMod: 'usuarios', validator: {} });
    await mongoose.disconnect();
  });

  await t.test('DB-07: con un validador que solo admite cinco acciones, el bootstrap lo amplía y termina', async () => {
    const db = await conectar();
    await db.command({ collMod: 'permisos', validator: { $jsonSchema: { bsonType: 'object',
      properties: { accion: { enum: ['leer', 'crear', 'editar', 'eliminar', 'aprobar'] } } } } });
    await mongoose.disconnect();
    await bootstrap();
    const despues = await conectar();
    assert.equal(await despues.collection('usuarios').countDocuments(), 1);
    assert.equal(await despues.collection('roles').countDocuments(), 1);
    assert.ok(await despues.collection('permisos').countDocuments({ accion: 'gestionar' }));
    const [info] = await despues.listCollections({ name: 'permisos' }).toArray();
    assert.deepEqual([...info.options.validator.$jsonSchema.properties.accion.enum].sort(), [...ACCIONES].sort());
  });

  await t.test('DB-01: la base queda con todos los índices del modelo y repetir la migración no cambia nada', async () => {
    const db = mongoose.connection.db;
    assert.deepEqual(await revisarEsquema(db), []);
    assert.deepEqual(await migrarTodo(db), []);
    assert.ok(INDICES.length >= 50);
    const factura = { tenant_id, numero: 'F-001', fecha: new Date() };
    await db.collection('facturas_venta').insertOne({ ...factura });
    await assert.rejects(db.collection('facturas_venta').insertOne({ ...factura }), error => error.code === 11000);
    // Los índices únicos con filtro aceptan varios registros sin el campo.
    await db.collection('movimientos_kardex').insertMany([{ tenant_id }, { tenant_id }]);
  });

  await t.test('DB-01: datos repetidos o un índice distinto bloquean ese paso sin detener el resto', async () => {
    const otra = mongoose.connection.client.db('migracion_con_conflictos');
    await otra.collection('ordenes_compra').insertMany([{ tenant_id, numero: 'OC-1' }, { tenant_id, numero: 'OC-1' }]);
    await otra.collection('bodegas').createIndex({ tenant_id: 1, granja_id: 1, codigo: 1 }, { name: 'uniq_bodega_codigo_viejo' });
    const avisos = [];
    await prepararEsquema(otra, { aplicar: true, alAvanzar: texto => avisos.push(texto) });
    const bloqueados = avisos.filter(texto => texto.startsWith('bloqueado'));
    assert.equal(bloqueados.length, 2, bloqueados.join('\n'));
    assert.match(bloqueados.join('\n'), /ordenes_compra: 1 grupos repetidos/);
    assert.match(bloqueados.join('\n'), /uniq_bodega_codigo_viejo existe con otras opciones/);
    const nombres = (await otra.collection('ordenes_compra').indexes()).map(x => x.name);
    assert.ok(!nombres.includes('uniq_orden_numero'));
    assert.ok(nombres.includes('ordenes_estado'), 'los demás índices de la colección sí se crean');
    assert.equal((await revisarEsquema(otra)).length, 2, 'solo quedan pendientes los bloqueados');
  });

  await t.test('DB-02: el último consumo de una piscina examina un solo documento', async () => {
    const db = mongoose.connection.db;
    const piscinas = Array.from({ length: 20 }, () => new mongoose.Types.ObjectId());
    await db.collection('consumo_alimento_diario').insertMany(piscinas.flatMap(piscina_id =>
      Array.from({ length: 100 }, (_, dia) => ({ tenant_id, piscina_id, fecha: new Date(Date.UTC(2026, 0, 1 + dia)) }))));
    const plan = await db.collection('consumo_alimento_diario')
      .find({ tenant_id, piscina_id: piscinas[7] }).sort({ fecha: -1 }).limit(1).explain('executionStats');
    assert.equal(plan.executionStats.totalDocsExamined, 1);
    assert.match(JSON.stringify(plan.queryPlanner.winningPlan), /"indexName":"consumo_piscina"/);
  });
});
