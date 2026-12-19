'use strict';
const mongoose = require('mongoose');
const { id, oid, dec, safeText } = require('../config/helpers');
const { enTransaccion, responder } = require('../services/transaccion.service');
const { specs } = require('../modules/extended.specs');
const { collection, date, cents, asMoney, fail, validateReferences, documentFor } = require('../services/extended-registro.service');

// Separación de funciones: quien registra no aprueba lo suyo. Vale también para administradores.
const exigirOtraPersona = (autorId, req, message) => { if (autorId?.equals?.(req.auth.userId)) fail(message, 403); };

function scope(req, spec) {
  const filter = { tenant_id: req.auth.tenantId };
  if (spec.farm && !req.auth.isAdmin) filter.granja_id = { $in: req.auth.granjaIds };
  if (spec.pool && !req.auth.isAdmin) filter.piscina_id = { $in: req.auth.piscinaIds };
  return filter;
}

async function extendedScope(req, spec, key) {
  const filter = scope(req, spec);
  if (!req.auth.isAdmin && ['siembras', 'planes-alimentacion'].includes(key)) {
    const cycles = await collection('ciclos_cultivo').find({
      tenant_id: req.auth.tenantId, granja_id: { $in: req.auth.granjaIds },
      piscina_id: { $in: req.auth.piscinaIds }
    }, { projection: { _id: 1 } }).toArray();
    filter.ciclo_id = { $in: cycles.map(cycle => cycle._id) };
  }
  if (!req.auth.isAdmin && key === 'calidad-cosecha') {
    const harvests = await collection('cosechas_pesca').find({
      tenant_id: req.auth.tenantId, granja_id: { $in: req.auth.granjaIds },
      piscina_id: { $in: req.auth.piscinaIds }
    }, { projection: { _id: 1 } }).toArray();
    filter.cosecha_id = { $in: harvests.map(harvest => harvest._id) };
  }
  return filter;
}

// Importe que queda en la auditoría de los registros económicos.
function importeDe(key, document) {
  if (key === 'facturas') return `total ${document.total}${document.peso_kg ? `; ${document.peso_kg} kg` : ''}`;
  if (key === 'cuentas') return `${document.tipo} ${document.monto_original}`;
  if (key === 'nomina') return `neto ${document.sueldo_neto}`;
  return '';
}

/** Escribir en la cosecha dentro de la transacción serializa la venta y la decisión de calidad. */
function bloquearCosecha(tenantId, cosechaId, session) {
  return collection('cosechas_pesca').findOneAndUpdate(
    { _id: cosechaId, tenant_id: tenantId, estado: 'ejecutada' },
    { $set: { updated_at: new Date() } }, { session, returnDocument: 'after' }
  );
}

/** Reglas que dependen de lo ya registrado: se comprueban dentro de la transacción. */
async function reservar(key, req, d, document, session) {
  if (key === 'facturas') {
    const harvest = await bloquearCosecha(req.auth.tenantId, document.cosecha_id, session);
    if (!harvest) fail('Cosecha no ejecutada', 409);
    const ventas = await collection('facturas_venta').find(
      { tenant_id: req.auth.tenantId, cosecha_id: harvest._id, estado: { $ne: 'anulada' } },
      { session, projection: { peso_kg: 1 } }
    ).toArray();
    // Se puede vender una cosecha por partes indicando los kilos; sin kilos, la venta es la cosecha entera.
    const total = Number(harvest.peso_neto_kg);
    const vendido = ventas.reduce((suma, venta) => suma + (venta.peso_kg ? Number(venta.peso_kg) : total), 0);
    const solicitado = d.peso_kg ?? total;
    if (vendido + solicitado > total + 1e-6) {
      fail(vendido >= total - 1e-6 ? 'La cosecha ya está vendida por completo'
        : `A la cosecha le quedan ${(total - vendido).toFixed(2)} kg por vender`, 409);
    }
  }
  if (key === 'cuentas') {
    const origen = d.tipo === 'pagar'
      ? { name: 'ordenes_compra', field: 'orden_compra_id' } : { name: 'facturas_venta', field: 'factura_id' };
    // Escribir en el documento de origen serializa dos altas simultáneas.
    await collection(origen.name).updateOne(
      { _id: document[origen.field], tenant_id: req.auth.tenantId }, { $set: { updated_at: new Date() } }, { session }
    );
    const repetida = await collection('cuentas_por_pagar_cobrar').findOne(
      { tenant_id: req.auth.tenantId, [origen.field]: document[origen.field] }, { session, projection: { _id: 1 } }
    );
    if (repetida) fail(d.tipo === 'pagar' ? 'La orden ya tiene una cuenta por pagar' : 'La venta ya tiene una cuenta por cobrar', 409);
  }
  if (key === 'nomina') {
    const cruzada = await collection('nomina_empleados_campo').findOne({
      tenant_id: req.auth.tenantId, usuario_id: document.usuario_id,
      periodo_inicio: { $lt: document.periodo_fin }, periodo_fin: { $gt: document.periodo_inicio }
    }, { session, projection: { _id: 1 } });
    if (cruzada) fail('El empleado ya tiene una nómina que cubre ese período', 409);
  }
}

