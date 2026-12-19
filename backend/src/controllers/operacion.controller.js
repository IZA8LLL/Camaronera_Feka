'use strict';
/* Controlador de Operaciones: Muestreos, Parámetros de agua, Alimentación, Kardex, Granjas y Ciclos.
   Validación de ciclo/piscina y transacción de inventario para alimentación. */
const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const { id, oid, dec, safeText } = require('../config/helpers');
const { Ciclo } = require('../models/ciclo.model');
const { Piscina } = require('../models/piscina.model');
const { Muestreo } = require('../models/muestreo.model');
const { Agua } = require('../models/agua.model');
const { Consumo } = require('../models/consumo.model');
const { Lote, Kardex } = require('../models/inventario.model');
const { enTransaccion, responder, fallo } = require('../services/transaccion.service');

// Categorías de insumo que pueden darse como alimento. Cualquier otra (químicos, fertilizantes…) se rechaza.
const CATEGORIAS_ALIMENTO = new Set(['balanceado']);

/** Rechaza un lote vencido en la fecha del consumo o cuyo producto no es alimento. */
async function exigirLoteApto(lote, fecha, session) {
  if (lote.vence_at && lote.vence_at.getTime() < fecha.getTime()) {
    throw fallo(409, `El lote ${lote.codigo_lote} venció el ${lote.vence_at.toISOString().slice(0, 10)}`);
  }
  const producto = lote.producto_id && await mongoose.connection.db.collection('insumos_productos').findOne(
    { _id: lote.producto_id, tenant_id: lote.tenant_id }, { session, projection: { categoria: 1 } }
  );
  if (!producto || !CATEGORIAS_ALIMENTO.has(producto.categoria)) {
    throw fallo(409, 'El producto del lote no está autorizado como alimento');
  }
}

// Verificar que el pool y ciclo pertenecen al usuario
function allowedPool(req, granjaId, piscinaId) {
  if (req.auth?.isAdmin) return true;
  const matchGranja = req.auth.granjaIds?.some(x => x.equals(granjaId));
  const matchPiscina = req.auth.piscinaIds?.some(x => x.equals(piscinaId));
  return matchGranja && matchPiscina;
}

/** El ciclo activo de esa piscina y granja, o null si no corresponde o está fuera del alcance. */
async function checkCycle(req, granjaId, piscinaId, cicloId) {
  if (!allowedPool(req, granjaId, piscinaId)) return null;
  const pool = await Piscina.exists({
    _id: piscinaId, tenant_id: req.auth.tenantId, granja_id: granjaId
  });
  if (!pool) return null;
  return Ciclo.findOne({
    _id: cicloId, tenant_id: req.auth.tenantId, granja_id: granjaId,
    piscina_id: piscinaId, estado: 'activo'
  }).select('fecha_inicio codigo').lean();
}

// INT-05: un registro de campo no puede ser futuro (más allá de un margen para relojes desfasados)
// ni anterior al día en que empezó el ciclo. Los días se cuentan en hora de Ecuador (UTC-5, sin horario de verano).
const MARGEN_FUTURO_MS = 10 * 60 * 1000;
const diaEcuador = fecha => Math.floor((fecha.getTime() - 5 * 3_600_000) / 86_400_000);
const textoDia = fecha => new Date(fecha.getTime() - 5 * 3_600_000).toISOString().slice(0, 10);

function exigirFechaOperativa(fecha, ciclo) {
  if (fecha.getTime() > Date.now() + MARGEN_FUTURO_MS) throw fallo(400, 'La fecha del registro no puede ser futura');
  if (ciclo.fecha_inicio && diaEcuador(fecha) < diaEcuador(ciclo.fecha_inicio)) {
    throw fallo(400, `La fecha es anterior al inicio del ciclo ${ciclo.codigo} (${textoDia(ciclo.fecha_inicio)})`);
  }
}

