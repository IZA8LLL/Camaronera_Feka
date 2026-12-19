'use strict';
/* Fase 5: seguridad e integridad (SEC-02, SEC-03, SEC-04, SEC-05, SEC-07, SEC-10, INT-05, INT-06). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { crearEscenario } = require('../test-support/escenario');

const mediana = xs => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const esperarA = async (condicion, ms = 2000) => {
  for (const fin = Date.now() + ms; Date.now() < fin;) { if (await condicion()) return true; await new Promise(r => setTimeout(r, 25)); }
  return false;
};

test('fase 5: alcance, login, fechas, biomasa, cifrado y auditoría', async t => {
  const { db, ids, api } = await crearEscenario(t);
  const mongoose = require('mongoose');
  const { scopeStore, containsWhere } = require('../src/config/helpers');
  const { Piscina } = require('../src/models/piscina.model');
  const hace = dias => new Date(Date.now() - dias * 86_400_000).toISOString();

  await t.test('SEC-02: la URI de producción admite varios hosts', () => {
    const { analizarUriMongo } = require('../src/config/env');
    const uri = analizarUriMongo('mongodb://u:p@a.example:27017,b.example:27017,c.example:27017/by_fekas_corp_db?replicaSet=rs0&tls=true');
    assert.equal(uri.hosts.length, 3);
    assert.equal(uri.base, 'by_fekas_corp_db');
    assert.equal(analizarUriMongo('https://x/by_fekas_corp_db'), null);
  });

  await t.test('SEC-03: un filtro explícito a una granja no asignada no devuelve nada', async () => {
    const ctx = { tenantId: ids.tenant, userId: ids.operador, granjaIds: [ids.granja], piscinaIds: [ids.piscina], isAdmin: false };
    await scopeStore.run(ctx, async () => {
      assert.equal((await Piscina.find({})).length, 1, 'sin filtro ve solo su piscina');
      assert.equal((await Piscina.find({ granja_id: ids.granjaB })).length, 0);
      assert.equal((await Piscina.find({ _id: ids.piscinaB })).length, 0);
      assert.equal(await Piscina.findOne({ _id: ids.piscinaB, granja_id: ids.granjaB }), null);
      assert.equal(await Piscina.countDocuments({ granja_id: ids.granjaB }), 0);
      assert.deepEqual(await Piscina.distinct('codigo', { granja_id: ids.granjaB }), []);
      assert.deepEqual(await Piscina.aggregate([{ $match: { granja_id: ids.granjaB } }]), []);
      assert.equal((await Piscina.updateMany({ granja_id: ids.granjaB }, { $set: { estado: 'inactiva' } })).modifiedCount, 0);
      assert.equal((await Piscina.deleteMany({ _id: ids.piscinaB })).deletedCount, 0);
      await assert.rejects(Piscina.insertMany([{ tenant_id: ids.tenant, granja_id: ids.granjaB, codigo: 'P-9' }]), /fuera de alcance/);
      await assert.rejects(Piscina.bulkWrite([{ deleteOne: { filter: { _id: ids.piscinaB } } }]), /bulkWrite no está permitido/);
    });
    assert.equal(await db.collection('piscinas_estanques').countDocuments({ _id: ids.piscinaB, estado: 'activa' }), 1);
    // Otro tenant: ni siquiera el administrador ve lo ajeno.
    await scopeStore.run({ ...ctx, isAdmin: true }, async () => {
      assert.equal((await Piscina.find({ tenant_id: ids.otroTenant })).length, 0);
    });
    const ciclico = { a: {} }; ciclico.a.b = ciclico;
    assert.equal(containsWhere(ciclico), false, 'un objeto cíclico no causa recursión infinita');
    assert.equal(containsWhere({ x: new mongoose.Types.ObjectId(), y: [{ $where: '1' }] }), true);
  });

  await t.test('SEC-04: el login tarda lo mismo exista o no el correo', async () => {
    const { hashContrasena } = require('../src/models/usuario.model');
    const { login } = require('../src/controllers/auth.controller');
    await db.collection('usuarios').updateOne({ _id: ids.operador }, { $set: { password_hash: await hashContrasena('una-contrasena-de-ensayo') } });
    // Se llama al controlador directamente: el límite de 5 intentos por correo impediría medir.
    const intento = async email => {
      const req = { data: { email, password: 'contrasena-equivocada' }, ip: '127.0.0.1', get: () => '' };
      let status;
      const res = { status(s) { status = s; return this; }, json() { return this; }, cookie() { return this; } };
      const inicio = process.hrtime.bigint();
      await login(req, res, error => { throw error; });
      assert.equal(status, 401);
      return Number(process.hrtime.bigint() - inicio) / 1e6;
    };
    await intento('nadie@ensayo.invalid'); // calienta el hash ficticio
    const existe = [], noExiste = [];
    for (let i = 0; i < 15; i++) {
      existe.push(await intento('operador@ensayo.invalid'));
      noExiste.push(await intento(`nadie${i}@ensayo.invalid`));
    }
    const proporcion = mediana(noExiste) / mediana(existe);
    assert.ok(proporcion > 0.6 && proporcion < 1.6, `medianas ${mediana(existe).toFixed(1)} ms y ${mediana(noExiste).toFixed(1)} ms`);
  });

  await t.test('SEC-05: el correo es único en todo el sistema', async () => {
    await assert.rejects(db.collection('usuarios').insertOne({ tenant_id: ids.otroTenant, email: 'operador@ensayo.invalid', nombre: 'otro' }),
      error => error.code === 11000);
    const r = await api('admin', 'POST', '/api/usuarios', { nombre: 'Repetido', email: 'LECTOR@ensayo.invalid',
      contrasena: 'contrasena-de-ensayo-larga', rol_ids: [String(ids.rolLector)], granja_ids: [], piscina_ids: [] });
    assert.equal(r.status, 409, JSON.stringify(r.data));
  });

  const muestreo = (fecha, biomasa) => api('admin', 'POST', '/api/muestreos', {
    granja_id: String(ids.granja), piscina_id: String(ids.piscina), ciclo_id: String(ids.ciclo), fecha,
    peso_promedio_g: 12.5, talla_promedio_cm: 10, muestra_individuos: 100, biomasa_estimada_kg: biomasa
  });

  await t.test('INT-05: fechas futuras o anteriores al ciclo se rechazan', async () => {
    const futura = await muestreo('2099-01-01T12:00:00.000Z', 100);
    assert.equal(futura.status, 400);
    assert.match(futura.data.error, /futura/);
    const antigua = await muestreo(hace(90), 100);
    assert.equal(antigua.status, 400);
    assert.match(antigua.data.error, /anterior al inicio del ciclo CIC-2026-P01/);
    const ciclo = await api('admin', 'POST', '/api/ciclos', { granja_id: String(ids.granjaB), piscina_id: String(ids.piscinaB), fecha_inicio: '2099-01-01T00:00:00.000Z' });
    assert.equal(ciclo.status, 400);
  });

  await t.test('INT-06: el panel muestra la biomasa del último muestreo por fecha', async () => {
    assert.equal((await muestreo(hace(1), 7000)).status, 201);
    assert.equal((await muestreo(hace(10), 5000)).status, 201, 'llega después pero es más antiguo');
    const panel = await api('admin', 'GET', '/api/piscinas');
    const p1 = panel.data.find(p => p.codigo === 'P-1');
    assert.equal(Number(p1.biomasa_kg), 7000);
    assert.equal(panel.data.find(p => p.codigo === 'P-2').biomasa_kg, null);
  });

  await t.test('SEC-07 y SEC-10: ver un dato cifrado exige permiso y queda registrado', async () => {
    const alta = await api('admin', 'POST', '/api/proveedores', { codigo: 'PROV-C', nombre: 'Cifrado S.A.', ruc: '0991234567001', cuenta_bancaria: '2200334455' });
    assert.equal(alta.status, 201, JSON.stringify(alta.data));
    const doc = await db.collection('proveedores').findOne({ codigo: 'PROV-C' });
    const { CLAVE_ACTUAL, descifrarCampo } = require('../src/services/crypto.service');
    assert.equal(doc.ruc_key_id, CLAVE_ACTUAL);
    assert.notEqual(doc.ruc_cifrado.toString('hex').includes(Buffer.from('0991234567001').toString('hex')), true);

    const visto = await api('admin', 'GET', `/api/datos-protegidos/proveedores/${doc._id}`);
    assert.equal(visto.status, 200);
    assert.deepEqual(visto.data, { ruc: '0991234567001', cuenta_bancaria: '2200334455' });
    assert.equal(visto.headers.get('cache-control'), 'no-store');
    assert.equal(await db.collection('logs_auditoria').countDocuments({ accion: 'revelar', resultado: 'exito', recurso_id: doc._id }), 1);

    assert.equal((await api('lector', 'GET', `/api/datos-protegidos/proveedores/${doc._id}`)).status, 403);
    assert.equal(await db.collection('logs_auditoria').countDocuments({ accion: 'revelar', resultado: 'denegado', usuario_id: ids.lector }), 1);

    // El mismo valor copiado a otra empresa no se descifra: los datos asociados lo ligan a la suya.
    assert.throws(() => descifrarCampo('ruc', { ...doc, tenant_id: ids.otroTenant }, 'proveedores'));
    assert.throws(() => descifrarCampo('ruc', doc, 'clientes_empacadoras'));
  });

  await t.test('SEC-10: un 403 deja registro', async () => {
    const r = await api('lector', 'POST', '/api/muestreos', {});
    assert.equal(r.status, 403);
    assert.ok(await esperarA(async () => await db.collection('logs_auditoria').countDocuments(
      { accion: 'acceso', resultado: 'denegado', usuario_id: ids.lector, recurso: 'muestreos' }) === 1));
  });

  await t.test('SEC-07: lo cifrado con el formato anterior se recifra una sola vez', async () => {
    const { createCipheriv, randomBytes } = require('node:crypto');
    const { aesKey } = require('../src/config/env');
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', aesKey, iv);
    const data = Buffer.concat([cipher.update('0790000000001', 'utf8'), cipher.final()]);
    const { insertedId } = await db.collection('clientes_empacadoras').insertOne({
      tenant_id: ids.tenant, codigo: 'CLI-VIEJO', nombre: 'Formato anterior', ruc_cifrado: data, ruc_iv: iv, ruc_tag: cipher.getAuthTag(), activo: true
    });
    const { recifrar } = require('../src/db/cifrado.migracion');
    assert.deepEqual(await recifrar(db), [{ coleccion: 'clientes_empacadoras', campo: 'ruc', pendientes: 1, recifrados: 0, ilegibles: 0 }]);
    assert.equal((await db.collection('clientes_empacadoras').findOne({ _id: insertedId })).ruc_key_id, undefined, 'la simulación no escribe');
    assert.deepEqual((await recifrar(db, { aplicar: true }))[0], { coleccion: 'clientes_empacadoras', campo: 'ruc', pendientes: 1, recifrados: 1, ilegibles: 0 });
    assert.deepEqual(await recifrar(db, { aplicar: true }), []);
    const visto = await api('admin', 'GET', `/api/datos-protegidos/clientes/${insertedId}`);
    assert.deepEqual(visto.data, { ruc: '0790000000001' });
  });

  await t.test('SEC-07: con una clave nueva se sigue leyendo lo cifrado con la anterior', async () => {
    const doc = await db.collection('proveedores').findOne({ codigo: 'PROV-C' });
    const serializado = JSON.stringify({ ...doc, _id: String(doc._id), tenant_id: String(doc.tenant_id),
      ruc_cifrado: doc.ruc_cifrado.toString('base64'), ruc_iv: doc.ruc_iv.toString('base64'), ruc_tag: doc.ruc_tag.toString('base64') });
    const programa = `
      const d = JSON.parse(process.argv[1]);
      for (const k of ['ruc_cifrado', 'ruc_iv', 'ruc_tag']) d[k] = Buffer.from(d[k], 'base64');
      const c = require(${JSON.stringify(path.join(__dirname, '../src/services/crypto.service'))});
      process.stdout.write(JSON.stringify({ texto: c.descifrarCampo('ruc', d, 'proveedores'), nueva: c.CLAVE_ACTUAL }));`;
    const salida = await new Promise((resolve, reject) => {
      const hijo = spawn(process.execPath, ['-e', programa, serializado], { env: { ...process.env,
        ENCRYPTION_KEY_BASE64: Buffer.alloc(32, 7).toString('base64'), ENCRYPTION_KEYS_ANTERIORES: process.env.ENCRYPTION_KEY_BASE64 } });
      let out = '', err = '';
      hijo.stdout.on('data', x => { out += x; });
      hijo.stderr.on('data', x => { err += x; });
      hijo.on('close', code => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(err))));
    });
    assert.equal(salida.texto, '0991234567001');
    assert.notEqual(salida.nueva, doc.ruc_key_id);
  });
});