function serialize(value) {
  if (value instanceof mongoose.Types.ObjectId || value?._bsontype === 'Decimal128') return value.toString();
  if (Array.isArray(value)) return value.map(serialize);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, serialize(item)]));
  }
  return value;
}

function listModule(key) {
  return async (req, res, next) => {
    try {
      const spec = specs[key];
      const filter = await extendedScope(req, spec, key);
      const rows = await collection(spec.collection).find(filter, {
        projection: { ruc_cifrado: 0, ruc_iv: 0, ruc_tag: 0, cuenta_cifrada: 0, cuenta_iv: 0, cuenta_tag: 0 }
      }).sort({ fecha: -1, created_at: -1 }).limit(100).toArray();
      res.json(rows.map(row => serialize({ ...row, id: row._id })));
    } catch (error) { next(error); }
  };
}

function createModule(key) {
  return async (req, res, next) => {
    try {
      const spec = specs[key];
      const d = req.data;
      if (d.fecha_fin && date(d.fecha_fin) <= date(d.fecha_inicio)) fail('Fecha final debe ser posterior al inicio');
      if (d.periodo_fin && date(d.periodo_fin) <= date(d.periodo_inicio)) fail('Período final inválido');
      if (d.vence_at && date(d.vence_at) < date(d.fecha || d.fecha_emision)) fail('Vencimiento anterior a emisión');
      const document = documentFor(key, req, d);
      responder(res, await enTransaccion(req, async session => {
        await validateReferences(key, req, d);
        await reservar(key, req, d, document, session);
        const { insertedId } = await collection(spec.collection).insertOne(document, { session });
        return {
          status: 201,
          cuerpo: { id: String(insertedId) },
          auditoria: { accion: 'crear', recurso: spec.collection, recursoId: insertedId, detalle: importeDe(key, document) }
        };
      }));
    } catch (error) {
      if (error?.code === 11000) return res.status(409).json({ error: 'Registro duplicado' });
      next(error);
    }
  };
}

// Listas que ofrece el formulario de cada módulo. «filtro» recibe el alcance de quien pregunta.
const OPCIONES = [
  { lista: 'granjas', coleccion: 'granjas_camaroneras', etiqueta: 'nombre', para: key => !!specs[key].farm,
    filtro: a => (a.admin ? {} : { _id: { $in: a.granjaIds } }) },
  { lista: 'piscinas', coleccion: 'piscinas_estanques', etiqueta: 'codigo', para: ['mortalidad', 'cosechas'],
    filtro: a => ({ ...a.enGranjas, ...(a.admin ? {} : { _id: { $in: a.piscinaIds } }) }) },
  { lista: 'ciclos', coleccion: 'ciclos_cultivo', etiqueta: 'codigo', para: ['siembras', 'planes-alimentacion', 'mortalidad', 'cosechas'],
    filtro: a => ({ ...a.enGranjas, estado: 'activo', ...a.enPiscinas }) },
  { lista: 'proveedores', coleccion: 'proveedores', etiqueta: 'nombre', para: ['siembras', 'cuentas'], filtro: () => ({ activo: true }) },
  { lista: 'productos', coleccion: 'insumos_productos', etiqueta: 'nombre', para: ['planes-alimentacion'], filtro: () => ({ activo: true }) },
  { lista: 'cosechas', coleccion: 'cosechas_pesca', etiqueta: 'fecha', para: ['calidad-cosecha', 'facturas'],
    filtro: (a, key) => ({ ...a.enGranjas, estado: 'ejecutada', ...(key === 'calidad-cosecha' ? a.enPiscinas : {}) }) },
  { lista: 'clientes', coleccion: 'clientes_empacadoras', etiqueta: 'nombre', para: ['facturas', 'cuentas'], filtro: () => ({ activo: true }) },
  { lista: 'ordenes', coleccion: 'ordenes_compra', etiqueta: 'numero', para: ['cuentas'],
    filtro: a => ({ ...a.enGranjas, estado: { $in: ['aprobada', 'recibida'] } }) },
  { lista: 'facturas', coleccion: 'facturas_venta', etiqueta: 'numero', para: ['cuentas'],
    filtro: a => ({ ...a.enGranjas, estado: { $ne: 'anulada' } }) },
  { lista: 'usuarios', coleccion: 'usuarios', etiqueta: 'nombre', para: ['nomina'],
    filtro: a => (a.admin ? { activo: true } : { activo: true, granja_ids: { $in: a.granjaIds } }) }
];
const REFERENCIAS = ['granja_id', 'piscina_id', 'proveedor_id', 'cliente_id'];