// POST /api/muestreos
async function crearMuestreo(req, res, next) {
  try {
    const d = req.data;
    const granja = id(d.granja_id), pool = id(d.piscina_id), cycle = id(d.ciclo_id);

    responder(res, await enTransaccion(req, async session => {
      const ciclo = await checkCycle(req, granja, pool, cycle);
      if (!ciclo) throw fallo(403, 'Ciclo/piscina fuera de alcance');
      exigirFechaOperativa(new Date(d.fecha), ciclo);
      const [doc] = await Muestreo.create([{
        tenant_id: req.auth.tenantId,
        granja_id: granja,
        piscina_id: pool,
        ciclo_id: cycle,
        usuario_id: req.auth.userId,
        fecha: new Date(d.fecha),
        peso_promedio_g: dec(d.peso_promedio_g),
        talla_promedio_cm: dec(d.talla_promedio_cm),
        muestra_individuos: d.muestra_individuos,
        biomasa_estimada_kg: dec(d.biomasa_estimada_kg),
        ...(d.observacion ? { observacion: safeText(d.observacion) } : {})
      }], { session });
      return {
        status: 201,
        cuerpo: { id: String(doc._id), fecha: doc.fecha.toISOString() },
        auditoria: { accion: 'crear', recurso: 'muestreos_biometricos', recursoId: doc._id }
      };
    }));
  } catch (e) { next(e); }
}

// POST /api/parametros-agua
async function crearParametrosAgua(req, res, next) {
  try {
    const d = req.data;
    const granja = id(d.granja_id), pool = id(d.piscina_id), cycle = id(d.ciclo_id);

    responder(res, await enTransaccion(req, async session => {
      const ciclo = await checkCycle(req, granja, pool, cycle);
      if (!ciclo) throw fallo(403, 'Ciclo/piscina fuera de alcance');
      exigirFechaOperativa(new Date(d.fecha), ciclo);
      const [doc] = await Agua.create([{
        tenant_id: req.auth.tenantId,
        granja_id: granja,
        piscina_id: pool,
        ciclo_id: cycle,
        usuario_id: req.auth.userId,
        fecha: new Date(d.fecha),
        oxigeno_mg_l: dec(d.oxigeno_mg_l),
        salinidad_ppt: dec(d.salinidad_ppt),
        ph: dec(d.ph),
        temperatura_c: dec(d.temperatura_c),
        amonio_mg_l: dec(d.amonio_mg_l),
        alerta: d.oxigeno_mg_l < 4 || d.ph < 7 || d.ph > 9 || d.amonio_mg_l > 1
      }], { session });
      return {
        status: 201,
        cuerpo: { id: String(doc._id), alerta: doc.alerta },
        auditoria: { accion: 'crear', recurso: 'parametros_agua', recursoId: doc._id }
      };
    }));
  } catch (e) { next(e); }
}

// POST /api/alimentacion
async function crearAlimentacion(req, res, next) {
  try {
    const d = req.data;
    const granja = id(d.granja_id), pool = id(d.piscina_id);
    const cycle = id(d.ciclo_id), lote = id(d.lote_id);

    responder(res, await enTransaccion(req, async session => {
      const ciclo = await checkCycle(req, granja, pool, cycle);
      if (!ciclo) throw fallo(403, 'Ciclo/piscina fuera de alcance');
      exigirFechaOperativa(new Date(d.fecha), ciclo);

      // Descontar inventario atómicamente
      const inventory = await Lote.findOneAndUpdate(
        { _id: lote, granja_id: granja, cantidad_actual: { $gte: dec(d.cantidad_kg) } },
        { $inc: { cantidad_actual: dec(-d.cantidad_kg) } },
        { returnDocument: 'after', session }
      );

      if (!inventory) {
        throw fallo(409, 'Lote inexistente o saldo insuficiente');
      }
      await exigirLoteApto(inventory, new Date(d.fecha), session);

      const [doc] = await Consumo.create([{
        tenant_id: req.auth.tenantId,
        granja_id: granja,
        piscina_id: pool,
        ciclo_id: cycle,
        lote_id: lote,
        usuario_id: req.auth.userId,
        fecha: new Date(d.fecha),
        cantidad_kg: dec(d.cantidad_kg),
        ...(d.fca !== undefined ? { fca: dec(d.fca) } : {}),
        ...(d.biomasa_kg !== undefined ? { biomasa_kg: dec(d.biomasa_kg) } : {}),
        ...(d.observacion ? { observacion: safeText(d.observacion) } : {})
      }], { session });

      // Registrar movimiento Kardex
      await Kardex.create([{
        tenant_id: req.auth.tenantId,
        granja_id: granja,
        bodega_id: inventory.bodega_id,
        lote_id: lote,
        usuario_id: req.auth.userId,
        fecha: new Date(),
        tipo: 'salida',
        cantidad: dec(d.cantidad_kg),
        saldo_posterior: inventory.cantidad_actual,
        referencia: randomUUID(),
        motivo: 'Alimentación diaria'
      }], { session });

      return {
        status: 201,
        cuerpo: { id: String(doc._id) },
        auditoria: { accion: 'crear', recurso: 'consumo_alimento_diario', recursoId: doc._id }
      };
    }));
  } catch (e) { next(e); }
}

