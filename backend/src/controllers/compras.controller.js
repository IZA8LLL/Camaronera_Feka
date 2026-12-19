'use strict';
/* Controlador de Compras: Proveedores y Órdenes de compra.
   Cifra RUC y cuenta bancaria con AES-256-GCM. */
const mongoose = require('mongoose');
const { id, oid, dec, safeText } = require('../config/helpers');
const { cifrarCampo } = require('../services/crypto.service');
const { Proveedor } = require('../models/proveedor.model');
const { Orden } = require('../models/orden.model');
const { Lote, Kardex } = require('../models/inventario.model');
const { enTransaccion, responder, fallo } = require('../services/transaccion.service');

const coleccion = nombre => mongoose.connection.db.collection(nombre);
const granjaPermitida = (auth, granjaId) => auth.isAdmin || auth.granjaIds.some(x => x.equals(granjaId));

// GET /api/ordenes (o /api/ordenes-compra)
async function listarOrdenes(req, res, next) {
  try {
    const rows = await Orden.find({})
      .sort({ fecha: -1 })
      .limit(100)
      .select('numero fecha estado total proveedor_id granja_id bodega_id creado_por lineas')
      .lean();
    const nombres = async (col, ids, campo) => new Map((await coleccion(col).find(
      { tenant_id: req.auth.tenantId, _id: { $in: [...new Set(ids.filter(Boolean).map(String))].map(x => id(x)) } },
      { projection: { [campo]: 1 } }
    ).toArray()).map(x => [String(x._id), x[campo]]));
    const [proveedores, productos] = await Promise.all([
      nombres('proveedores', rows.map(x => x.proveedor_id), 'nombre'),
      nombres('insumos_productos', rows.flatMap(x => (x.lineas || []).map(l => l.producto_id)), 'nombre')
    ]);

    res.json(rows.map(x => ({
      id: String(x._id),
      _id: String(x._id),
      numero: x.numero,
      numero_orden: x.numero,
      fecha: x.fecha,
      estado: x.estado,
      total: Number(x.total?.toString() || 0),
      proveedor_id: String(x.proveedor_id),
      proveedor: proveedores.get(String(x.proveedor_id)) || null,
      granja_id: String(x.granja_id),
      // Quien creó la orden no puede aprobarla: la interfaz oculta el botón.
      propia: !!x.creado_por?.equals(req.auth.userId),
      lineas: (x.lineas || []).map(l => ({
        producto_id: String(l.producto_id), producto: productos.get(String(l.producto_id)) || null,
        cantidad: Number(l.cantidad?.toString() || 0), precio_unitario: Number(l.precio_unitario?.toString() || 0)
      }))
    })));
  } catch (e) { next(e); }
}

// GET /api/proveedores
async function listarProveedores(req, res, next) {
  try {
    const rows = await Proveedor.find({ tenant_id: req.auth.tenantId, activo: true })
      .sort({ nombre: 1 })
      .select('codigo nombre contacto activo')
      .lean();

    res.json(rows.map(x => ({
      id: String(x._id),
      _id: String(x._id),
      codigo: x.codigo,
      nombre: x.nombre,
      email_contacto: x.contacto || 'Sin contacto',
      activo: x.activo
    })));
  } catch (e) { next(e); }
}

// POST /api/proveedores
async function crearProveedor(req, res, next) {
  try {
    const d = req.data;
    const destino = { tenantId: req.auth.tenantId, coleccion: 'proveedores' };
    const contact = safeText(d.contacto || '');

    responder(res, await enTransaccion(req, async session => {
      const [doc] = await Proveedor.create([{
        tenant_id: req.auth.tenantId,
        codigo: d.codigo,
        nombre: safeText(d.nombre),
        ...cifrarCampo('ruc', d.ruc, destino),
        ...cifrarCampo('cuenta', d.cuenta_bancaria, destino),
        ...(contact ? { contacto: contact } : {}),
        activo: true
      }], { session });
      return {
        status: 201,
        cuerpo: { id: String(doc._id), codigo: doc.codigo, nombre: doc.nombre },
        auditoria: { accion: 'crear', recurso: 'proveedores', recursoId: doc._id }
      };
    }));
  } catch (e) { next(e); }
}