async function leerOpciones(coleccion, filtro, etiqueta) {
  const rows = await collection(coleccion).find(filtro, {
    projection: { _id: 1, ...Object.fromEntries(REFERENCIAS.map(c => [c, 1])), [etiqueta]: 1 }
  }).limit(200).toArray();
  return rows.map(row => ({
    id: String(row._id), label: String(row[etiqueta] || row._id),
    ...Object.fromEntries(REFERENCIAS.filter(c => row[c]).map(c => [c, String(row[c])]))
  }));
}

function optionsModule(key) {
  const listas = OPCIONES.filter(o => (typeof o.para === 'function' ? o.para(key) : o.para.includes(key)));
  return async (req, res, next) => {
    try {
      const admin = req.auth.isAdmin;
      const alcance = {
        admin, granjaIds: req.auth.granjaIds, piscinaIds: req.auth.piscinaIds,
        enGranjas: admin ? {} : { granja_id: { $in: req.auth.granjaIds } },
        enPiscinas: admin ? {} : { piscina_id: { $in: req.auth.piscinaIds } }
      };
      // Las listas son independientes: se piden a la vez.
      const filas = await Promise.all(listas.map(o =>
        leerOpciones(o.coleccion, { tenant_id: req.auth.tenantId, ...o.filtro(alcance, key) }, o.etiqueta)));
      res.json(Object.fromEntries(listas.map((o, i) => [o.lista, filas[i]])));
    } catch (error) { next(error); }
  };
}

function target(req, spec) {
  if (!oid().safeParse(req.params.id).success) fail('Identificador inválido');
  return { ...scope(req, spec), _id: id(req.params.id) };
}

async function setPlanState(req, res, next) {
  try {
    const spec = specs['planes-alimentacion'];
    const desired = req.data.estado;
    const previous = desired === 'aprobado' ? 'borrador' : 'aprobado';
    responder(res, await enTransaccion(req, async session => {
      const filtro = { ...target(req, spec), ...await extendedScope(req, spec, 'planes-alimentacion'), estado: previous };
      if (desired === 'aprobado') {
        const plan = await collection(spec.collection).findOne(filtro, { session, projection: { creado_por: 1 } });
        exigirOtraPersona(plan?.creado_por, req, 'Quien registra el plan no puede aprobarlo');
      }
      const row = await collection(spec.collection).findOneAndUpdate(
        filtro,
        { $set: { estado: desired, updated_at: new Date(), ...(desired === 'aprobado' ? { aprobado_por: req.auth.userId } : {}) } },
        { returnDocument: 'after', session }
      );
      if (!row) fail('Plan inexistente o transición no permitida', 409);
      return {
        cuerpo: { id: String(row._id), estado: row.estado },
        auditoria: { accion: desired, recurso: spec.collection, recursoId: row._id }
      };
    }));
  } catch (error) { next(error); }
}

