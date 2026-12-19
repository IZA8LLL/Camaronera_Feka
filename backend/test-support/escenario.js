'use strict';
/* Empresa sintética sobre una MongoDB temporal, con la API escuchando en un puerto libre. */
const { randomUUID } = require('node:crypto');
const { startIsolatedMongo } = require('./isolated-mongo');

async function crearEscenario(t) {
  const mongo = await startIsolatedMongo();
  t.after(() => mongo.stop());
  Object.assign(process.env, {
    NODE_ENV: 'test', MONGO_URI: mongo.uri, MONGO_TLS_CA_FILE: '', MONGO_TLS_CERT_KEY_FILE: '',
    JWT_SECRET: 'clave-sintetica-para-escenarios-de-ensayo-12345',
    ENCRYPTION_KEY_BASE64: Buffer.alloc(32, 9).toString('base64'), APP_ORIGIN: 'http://127.0.0.1:4200'
  });
  const mongoose = require('mongoose');
  const jwt = require('jsonwebtoken');
  const { app, connectDB } = require('../src/server');
  const { sha, dec } = require('../src/config/helpers');
  await connectDB({ revisarEsquema: false });
  // Las pruebas corren sobre el mismo esquema que deja la migración en una base nueva.
  await require('../src/db/migrar').migrarTodo(require('mongoose').connection.db, { aplicar: true });
  const db = mongoose.connection.db;

  const oid = () => new mongoose.Types.ObjectId();
  const dias = n => new Date(Date.now() + n * 86_400_000);
  const ids = Object.fromEntries(['tenant', 'otroTenant', 'granja', 'granjaB', 'granjaAjena', 'piscina', 'piscinaB', 'piscinaC', 'piscinaAjena',
    'ciclo', 'admin', 'supervisor', 'operador', 'lector', 'rolAdmin', 'rolOperador', 'rolLector'].map(clave => [clave, oid()]));
  const tenant_id = ids.tenant;

  await db.collection('granjas_camaroneras').insertMany([
    { _id: ids.granja, tenant_id, codigo: 'G-1', nombre: 'Granja uno', ubicacion: 'Santa Rosa, Provincia de El Oro' },
    { _id: ids.granjaB, tenant_id, codigo: 'G-2', nombre: 'Granja dos', ubicacion: 'Archipiélago de Jambelí, El Oro' },
    { _id: ids.granjaAjena, tenant_id: ids.otroTenant, codigo: 'G-1', nombre: 'Ajena', ubicacion: 'Santa Rosa, El Oro' }
  ]);
  await db.collection('piscinas_estanques').insertMany([
    { _id: ids.piscina, tenant_id, granja_id: ids.granja, codigo: 'P-1', area_ha: dec('4.50'), estado: 'activa' },
    { _id: ids.piscinaB, tenant_id, granja_id: ids.granjaB, codigo: 'P-2', area_ha: dec('6.00'), estado: 'activa' },
    { _id: ids.piscinaC, tenant_id, granja_id: ids.granja, codigo: 'P-3', area_ha: dec('2.00'), estado: 'inactiva' },
    { _id: ids.piscinaAjena, tenant_id: ids.otroTenant, granja_id: ids.granjaAjena, codigo: 'P-1', area_ha: dec('3.00'), estado: 'activa' }
  ]);
  await db.collection('ciclos_cultivo').insertOne({
    _id: ids.ciclo, tenant_id, granja_id: ids.granja, piscina_id: ids.piscina, codigo: 'CIC-2026-P01',
    estado: 'activo', fecha_inicio: dias(-60), biomasa_estimada_kg: dec(0)
  });
  const permiso = async codigo => {
    const [recurso, accion] = codigo.split(':'), _id = oid();
    await db.collection('permisos').insertOne({ _id, tenant_id, codigo, recurso, accion });
    return _id;
  };
  const leer = await permiso('piscinas:leer');
  await db.collection('roles').insertMany([
    { _id: ids.rolAdmin, tenant_id, codigo: 'administrador', activo: true, permiso_ids: [] },
    { _id: ids.rolOperador, tenant_id, codigo: 'operador', activo: true,
      permiso_ids: [leer, await permiso('piscinas:editar')] },
    { _id: ids.rolLector, tenant_id, codigo: 'lector', activo: true, permiso_ids: [leer] }
  ]);
  const usuario = (_id, nombre, rol, granja_ids = [], piscina_ids = []) => ({
    _id, tenant_id, email: `${nombre}@ensayo.invalid`, nombre, activo: true, rol_ids: [rol], granja_ids, piscina_ids
  });
  await db.collection('usuarios').insertMany([
    usuario(ids.admin, 'admin', ids.rolAdmin),
    // Segundo administrador: aprueba lo que registra el primero (separación de funciones).
    usuario(ids.supervisor, 'supervisor', ids.rolAdmin, [ids.granja], [ids.piscina]),
    usuario(ids.operador, 'operador', ids.rolOperador, [ids.granja], [ids.piscina]),
    usuario(ids.lector, 'lector', ids.rolLector, [ids.granja], [ids.piscina])
  ]);

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}`;

  const tokens = {};
  for (const nombre of ['admin', 'supervisor', 'operador', 'lector']) {
    const sid = oid(), jti = randomUUID();
    await db.collection('sesiones_activas').insertOne({
      _id: sid, tenant_id, usuario_id: ids[nombre], jti_hash: sha(jti), revocada: false, expires_at: dias(1)
    });
    tokens[nombre] = jwt.sign({ sub: String(ids[nombre]), tenant_id: String(tenant_id), sid: String(sid), jti },
      process.env.JWT_SECRET, { algorithm: 'HS256', audience: 'by-fekas-erp', issuer: 'by-fekas-corp', expiresIn: '1h' });
  }

  async function api(quien, metodo, ruta, cuerpo, cabeceras = {}) {
    const respuesta = await fetch(base + ruta, {
      method: metodo,
      headers: { authorization: `Bearer ${tokens[quien]}`, ...(cuerpo ? { 'content-type': 'application/json' } : {}), ...cabeceras },
      ...(cuerpo ? { body: JSON.stringify(cuerpo) } : {})
    });
    const texto = await respuesta.text();
    return { status: respuesta.status, data: texto ? JSON.parse(texto) : null, headers: respuesta.headers };
  }
  return { db, ids, api, base, tokens };
}

module.exports = { crearEscenario };