// POST /api/ordenes-compra
async function crearOrden(req, res, next) {
  try {
    const d = req.data;
    const granja = id(d.granja_id);

    if (!granjaPermitida(req.auth, granja)) {
      return res.status(403).json({ error: 'Granja fuera de alcance' });
    }

    const [provider, warehouse, products] = await Promise.all([
      Proveedor.exists({ _id: id(d.proveedor_id), tenant_id: req.auth.tenantId, activo: true }),
      mongoose.connection.db.collection('bodegas').findOne(
        { _id: id(d.bodega_id), tenant_id: req.auth.tenantId, granja_id: granja },
        { projection: { _id: 1 } }
      ),
      mongoose.connection.db.collection('insumos_productos').countDocuments({
        _id: { $in: d.lineas.map(x => id(x.producto_id)) },
        tenant_id: req.auth.tenantId,
        activo: true
      })
    ]);

    if (!provider || !warehouse || products !== new Set(d.lineas.map(x => x.producto_id)).size) {
      return res.status(400).json({ error: 'Referencias de compra inválidas' });
    }

    // Cálculo preciso del total con BigInt
    const milliCents = d.lineas.reduce(
      (sum, x) => sum + BigInt(Math.round(x.cantidad * 1000)) * BigInt(Math.round(x.precio_unitario * 100)),
      0n
    );
    const totalCents = (milliCents + 500n) / 1000n;
    const total = `${totalCents / 100n}.${String(totalCents % 100n).padStart(2, '0')}`;

    responder(res, await enTransaccion(req, async session => {
      const [doc] = await Orden.create([{
        tenant_id: req.auth.tenantId,
        granja_id: granja,
        proveedor_id: id(d.proveedor_id),
        bodega_id: id(d.bodega_id),
        numero: d.numero,
        fecha: new Date(),
        estado: 'borrador',
        total: dec(total),
        creado_por: req.auth.userId,
        lineas: d.lineas.map(x => ({
          producto_id: id(x.producto_id),
          cantidad: dec(x.cantidad),
          precio_unitario: dec(x.precio_unitario)
        }))
      }], { session });
      return {
        status: 201,
        cuerpo: { id: String(doc._id), numero: doc.numero, total },
        auditoria: { accion: 'crear', recurso: 'ordenes_compra', recursoId: doc._id, detalle: `total ${total}` }
      };
    }));
  } catch (e) {
    if (e?.code === 11000) return res.status(409).json({ error: 'Ya existe una orden con ese número' });
    next(e);
  }
}

// GET /api/ordenes/opciones: lo necesario para armar una orden.
async function opcionesOrden(req, res, next) {
  try {
    const t = { tenant_id: req.auth.tenantId };
    const granjas = req.auth.isAdmin ? {} : { _id: { $in: req.auth.granjaIds } };
    const enGranjas = req.auth.isAdmin ? {} : { granja_id: { $in: req.auth.granjaIds } };
    const leer = (col, filtro, campos) => coleccion(col).find({ ...t, ...filtro }, { projection: campos })
      .sort({ nombre: 1 }).limit(300).toArray();
    const [g, b, p, pr] = await Promise.all([
      leer('granjas_camaroneras', granjas, { nombre: 1 }),
      leer('bodegas', enGranjas, { nombre: 1, codigo: 1, granja_id: 1 }),
      leer('insumos_productos', { activo: true }, { nombre: 1, sku: 1, categoria: 1, unidad: 1 }),
      leer('proveedores', { activo: true }, { nombre: 1 })
    ]);
    res.json({
      granjas: g.map(x => ({ id: String(x._id), nombre: x.nombre })),
      bodegas: b.map(x => ({ id: String(x._id), nombre: x.nombre || x.codigo, granja_id: String(x.granja_id) })),
      productos: p.map(x => ({ id: String(x._id), nombre: x.nombre, sku: x.sku || null, categoria: x.categoria || null, unidad: x.unidad || null })),
      proveedores: pr.map(x => ({ id: String(x._id), nombre: x.nombre }))
    });
  } catch (e) { next(e); }
}

function ordenObjetivo(req) {
  if (!oid().safeParse(req.params.id).success) throw fallo(400, 'Identificador inválido');
  return { _id: id(req.params.id), tenant_id: req.auth.tenantId,
    ...(req.auth.isAdmin ? {} : { granja_id: { $in: req.auth.granjaIds } }) };
}