async function executeHarvest(req, res, next) {
  try {
    const spec = specs.cosechas;
    const d = req.data;
    if (d.peso_neto_kg > d.peso_bruto_kg) fail('Peso neto supera el bruto');
    responder(res, await enTransaccion(req, async session => {
      const harvest = await collection(spec.collection).findOne(
        { ...target(req, spec), estado: 'programada' }, { session }
      );
      if (!harvest) fail('Cosecha inexistente o ya ejecutada', 409);
      const cycle = await collection('ciclos_cultivo').findOneAndUpdate(
        { _id: harvest.ciclo_id, tenant_id: req.auth.tenantId, granja_id: harvest.granja_id,
          piscina_id: harvest.piscina_id, estado: 'activo' },
        { $set: { estado: 'cerrado', fecha_fin: new Date(), updated_at: new Date() } },
        { session, returnDocument: 'after' }
      );
      if (!cycle) fail('Ciclo no activo o incoherente', 409);
      const updated = await collection(spec.collection).findOneAndUpdate(
        { _id: harvest._id, tenant_id: req.auth.tenantId, estado: 'programada' },
        { $set: { estado: 'ejecutada', peso_bruto_kg: dec(d.peso_bruto_kg),
          peso_neto_kg: dec(d.peso_neto_kg), cantidad_estimada: d.cantidad_estimada,
          responsable_id: req.auth.userId, updated_at: new Date() } },
        { session, returnDocument: 'after' }
      );
      if (!updated) fail('Cosecha ya ejecutada', 409);
      return {
        cuerpo: { id: String(updated._id), estado: updated.estado },
        auditoria: { accion: 'ejecutar', recurso: spec.collection, recursoId: updated._id }
      };
    }));
  } catch (error) { next(error); }
}

async function decideQuality(req, res, next) {
  try {
    const spec = specs['calidad-cosecha'];
    responder(res, await enTransaccion(req, async session => {
      const filtro = { ...target(req, spec), ...await extendedScope(req, spec, 'calidad-cosecha') };
      const control = await collection(spec.collection).findOne(filtro, { session, projection: { analista_id: 1, cosecha_id: 1 } });
      if (!control) fail('Control de calidad inexistente', 404);
      exigirOtraPersona(control.analista_id, req, 'Quien registra el análisis no puede decidir la calidad');
      if (!req.data.aprobado) {
        await bloquearCosecha(req.auth.tenantId, control.cosecha_id, session);
        const venta = await collection('facturas_venta').findOne(
          { tenant_id: req.auth.tenantId, cosecha_id: control.cosecha_id, estado: { $ne: 'anulada' } },
          { session, projection: { _id: 1 } }
        );
        if (venta) fail('La cosecha ya tiene una venta registrada; no se puede rechazar su calidad', 409);
      }
      const row = await collection(spec.collection).findOneAndUpdate(
        { _id: control._id, tenant_id: req.auth.tenantId },
        { $set: { aprobado: req.data.aprobado, decidido_por: req.auth.userId, decidido_at: new Date(), updated_at: new Date() } },
        { returnDocument: 'after', session }
      );
      return {
        cuerpo: { id: String(row._id), aprobado: row.aprobado },
        auditoria: { accion: 'decidir', recurso: spec.collection, recursoId: row._id,
          detalle: req.data.aprobado ? 'aprobada' : 'rechazada' }
      };
    }));
  } catch (error) { next(error); }
}

