'use strict';
/* Alta de registros de los módulos ampliados: comprobación de referencias y documento a guardar. */
const mongoose = require('mongoose');
const { id, dec, safeText } = require('../config/helpers');
const { cifrarCampo } = require('./crypto.service');

const collection = name => mongoose.connection.db.collection(name);
const date = value => new Date(value);
const cents = value => BigInt(Math.round(value * 100));
const asMoney = value => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

async function exists(name, req, objectId, farmId, more = {}) {
  return !!await collection(name).findOne({
    _id: id(objectId), tenant_id: req.auth.tenantId,
    ...(farmId ? { granja_id: id(farmId) } : {}), ...more
  }, { projection: { _id: 1 } });
}

const enAlcance = (req, lista, valor) => req.auth.isAdmin || lista.some(x => String(x) === String(valor));

// Granja, piscina y ciclo: existen, son de la empresa y están dentro del alcance de quien registra.
async function validarUbicacion(req, d) {
  if (d.granja_id) {
    if (!enAlcance(req, req.auth.granjaIds, d.granja_id)) fail('Granja fuera de alcance', 403);
    if (!await exists('granjas_camaroneras', req, d.granja_id)) fail('Granja inexistente');
  }
  if (d.piscina_id) {
    if (!enAlcance(req, req.auth.piscinaIds, d.piscina_id)) fail('Piscina fuera de alcance', 403);
    if (!await exists('piscinas_estanques', req, d.piscina_id, d.granja_id)) fail('Piscina no pertenece a la granja');
  }
  if (d.ciclo_id) {
    const cycle = await collection('ciclos_cultivo').findOne({
      _id: id(d.ciclo_id), tenant_id: req.auth.tenantId, granja_id: id(d.granja_id),
      estado: 'activo', ...(d.piscina_id ? { piscina_id: id(d.piscina_id) } : {})
    }, { projection: { piscina_id: 1 } });
    if (!cycle || !enAlcance(req, req.auth.piscinaIds, cycle.piscina_id)) fail('Ciclo activo fuera de alcance', 403);
  }
}

// Catálogos activos de la empresa, en el orden en que se informan los errores.
const CATALOGOS = [
  ['proveedor_id', 'proveedores', 'Proveedor inexistente'],
  ['producto_id', 'insumos_productos', 'Producto inexistente']
];
async function validarCatalogos(req, d, catalogos) {
  // secuencial: se informa el primer catálogo que falta, en orden; son dos consultas como mucho.
  for (const [campo, coleccion, mensaje] of catalogos) {
    if (d[campo] && !await exists(coleccion, req, d[campo], null, { activo: true })) fail(mensaje);
  }
}

async function validarCosecha(key, req, d) {
  const harvest = await collection('cosechas_pesca').findOne({
    _id: id(d.cosecha_id), tenant_id: req.auth.tenantId, granja_id: id(d.granja_id)
  });
  if (!harvest || harvest.estado !== 'ejecutada') fail('Cosecha no ejecutada');
  if (key === 'calidad-cosecha' && !enAlcance(req, req.auth.piscinaIds, harvest.piscina_id)) fail('Cosecha fuera de alcance', 403);
  if (key !== 'facturas') return;
  const quality = await collection('control_calidad_cosecha').findOne({
    tenant_id: req.auth.tenantId, granja_id: id(d.granja_id), cosecha_id: id(d.cosecha_id), aprobado: true
  }, { projection: { _id: 1 } });
  if (!quality) fail('Cosecha sin control de calidad aprobado');
}

// Una cuenta por pagar nace de una orden aprobada; una por cobrar, de una venta. El monto debe coincidir.
const CUENTAS = {
  pagar: {
    completa: d => d.proveedor_id && d.orden_compra_id && !d.cliente_id && !d.factura_id,
    incompleta: 'Cuenta por pagar requiere orden y proveedor',
    origen: (req, d) => collection('ordenes_compra').findOne({ _id: id(d.orden_compra_id), tenant_id: req.auth.tenantId,
      granja_id: id(d.granja_id), proveedor_id: id(d.proveedor_id), estado: { $in: ['aprobada', 'recibida'] } }, { projection: { total: 1 } }),
    sinOrigen: ['La orden no está aprobada o no corresponde al proveedor', 409],
    otroMonto: 'El monto debe coincidir con la orden'
  },
  cobrar: {
    completa: d => d.cliente_id && d.factura_id && !d.proveedor_id && !d.orden_compra_id,
    incompleta: 'Cuenta por cobrar requiere factura y cliente',
    origen: (req, d) => collection('facturas_venta').findOne({ _id: id(d.factura_id), tenant_id: req.auth.tenantId,
      granja_id: id(d.granja_id), cliente_id: id(d.cliente_id), estado: { $ne: 'anulada' } }, { projection: { total: 1 } }),
    sinOrigen: ['Factura y cliente incoherentes', 400],
    otroMonto: 'El monto debe coincidir con la venta'
  }
};
async function validarCuenta(req, d) {
  const regla = d.tipo === 'pagar' ? CUENTAS.pagar : CUENTAS.cobrar;
  if (!regla.completa(d)) fail(regla.incompleta);
  const origen = await regla.origen(req, d);
  if (!origen) fail(...regla.sinOrigen);
  if (cents(d.monto_original) !== cents(Number(origen.total?.toString()))) fail(regla.otroMonto);
}

