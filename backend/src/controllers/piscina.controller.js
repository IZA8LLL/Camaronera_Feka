'use strict';
/* Controlador de Piscinas: lectura de estanques con estado actual.
   Para cada piscina devuelve el último registro de agua, ciclo activo y FCA.
   PERF-01: una sola agregación, sin importar cuántas piscinas haya. Cada $lookup trae como mucho un
   documento por piscina y usa los índices {tenant_id, piscina_id, fecha: -1} de la migración. */
const mongoose = require('mongoose');

const ultimo = (from, tenantId, project) => ({ $lookup: {
  from, localField: '_id', foreignField: 'piscina_id', as: from,
  pipeline: [{ $match: { tenant_id: tenantId } }, { $sort: { fecha: -1 } }, { $limit: 1 }, { $project: project }]
} });

// GET /api/piscinas
async function listarPiscinas(req, res, next) {
  try {
    const tenantId = req.auth.tenantId;
    const filter = { tenant_id: tenantId };
    if (!req.auth.isAdmin) {
      filter.granja_id = { $in: req.auth.granjaIds };
      filter._id = { $in: req.auth.piscinaIds };
    }
    const pools = await mongoose.connection.db.collection('piscinas_estanques').aggregate([
      { $match: filter },
      { $sort: { codigo: 1 } },
      ultimo('parametros_agua', tenantId,
        { oxigeno_mg_l: 1, salinidad_ppt: 1, ph: 1, temperatura_c: 1, amonio_mg_l: 1, alerta: 1, fecha: 1 }),
      ultimo('consumo_alimento_diario', tenantId, { fca: 1, cantidad_kg: 1, fecha: 1 }),
      { $lookup: { from: 'ciclos_cultivo', localField: '_id', foreignField: 'piscina_id', as: 'ciclos_cultivo',
        pipeline: [{ $match: { tenant_id: tenantId, estado: 'activo' } }, { $limit: 1 },
          { $project: { biomasa_estimada_kg: 1, codigo: 1, especie: 1, fecha_inicio: 1, updated_at: 1 } }] } },
      // INT-06: la biomasa sale del último muestreo del ciclo activo por fecha, no del valor inicial del ciclo.
      { $lookup: { from: 'muestreos_biometricos', localField: '_id', foreignField: 'piscina_id', as: 'muestreos_biometricos',
        let: { ciclo: { $first: '$ciclos_cultivo._id' } },
        pipeline: [{ $match: { tenant_id: tenantId, $expr: { $eq: ['$ciclo_id', '$$ciclo'] } } }, { $sort: { fecha: -1 } }, { $limit: 1 },
          { $project: { biomasa_estimada_kg: 1, fecha: 1 } }] } },
      { $lookup: { from: 'granjas_camaroneras', localField: 'granja_id', foreignField: '_id', as: 'granjas_camaroneras',
        pipeline: [{ $match: { tenant_id: tenantId } }, { $project: { nombre: 1, codigo: 1 } }] } }
    ]).toArray();

    res.json(pools.map(filaDePiscina));
  } catch (e) { next(e); }
}

// Decimal128 y números a texto; lo que no está, null.
const texto = valor => valor?.toString() || null;
const AGUA = ['oxigeno_mg_l', 'salinidad_ppt', 'ph', 'temperatura_c', 'amonio_mg_l'];

function datosGranja(granja = {}) {
  return {
    granja_nombre: granja.nombre || (granja.codigo ? `Granja ${granja.codigo}` : 'Granja Principal'),
    granja_codigo: granja.codigo || 'GRA-01'
  };
}

function datosCiclo(ciclo, muestreo) {
  return {
    ciclo_id: ciclo ? String(ciclo._id) : null,
    ciclo_codigo: ciclo?.codigo || null,
    especie: ciclo?.especie || null,
    fecha_inicio_ciclo: ciclo?.fecha_inicio || null,
    // INT-06: el último muestreo manda; si no hay, la estimación del ciclo.
    biomasa_kg: texto(muestreo?.biomasa_estimada_kg ?? ciclo?.biomasa_estimada_kg),
    biomasa_actualizada_at: muestreo?.fecha || ciclo?.updated_at || null
  };
}

function datosAgua(agua = {}) {
  return {
    ...Object.fromEntries(AGUA.map(campo => [campo, texto(agua[campo])])),
    alerta: agua.alerta || false,
    ultima_lectura_agua: agua.fecha || null
  };
}

function datosConsumo(consumo = {}) {
  return { fca: texto(consumo.fca), ultimo_consumo_kg: texto(consumo.cantidad_kg), fecha_ultimo_consumo: consumo.fecha || null };
}

function filaDePiscina(p) {
  const [ciclo] = p.ciclos_cultivo, [muestreo] = p.muestreos_biometricos;
  return {
    id: String(p._id),
    codigo: p.codigo,
    granja_id: String(p.granja_id),
    ...datosGranja(p.granjas_camaroneras[0]),
    area_ha: p.area_ha?.toString(),
    profundidad_m: p.profundidad_m?.toString(),
    capacidad_m3: p.capacidad_m3?.toString(),
    estado: p.estado,
    ...datosCiclo(ciclo, muestreo),
    ...datosAgua(p.parametros_agua[0]),
    ...datosConsumo(p.consumo_alimento_diario[0])
  };
}

module.exports = { listarPiscinas };