// GET /api/kardex
async function listarKardex(req, res, next) {
  try {
    const rows = await Kardex.find({})
      .sort({ fecha: -1 })
      .limit(100)
      .select('bodega_id lote_id fecha tipo cantidad saldo_posterior referencia motivo')
      .lean();

    res.json(rows.map(x => ({
      id: String(x._id),
      bodega_id: String(x.bodega_id),
      lote_id: String(x.lote_id),
      fecha: x.fecha,
      tipo: x.tipo,
      cantidad: x.cantidad?.toString(),
      saldo_posterior: x.saldo_posterior?.toString(),
      referencia: x.referencia,
      motivo: x.motivo
    })));
  } catch (e) { next(e); }
}

// GET /api/lotes
async function listarLotes(req, res, next) {
  try {
    // ?uso=alimentacion deja solo lo que se puede dar de comer hoy: con saldo, vigente y de una categoría de alimento.
    const paraAlimentar = req.query.uso === 'alimentacion';
    const rows = await Lote.find({
      tenant_id: req.auth.tenantId,
      ...(paraAlimentar ? { cantidad_actual: { $gt: dec(0) }, $or: [{ vence_at: null }, { vence_at: { $gte: new Date() } }] } : {})
    })
      .sort({ fecha_ingreso: -1 })
      .limit(200)
      .lean();
    const productos = new Map((await mongoose.connection.db.collection('insumos_productos').find(
      { tenant_id: req.auth.tenantId, _id: { $in: rows.map(x => x.producto_id).filter(Boolean) } },
      { projection: { nombre: 1, categoria: 1 } }
    ).toArray()).map(x => [String(x._id), x]));

    res.json(rows.filter(x => !paraAlimentar || CATEGORIAS_ALIMENTO.has(productos.get(String(x.producto_id))?.categoria)).map(x => ({
      id: String(x._id),
      _id: String(x._id),
      granja_id: String(x.granja_id),
      bodega_id: String(x.bodega_id),
      codigo_lote: x.codigo_lote,
      cantidad_actual: Number(x.cantidad_actual?.toString() || 0),
      costo_unitario: Number(x.costo_unitario?.toString() || 0),
      vence_at: x.vence_at || null,
      producto: productos.get(String(x.producto_id))?.nombre || null,
      categoria: productos.get(String(x.producto_id))?.categoria || null
    })));
  } catch (e) { next(e); }
}

// GET /api/granjas
async function listarGranjas(req, res, next) {
  try {
    const filter = { tenant_id: req.auth.tenantId };
    if (!req.auth.isAdmin) {
      filter._id = { $in: req.auth.granjaIds };
    }
    const rows = await mongoose.connection.db.collection('granjas_camaroneras')
      .find(filter)
      .sort({ nombre: 1 })
      .toArray();

    res.json(rows.map(x => ({
      id: String(x._id),
      _id: String(x._id),
      codigo: x.codigo,
      nombre: x.nombre,
      ubicacion: x.ubicacion
    })));
  } catch (e) { next(e); }
}

async function scopedPool(req, granjaId, piscinaId) {
  if (!allowedPool(req, granjaId, piscinaId)) return false;
  return !!await Piscina.exists({
    _id: piscinaId, tenant_id: req.auth.tenantId, granja_id: granjaId
  });
}

