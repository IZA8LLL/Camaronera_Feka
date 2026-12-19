'use strict';
/* Geolocalización de piscinas: polígonos GeoJSON con índice 2dsphere. */
const mongoose = require('mongoose');
const { id, oid } = require('../config/helpers');
const { piscinasDelMapa, filtroPiscinas } = require('../services/mapa.service');
const { areaHa, centroide, solape, normalizar } = require('../services/geometria.service');
const { distribuir, centroDeGranja, SOLAPE_MAXIMO } = require('../services/trazado.service');
const { enTransaccion, responder, fallo } = require('../services/transaccion.service');
const { cercanasDto } = require('../modules/mapa.specs');

const COLECCION = 'piscinas_estanques';
const piscinas = () => mongoose.connection.db.collection(COLECCION);
const granjas = () => mongoose.connection.db.collection('granjas_camaroneras');
const redondear = (valor, decimales = 2) => Number(valor.toFixed(decimales));

const puedeTrazar = auth => auth.isAdmin || auth.grants.has('piscinas:editar');

function aFeature({ documento, resumen }) {
  return {
    type: 'Feature',
    id: resumen.id,
    geometry: documento.geometria,
    properties: {
      ...resumen,
      area_trazada_ha: redondear(areaHa(documento.geometria)),
      centro: centroide(documento.geometria),
      trazado_origen: documento.trazado_origen ?? null,
      trazado_at: documento.trazado_at ?? null
    }
  };
}

// GET /api/mapa
async function obtenerMapa(req, res, next) {
  try {
    const [filas, listaGranjas] = await Promise.all([
      piscinasDelMapa(req.auth),
      granjas().find({
        tenant_id: req.auth.tenantId, ...(req.auth.isAdmin ? {} : { _id: { $in: req.auth.granjaIds } })
      }, { projection: { codigo: 1, nombre: 1, ubicacion: 1 } }).sort({ nombre: 1 }).toArray()
    ]);
    const trazadas = filas.filter(x => x.documento.geometria);
    res.json({
      type: 'FeatureCollection',
      features: trazadas.map(aFeature),
      granjas: listaGranjas.map(granja => {
        const propias = filas.filter(x => x.documento.granja_id.equals(granja._id));
        const geometrias = propias.map(x => x.documento.geometria).filter(Boolean);
        return {
          id: String(granja._id), codigo: granja.codigo, nombre: granja.nombre, ubicacion: granja.ubicacion ?? null,
          centro: centroDeGranja(granja, geometrias), centro_aproximado: geometrias.length === 0,
          piscinas: propias.length, trazadas: geometrias.length
        };
      }),
      sin_trazar: filas.filter(x => !x.documento.geometria).map(x => x.resumen),
      puede_trazar: puedeTrazar(req.auth)
    });
  } catch (e) { next(e); }
}

// GET /api/mapa/cercanas?lng=&lat=&radio_m=   (distancia 0: la posición está dentro de la piscina)
async function piscinasCercanas(req, res, next) {
  try {
    const consulta = cercanasDto.safeParse(req.query);
    if (!consulta.success) throw fallo(400, 'Indique lng, lat y radio_m válidos');
    const { lng, lat, radio_m } = consulta.data;
    const filas = await piscinasDelMapa(req.auth, [
      { $geoNear: {
        near: { type: 'Point', coordinates: [lng, lat] }, key: 'geometria', distanceField: 'distancia_m',
        maxDistance: radio_m, spherical: true, query: filtroPiscinas(req.auth)
      } },
      { $limit: 20 }
    ]).catch(error => {
      // 27 IndexNotFound, 291 NoQueryExecutionPlans: falta preparar la base.
      if ([27, 291].includes(error?.code)) throw fallo(503, 'Falta el índice geoespacial; ejecute npm run mapa:preparar');
      throw error;
    });
    res.json(filas.map(({ documento, resumen }) => ({ ...resumen, distancia_m: Math.round(documento.distancia_m) })));
  } catch (e) { next(e); }
}

async function piscinaEditable(req, session) {
  if (!oid().safeParse(req.params.id).success) throw fallo(400, 'Identificador inválido');
  const piscina = await piscinas().findOne(
    { $and: [filtroPiscinas(req.auth), { _id: id(req.params.id) }] }, { session, projection: { codigo: 1, area_ha: 1 } }
  );
  if (!piscina) throw fallo(404, 'Piscina inexistente o fuera de alcance');
  return piscina;
}

/** MongoDB localiza las candidatas con el índice; aquí se descuenta el muro compartido. */
async function exigirSinSolape(req, piscinaId, geometria, session) {
  const candidatas = await piscinas().find({
    tenant_id: req.auth.tenantId, _id: { $ne: piscinaId },
    geometria: { $geoIntersects: { $geometry: geometria } }
  }, { session, projection: { codigo: 1, geometria: 1 } }).toArray();
  const otra = candidatas.find(x => solape(geometria, x.geometria) > SOLAPE_MAXIMO);
  if (!otra) return;
  const visible = req.auth.isAdmin || req.auth.piscinaIds.some(x => x.equals(otra._id));
  throw fallo(409, `El trazado se superpone con ${visible ? `la piscina ${otra.codigo}` : 'otra piscina'}`);
}