// PATCH /api/ordenes/:id/estado  { estado: 'aprobada' | 'cancelada' }
async function cambiarEstadoOrden(req, res, next) {
  try {
    const { estado } = req.data;
    const filtro = { ...ordenObjetivo(req), estado: estado === 'aprobada' ? 'borrador' : { $in: ['borrador', 'aprobada'] } };
    responder(res, await enTransaccion(req, async session => {
      const orden = await coleccion('ordenes_compra').findOne(filtro, { session });
      if (!orden) throw fallo(409, estado === 'aprobada' ? 'Solo se aprueba una orden en borrador' : 'Una orden recibida o cancelada no se puede cancelar');
      // Separación de funciones: vale también para administradores.
      if (estado === 'aprobada' && orden.creado_por?.equals(req.auth.userId)) {
        throw fallo(403, 'Quien crea la orden no puede aprobarla');
      }
      if (estado === 'cancelada' && await coleccion('cuentas_por_pagar_cobrar').findOne(
        { tenant_id: req.auth.tenantId, orden_compra_id: orden._id }, { session, projection: { _id: 1 } }
      )) throw fallo(409, 'La orden ya tiene una cuenta por pagar');
      const ahora = new Date();
      const cambio = await coleccion('ordenes_compra').updateOne({ _id: orden._id, estado: orden.estado }, {
        $set: { estado, updated_at: ahora, ...(estado === 'aprobada' ? { aprobado_por: req.auth.userId, aprobado_at: ahora } : { cancelado_por: req.auth.userId }) }
      }, { session });
      if (!cambio.modifiedCount) throw fallo(409, 'La orden cambió de estado; vuelva a consultarla');
      return {
        cuerpo: { id: String(orden._id), estado },
        auditoria: { accion: estado === 'aprobada' ? 'aprobar' : 'cancelar', recurso: 'ordenes_compra', recursoId: orden._id, detalle: `total ${orden.total}` }
      };
    }));
  } catch (e) { next(e); }
}

// POST /api/ordenes/:id/recepcion  { lotes: [{ codigo_lote, vence_at? }] } en el orden de las líneas.
// Crea un lote por línea y su entrada de Kardex: es lo que abastece el inventario.
async function recibirOrden(req, res, next) {
  try {
    const { lotes } = req.data;
    const codigos = lotes.map(x => safeText(x.codigo_lote));
    if (new Set(codigos).size !== codigos.length) throw fallo(400, 'Hay códigos de lote repetidos');
    const ahora = new Date();
    if (lotes.some(x => x.vence_at && new Date(x.vence_at) <= ahora)) throw fallo(400, 'No se recibe un lote ya vencido');
    responder(res, await enTransaccion(req, async session => {
      const orden = await coleccion('ordenes_compra').findOneAndUpdate(
        { ...ordenObjetivo(req), estado: 'aprobada' },
        { $set: { estado: 'recibida', recibido_por: req.auth.userId, recibido_at: ahora, updated_at: ahora } },
        { session, returnDocument: 'after' }
      );
      if (!orden) throw fallo(409, 'Solo se recibe una orden aprobada');
      if (orden.lineas.length !== lotes.length) throw fallo(400, `La orden tiene ${orden.lineas.length} líneas y se recibieron ${lotes.length} lotes`);
      const repetido = await coleccion('lotes_inventario').findOne(
        { tenant_id: req.auth.tenantId, codigo_lote: { $in: codigos } }, { session, projection: { codigo_lote: 1 } }
      );
      if (repetido) throw fallo(409, `El lote ${repetido.codigo_lote} ya existe`);
      const creados = await Lote.create(orden.lineas.map((linea, i) => ({
        tenant_id: req.auth.tenantId, granja_id: orden.granja_id, bodega_id: orden.bodega_id,
        producto_id: linea.producto_id, proveedor_id: orden.proveedor_id, codigo_lote: codigos[i],
        fecha_ingreso: ahora, ...(lotes[i].vence_at ? { vence_at: new Date(lotes[i].vence_at) } : {}),
        cantidad_inicial: linea.cantidad, cantidad_actual: linea.cantidad, costo_unitario: linea.precio_unitario
      })), { session, ordered: true });
      await Kardex.create(creados.map((lote, i) => ({
        tenant_id: req.auth.tenantId, granja_id: orden.granja_id, bodega_id: orden.bodega_id, lote_id: lote._id,
        usuario_id: req.auth.userId, fecha: ahora, tipo: 'entrada', cantidad: lote.cantidad_inicial,
        saldo_posterior: lote.cantidad_inicial, referencia: `recepcion:${orden._id}:${i + 1}`,
        motivo: `Recepción de la orden ${orden.numero}`
      })), { session, ordered: true });
      return {
        status: 201,
        cuerpo: { id: String(orden._id), estado: 'recibida', lotes: creados.map(x => ({ id: String(x._id), codigo_lote: x.codigo_lote })) },
        auditoria: { accion: 'recibir', recurso: 'ordenes_compra', recursoId: orden._id, detalle: `${creados.length} lotes: ${codigos.join(', ')}` }
      };
    }));
  } catch (e) {
    if (e?.code === 11000) return res.status(409).json({ error: 'Lote o movimiento duplicado' });
    next(e);
  }
}

module.exports = { listarOrdenes, listarProveedores, crearProveedor, crearOrden, opcionesOrden, cambiarEstadoOrden, recibirOrden };