async function payAccount(req, res, next) {
  try {
    const spec = specs.cuentas;
    const amount = asMoney(cents(req.data.monto));
    responder(res, await enTransaccion(req, async session => {
      const updated = await collection(spec.collection).findOneAndUpdate(
        { ...target(req, spec), saldo_pendiente: { $gte: dec(amount) }, estado: { $in: ['pendiente', 'parcial', 'vencida'] } },
        { $inc: { saldo_pendiente: dec(`-${amount}`) }, $set: { updated_at: new Date() } },
        { session, returnDocument: 'after' }
      );
      if (!updated) fail('Cuenta inexistente o saldo insuficiente', 409);
      const remaining = cents(Number(updated.saldo_pendiente.toString()));
      const state = remaining === 0n ? 'pagada' : 'parcial';
      await collection(spec.collection).updateOne(
        { _id: updated._id, tenant_id: req.auth.tenantId },
        { $set: { estado: state } }, { session }
      );
      updated.estado = state;
      // Libro de pagos: solo se inserta. Cada abono deja importe, fecha, saldo y responsable.
      const now = new Date();
      await collection('pagos_cuentas').insertOne({
        tenant_id: req.auth.tenantId, granja_id: updated.granja_id, cuenta_id: updated._id, tipo: updated.tipo,
        usuario_id: req.auth.userId, fecha: now, monto: dec(amount),
        saldo_anterior: dec(asMoney(remaining + cents(req.data.monto))), saldo_posterior: dec(asMoney(remaining)),
        ...(req.data.medio ? { medio: req.data.medio } : {}),
        ...(req.data.referencia ? { referencia: safeText(req.data.referencia) } : {}),
        created_at: now, updated_at: now
      }, { session });
      if (state === 'pagada' && updated.tipo === 'cobrar' && updated.factura_id) {
        await collection('facturas_venta').updateOne(
          { _id: updated.factura_id, tenant_id: req.auth.tenantId, granja_id: updated.granja_id, estado: 'emitida' },
          { $set: { estado: 'pagada', updated_at: new Date() } }, { session }
        );
      }
      return {
        cuerpo: { id: String(updated._id), estado: updated.estado, saldo_pendiente: updated.saldo_pendiente.toString() },
        auditoria: { accion: 'abonar', recurso: spec.collection, recursoId: updated._id,
          detalle: `abono ${amount}; saldo ${updated.saldo_pendiente}` }
      };
    }));
  } catch (error) { next(error); }
}

async function setPayrollState(req, res, next) {
  try {
    const spec = specs.nomina;
    const desired = req.data.estado;
    const previous = desired === 'aprobada' ? 'borrador' : 'aprobada';
    responder(res, await enTransaccion(req, async session => {
      const actual = await collection(spec.collection).findOne({ ...target(req, spec), estado: previous }, { session });
      if (!actual) fail('Nómina inexistente o transición no permitida', 409);
      if (actual.usuario_id?.equals(req.auth.userId)) fail('No puede aprobar ni pagar su propia nómina', 403);
      if (desired === 'aprobada') exigirOtraPersona(actual.creado_por, req, 'Quien registra la nómina no puede aprobarla');
      const row = await collection(spec.collection).findOneAndUpdate(
        { _id: actual._id, tenant_id: req.auth.tenantId, estado: previous },
        { $set: { estado: desired, updated_at: new Date(), ...(desired === 'aprobada' ? { aprobado_por: req.auth.userId } : { pagado_por: req.auth.userId }) } },
        { returnDocument: 'after', session }
      );
      if (!row) fail('La nómina cambió de estado; vuelva a consultarla', 409);
      return {
        cuerpo: { id: String(row._id), estado: row.estado },
        auditoria: { accion: desired, recurso: spec.collection, recursoId: row._id, detalle: `neto ${row.sueldo_neto}` }
      };
    }));
  } catch (error) { next(error); }
}

async function listPayments(req, res, next) {
  try {
    const account = await collection(specs.cuentas.collection).findOne(target(req, specs.cuentas), { projection: { _id: 1 } });
    if (!account) fail('Cuenta inexistente', 404);
    const rows = await collection('pagos_cuentas').find({ tenant_id: req.auth.tenantId, cuenta_id: account._id })
      .sort({ fecha: -1, _id: -1 }).limit(200).toArray();
    const names = new Map((await collection('usuarios').find(
      { tenant_id: req.auth.tenantId, _id: { $in: [...new Set(rows.map(row => String(row.usuario_id)))].map(x => id(x)) } },
      { projection: { nombre: 1 } }
    ).toArray()).map(user => [String(user._id), user.nombre]));
    res.json(rows.map(row => ({
      id: String(row._id), fecha: row.fecha, monto: row.monto.toString(),
      saldo_anterior: row.saldo_anterior.toString(), saldo_posterior: row.saldo_posterior.toString(),
      medio: row.medio || null, referencia: row.referencia || null,
      responsable: names.get(String(row.usuario_id)) || null
    })));
  } catch (error) { next(error); }
}

module.exports = {
  listModule, createModule, optionsModule, setPlanState, executeHarvest, decideQuality, payAccount, listPayments, setPayrollState
};