// PUT /api/piscinas/:id/trazado
async function guardarTrazado(req, res, next) {
  try {
    const geometria = normalizar(req.data.geometria);
    const area = redondear(areaHa(geometria));
    responder(res, await enTransaccion(req, async session => {
      const piscina = await piscinaEditable(req, session);
      await exigirSinSolape(req, piscina._id, geometria, session);
      const ahora = new Date();
      await piscinas().updateOne({ _id: piscina._id, tenant_id: req.auth.tenantId }, { $set: {
        geometria, trazado_origen: 'manual', trazado_at: ahora, trazado_por: req.auth.userId, updated_at: ahora
      } }, { session });
      return {
        cuerpo: {
          id: String(piscina._id), geometria, area_trazada_ha: area, area_ha: piscina.area_ha?.toString() ?? null
        },
        auditoria: { accion: 'trazar', recurso: COLECCION, recursoId: piscina._id, detalle: `${area} ha` }
      };
    }));
  } catch (e) { next(e); }
}

// DELETE /api/piscinas/:id/trazado
async function borrarTrazado(req, res, next) {
  try {
    responder(res, await enTransaccion(req, async session => {
      const piscina = await piscinaEditable(req, session);
      await piscinas().updateOne({ _id: piscina._id, tenant_id: req.auth.tenantId }, {
        $unset: { geometria: '', trazado_origen: '', trazado_at: '', trazado_por: '' }, $set: { updated_at: new Date() }
      }, { session });
      return {
        cuerpo: { id: String(piscina._id) },
        auditoria: { accion: 'borrar_trazado', recurso: COLECCION, recursoId: piscina._id }
      };
    }));
  } catch (e) { next(e); }
}

/**
 * Traza las piscinas que aún no tienen forma. Nunca modifica un trazado existente.
 * También lo usa el cargador de datos de muestra.
 */
async function trazarSinForma({ tenantId, filtro, usuarioId, session }) {
  const pendientes = await piscinas().find(
    { $and: [filtro, { geometria: { $exists: false } }] }, { session, projection: { codigo: 1, area_ha: 1, granja_id: 1 } }
  ).toArray();
  if (!pendientes.length) return [];
  const existentes = await piscinas().find(
    { tenant_id: tenantId, geometria: { $exists: true } }, { session, projection: { granja_id: 1, geometria: 1 } }
  ).toArray();
  const ocupadas = existentes.map(x => x.geometria);
  const ahora = new Date(), hechas = [];

  const claves = [...new Set(pendientes.map(x => String(x.granja_id)))];
  const porId = new Map((await granjas().find({ _id: { $in: claves.map(id) }, tenant_id: tenantId }, { session }).toArray())
    .map(g => [String(g._id), g]));

  for (const clave of claves) {
    const granja = porId.get(clave);
    if (!granja) continue;
    const propias = existentes.filter(x => String(x.granja_id) === clave).map(x => x.geometria);
    const nuevas = distribuir(granja, pendientes.filter(x => String(x.granja_id) === clave), ocupadas, propias);
    // secuencial: va dentro de una transacción, y una sesión de MongoDB no admite operaciones en paralelo.
    for (const { piscina, geometria } of nuevas) {
      const { modifiedCount } = await piscinas().updateOne(
        { _id: piscina._id, tenant_id: tenantId, geometria: { $exists: false } },
        { $set: { geometria, trazado_origen: 'automatico', trazado_at: ahora, trazado_por: usuarioId, updated_at: ahora } },
        { session }
      );
      if (modifiedCount) hechas.push(piscina._id);
      ocupadas.push(geometria);
    }
  }
  return hechas;
}

// POST /api/mapa/trazado-automatico
async function trazarPendientes(req, res, next) {
  try {
    const granjaId = req.data.granja_id && id(req.data.granja_id);
    const filtro = granjaId ? { $and: [filtroPiscinas(req.auth), { granja_id: granjaId }] } : filtroPiscinas(req.auth);
    responder(res, await enTransaccion(req, async session => {
      const hechas = await trazarSinForma({ tenantId: req.auth.tenantId, filtro, usuarioId: req.auth.userId, session });
      return {
        cuerpo: { trazadas: hechas.length, ids: hechas.map(String) },
        ...(hechas.length ? { auditoria: {
          accion: 'trazar_automatico', recurso: COLECCION, recursoId: hechas[0], detalle: `${hechas.length} piscinas`
        } } : {})
      };
    }));
  } catch (e) { next(e); }
}

module.exports = { obtenerMapa, piscinasCercanas, guardarTrazado, borrarTrazado, trazarPendientes, trazarSinForma };