async function nextCycleCode(tenantId, year, session) {
  const prefix = `CIC-${year}-P`;
  const rows = await mongoose.connection.db.collection('ciclos_cultivo')
    .find({ tenant_id: tenantId, codigo: new RegExp(`^${prefix}[0-9]+$`) }, { session })
    .project({ codigo: 1 }).toArray();
  const maxNum = rows.reduce((max, row) => Math.max(max, Number(row.codigo.slice(prefix.length))), 0);
  return { maxNum, nextCodigo: `${prefix}${String(maxNum + 1).padStart(2, '0')}` };
}

// GET calcula el siguiente código; nunca crea documentos.
async function obtenerSiguienteCiclo(req, res, next) {
  try {
    if (!oid().safeParse(req.query.granja_id).success ||
        !oid().safeParse(req.query.piscina_id).success) {
      return res.status(400).json({ error: 'Granja y piscina requeridas' });
    }
    const fecha = req.query.fecha ? new Date(req.query.fecha) : new Date();
    if (Number.isNaN(fecha.getTime())) return res.status(400).json({ error: 'Fecha inválida' });
    const granjaId = id(req.query.granja_id), piscinaId = id(req.query.piscina_id);
    if (!await scopedPool(req, granjaId, piscinaId)) {
      return res.status(403).json({ error: 'Piscina fuera de alcance' });
    }
    const year = fecha.getUTCFullYear();
    const { maxNum, nextCodigo } = await nextCycleCode(req.auth.tenantId, year);
    const ciclos = await Ciclo.find({ piscina_id: piscinaId, granja_id: granjaId })
      .select('codigo estado piscina_id granja_id').sort({ codigo: 1 }).lean();
    res.json({
      year, total_registrados: maxNum, siguiente_codigo: nextCodigo, siguiente_id: null,
      ciclos_existentes: ciclos.map(c => ({
        id: String(c._id), codigo: c.codigo, estado: c.estado,
        piscina_id: String(c.piscina_id), granja_id: String(c.granja_id)
      }))
    });
  } catch (e) { next(e); }
}

// POST crea un ciclo activo con permiso explícito y vínculo comprobado.
async function crearCiclo(req, res, next) {
  try {
    const granjaId = id(req.data.granja_id), piscinaId = id(req.data.piscina_id);
    if (!await scopedPool(req, granjaId, piscinaId)) {
      return res.status(403).json({ error: 'Piscina fuera de alcance' });
    }
    const fecha = new Date(req.data.fecha_inicio);
    if (fecha.getTime() > Date.now() + MARGEN_FUTURO_MS) {
      return res.status(400).json({ error: 'El ciclo no puede empezar en una fecha futura' });
    }
    responder(res, await enTransaccion(req, async session => {
      if (await Ciclo.exists({ piscina_id: piscinaId, estado: 'activo' }).session(session)) {
        throw fallo(409, 'La piscina ya tiene un ciclo activo');
      }
      const { nextCodigo } = await nextCycleCode(req.auth.tenantId, fecha.getUTCFullYear(), session);
      const [cycle] = await Ciclo.create([{
        tenant_id: req.auth.tenantId, granja_id: granjaId, piscina_id: piscinaId,
        codigo: nextCodigo, fecha_inicio: fecha, estado: 'activo',
        biomasa_estimada_kg: dec(0), especie: 'Litopenaeus vannamei'
      }], { session });
      return {
        status: 201,
        cuerpo: { id: String(cycle._id), codigo: cycle.codigo },
        auditoria: { accion: 'crear', recurso: 'ciclos_cultivo', recursoId: cycle._id }
      };
    }));
  } catch (e) {
    if (e?.code === 11000) return res.status(409).json({ error: 'Ciclo duplicado; vuelva a consultar' });
    next(e);
  }
}

module.exports = {
  crearMuestreo,
  crearParametrosAgua,
  crearAlimentacion,
  listarKardex,
  listarLotes,
  listarGranjas,
  obtenerSiguienteCiclo,
  crearCiclo
};