async function validarNomina(req, d) {
  if (d.usuario_id === String(req.auth.userId)) fail('No puede registrar su propia nómina', 403);
  const user = await collection('usuarios').findOne({
    _id: id(d.usuario_id), tenant_id: req.auth.tenantId, activo: true, granja_ids: id(d.granja_id)
  }, { projection: { _id: 1 } });
  if (!user) fail('Empleado no asignado a la granja');
}

const VALIDACION_DEL_MODULO = { cuentas: validarCuenta, nomina: validarNomina };

async function validateReferences(key, req, d) {
  await validarUbicacion(req, d);
  await validarCatalogos(req, d, CATALOGOS);
  if (d.cosecha_id) await validarCosecha(key, req, d);
  await validarCatalogos(req, d, [['cliente_id', 'clientes_empacadoras', 'Cliente inexistente']]);
  await VALIDACION_DEL_MODULO[key]?.(req, d);
}

const object = value => id(value);
const opcional = (valor, crear) => (valor ? crear() : {});
const conObservacion = d => opcional(d.observacion, () => ({ observacion: safeText(d.observacion) }));
const dinero = value => dec(asMoney(cents(value)));

// Documento que se guarda para cada módulo, a partir de los datos ya validados (d).
const DOCUMENTOS = {
  siembras: (d) => ({ ciclo_id: object(d.ciclo_id), proveedor_id: object(d.proveedor_id), fecha: date(d.fecha), cantidad: d.cantidad,
    densidad_m2: dec(d.densidad_m2), lote_larvas: safeText(d.lote_larvas), supervivencia_estimada_pct: dec(d.supervivencia_estimada_pct) }),
  'planes-alimentacion': (d, req) => ({ ciclo_id: object(d.ciclo_id), producto_id: object(d.producto_id), fecha_inicio: date(d.fecha_inicio),
    fecha_fin: date(d.fecha_fin), racion_diaria_kg: dec(d.racion_diaria_kg), frecuencia_diaria: d.frecuencia_diaria, estado: 'borrador', creado_por: req.auth.userId }),
  mortalidad: (d, req) => ({ piscina_id: object(d.piscina_id), ciclo_id: object(d.ciclo_id), usuario_id: req.auth.userId, fecha: date(d.fecha),
    cantidad: d.cantidad, causa: safeText(d.causa), ...conObservacion(d) }),
  cosechas: (d, req) => ({ piscina_id: object(d.piscina_id), ciclo_id: object(d.ciclo_id), fecha: date(d.fecha), peso_bruto_kg: dec(0),
    peso_neto_kg: dec(0), cantidad_estimada: 0, responsable_id: req.auth.userId, estado: 'programada' }),
  'calidad-cosecha': (d, req) => ({ cosecha_id: object(d.cosecha_id), analista_id: req.auth.userId, fecha: date(d.fecha), gramaje_g: dec(d.gramaje_g),
    metabisulfito_ppm: dec(d.metabisulfito_ppm), textura: d.textura, aprobado: false, ...conObservacion(d) }),
  clientes: (d, req) => ({ codigo: safeText(d.codigo), nombre: safeText(d.nombre),
    ...cifrarCampo('ruc', d.ruc, { tenantId: req.auth.tenantId, coleccion: 'clientes_empacadoras' }), contacto: safeText(d.contacto || ''), activo: true }),
  facturas: (d, req) => ({ cliente_id: object(d.cliente_id), cosecha_id: object(d.cosecha_id), numero: safeText(d.numero), fecha: date(d.fecha),
    vence_at: date(d.vence_at), subtotal: dinero(d.subtotal), impuestos: dinero(d.impuestos), total: dec(asMoney(cents(d.subtotal) + cents(d.impuestos))),
    estado: 'emitida', creado_por: req.auth.userId, ...opcional(d.peso_kg !== undefined, () => ({ peso_kg: dec(d.peso_kg) })) }),
  cuentas: (d) => ({ tipo: d.tipo,
    ...opcional(d.proveedor_id, () => ({ proveedor_id: object(d.proveedor_id) })), ...opcional(d.cliente_id, () => ({ cliente_id: object(d.cliente_id) })),
    ...opcional(d.orden_compra_id, () => ({ orden_compra_id: object(d.orden_compra_id) })), ...opcional(d.factura_id, () => ({ factura_id: object(d.factura_id) })),
    fecha_emision: date(d.fecha_emision), vence_at: date(d.vence_at), monto_original: dinero(d.monto_original), saldo_pendiente: dinero(d.monto_original), estado: 'pendiente' }),
  nomina: (d, req) => {
    const net = cents(d.sueldo_bruto) - cents(d.deducciones);
    if (net < 0n) fail('Deducciones mayores que sueldo bruto');
    return { usuario_id: object(d.usuario_id), periodo_inicio: date(d.periodo_inicio), periodo_fin: date(d.periodo_fin), dias_trabajados: d.dias_trabajados,
      sueldo_bruto: dinero(d.sueldo_bruto), deducciones: dinero(d.deducciones), sueldo_neto: dec(asMoney(net)),
      ...cifrarCampo('cuenta', d.cuenta_bancaria, { tenantId: req.auth.tenantId, coleccion: 'nomina_empleados_campo' }), estado: 'borrador', creado_por: req.auth.userId };
  }
};

function documentFor(key, req, d) {
  const crear = DOCUMENTOS[key];
  if (!crear) fail('Módulo desconocido', 404);
  const now = new Date();
  const base = { tenant_id: req.auth.tenantId, created_at: now, updated_at: now, ...opcional(d.granja_id, () => ({ granja_id: id(d.granja_id) })) };
  return { ...base, ...crear(d, req) };
}

module.exports = { collection, date, cents, asMoney, fail, validateReferences, documentFor };
