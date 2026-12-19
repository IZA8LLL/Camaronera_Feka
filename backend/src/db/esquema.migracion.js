'use strict';
/* Índices del modelo de datos (docs/MODELADO_BASE_DATOS.md), versionados con el código.
   Es repetible y solo añade: no borra índices ni toca documentos. Un índice único que chocaría con
   datos repetidos, o uno que existe con otra definición, se informa como bloqueado y no se toca. */

const T = { tenant_id: 1 };
const conTexto = campo => ({ partialFilterExpression: { [campo]: { $type: 'string' } } });

// [colección, nombre, clave, opciones, para qué sirve]
const DEFINICION = [
  ['usuarios', 'uniq_usuario_email', { ...T, email: 1 }, { unique: true }, 'correo único por empresa'],
  // SEC-05: el login busca solo por correo, así que el correo no puede repetirse entre empresas.
  ['usuarios', 'uniq_usuario_email_global', { email: 1 }, { unique: true }, 'correo único en todo el sistema'],
  ['usuarios', 'usuarios_activos', { ...T, activo: 1 }, {}, 'usuarios activos'],
  ['roles', 'uniq_rol_codigo', { ...T, codigo: 1 }, { unique: true }, 'código de rol único'],
  ['permisos', 'uniq_permiso_codigo', { ...T, codigo: 1 }, { unique: true }, 'código de permiso único'],
  ['sesiones_activas', 'uniq_sesion_jti', { ...T, jti_hash: 1 }, { unique: true, ...conTexto('jti_hash') }, 'un token por sesión'],
  ['sesiones_activas', 'sesiones_usuario', { ...T, usuario_id: 1, revocada: 1 }, {}, 'sesiones de un usuario'],
  ['sesiones_activas', 'caduca_sesion', { expires_at: 1 }, { expireAfterSeconds: 0 }, 'borrar sesiones vencidas'],
  ['limites_peticiones', 'caduca_limite', { reinicio: 1 }, { expireAfterSeconds: 0 }, 'borrar contadores de límites vencidos'],
  ['logs_auditoria', 'auditoria_fecha', { ...T, fecha: -1 }, {}, 'auditoría por fecha'],
  ['logs_auditoria', 'auditoria_usuario', { ...T, usuario_id: 1, fecha: -1 }, {}, 'auditoría por usuario'],
  ['logs_auditoria', 'auditoria_recurso', { ...T, recurso: 1, recurso_id: 1 }, {}, 'auditoría por registro'],
  ['granjas_camaroneras', 'uniq_granja_codigo', { ...T, codigo: 1 }, { unique: true }, 'código de granja único'],
  ['granjas_camaroneras', 'granjas_activas', { ...T, activa: 1 }, {}, 'granjas activas'],
  ['piscinas_estanques', 'uniq_piscina_codigo', { ...T, granja_id: 1, codigo: 1 }, { unique: true }, 'código de piscina único en la granja'],
  ['piscinas_estanques', 'piscinas_estado', { ...T, granja_id: 1, estado: 1 }, {}, 'piscinas por estado'],
  ['ciclos_cultivo', 'uniq_ciclo_codigo_tenant', { ...T, codigo: 1 }, { unique: true }, 'código de ciclo único'],
  ['ciclos_cultivo', 'uniq_ciclo_activo_piscina', { ...T, piscina_id: 1 },
    { unique: true, partialFilterExpression: { estado: 'activo' } }, 'un ciclo activo por piscina'],
  ['ciclos_cultivo', 'ciclos_estado', { ...T, granja_id: 1, estado: 1 }, {}, 'ciclos por estado'],
  ['siembras_larvas', 'siembras_ciclo', { ...T, ciclo_id: 1, fecha: -1 }, {}, 'siembras de un ciclo'],
  ['siembras_larvas', 'siembras_lote', { ...T, lote_larvas: 1 }, {}, 'trazabilidad del lote de larvas'],
  ['muestreos_biometricos', 'muestreos_piscina', { ...T, piscina_id: 1, fecha: -1 }, {}, 'último muestreo de la piscina'],
  ['muestreos_biometricos', 'muestreos_ciclo', { ...T, ciclo_id: 1, fecha: -1 }, {}, 'muestreos de un ciclo'],
  ['registro_mortalidad', 'mortalidad_piscina', { ...T, piscina_id: 1, fecha: -1 }, {}, 'mortalidad de la piscina'],
  ['registro_mortalidad', 'mortalidad_ciclo', { ...T, ciclo_id: 1, fecha: -1 }, {}, 'mortalidad de un ciclo'],
  ['parametros_agua', 'agua_piscina', { ...T, piscina_id: 1, fecha: -1 }, {}, 'última lectura de agua'],
  ['parametros_agua', 'agua_alertas', { ...T, alerta: 1, fecha: -1 }, {}, 'lecturas con alerta'],
  ['planes_alimentacion', 'planes_ciclo', { ...T, ciclo_id: 1, fecha_inicio: -1 }, {}, 'planes de un ciclo'],
  ['planes_alimentacion', 'planes_estado', { ...T, estado: 1 }, {}, 'planes por estado'],
  ['consumo_alimento_diario', 'consumo_ciclo', { ...T, ciclo_id: 1, fecha: -1 }, {}, 'consumo de un ciclo'],
  ['consumo_alimento_diario', 'consumo_lote', { ...T, lote_id: 1, fecha: -1 }, {}, 'consumo de un lote'],
  // DB-02: el listado de piscinas pide el último consumo por piscina.
  ['consumo_alimento_diario', 'consumo_piscina', { ...T, piscina_id: 1, fecha: -1 }, {}, 'último consumo de la piscina'],
  ['bodegas', 'uniq_bodega_codigo', { ...T, granja_id: 1, codigo: 1 }, { unique: true }, 'código de bodega único en la granja'],
  ['bodegas', 'bodegas_activas', { ...T, granja_id: 1, activa: 1 }, {}, 'bodegas activas'],
  ['insumos_productos', 'uniq_producto_sku', { ...T, sku: 1 }, { unique: true, ...conTexto('sku') }, 'SKU único'],
  ['insumos_productos', 'productos_categoria', { ...T, categoria: 1, nombre: 1 }, {}, 'productos por categoría'],
  ['lotes_inventario', 'lotes_vencimiento', { ...T, bodega_id: 1, vence_at: 1 }, {}, 'lotes por vencimiento'],
  ['movimientos_kardex', 'kardex_lote', { ...T, lote_id: 1, fecha: -1 }, {}, 'kardex de un lote'],
  ['movimientos_kardex', 'kardex_bodega', { ...T, bodega_id: 1, fecha: -1 }, {}, 'kardex de una bodega'],
  ['movimientos_kardex', 'uniq_kardex_referencia', { ...T, referencia: 1 },
    { unique: true, ...conTexto('referencia') }, 'un movimiento por referencia'],
  ['proveedores', 'uniq_proveedor_codigo', { ...T, codigo: 1 }, { unique: true, ...conTexto('codigo') }, 'código de proveedor único'],
  ['proveedores', 'proveedores_nombre', { ...T, nombre: 1 }, {}, 'proveedores por nombre'],
  ['ordenes_compra', 'uniq_orden_numero', { ...T, numero: 1 }, { unique: true }, 'número de orden único'],
  ['ordenes_compra', 'ordenes_estado', { ...T, granja_id: 1, estado: 1, fecha: -1 }, {}, 'órdenes por estado'],
  ['ordenes_compra', 'ordenes_proveedor', { ...T, proveedor_id: 1, fecha: -1 }, {}, 'órdenes de un proveedor'],
  ['cosechas_pesca', 'cosechas_ciclo', { ...T, ciclo_id: 1, fecha: -1 }, {}, 'cosechas de un ciclo'],
  ['cosechas_pesca', 'cosechas_estado', { ...T, granja_id: 1, estado: 1 }, {}, 'cosechas por estado'],
  ['control_calidad_cosecha', 'uniq_calidad_cosecha', { ...T, cosecha_id: 1 }, { unique: true }, 'un control de calidad por cosecha'],
  ['control_calidad_cosecha', 'calidad_resultado', { ...T, aprobado: 1, fecha: -1 }, {}, 'controles por resultado'],
  ['clientes_empacadoras', 'uniq_cliente_codigo', { ...T, codigo: 1 }, { unique: true, ...conTexto('codigo') }, 'código de cliente único'],
  ['clientes_empacadoras', 'clientes_nombre', { ...T, nombre: 1 }, {}, 'clientes por nombre'],
  ['facturas_venta', 'uniq_factura_numero', { ...T, numero: 1 }, { unique: true }, 'número de factura único'],
  ['facturas_venta', 'facturas_cliente', { ...T, cliente_id: 1, fecha: -1 }, {}, 'facturas de un cliente'],
  ['facturas_venta', 'facturas_vencimiento', { ...T, estado: 1, vence_at: 1 }, {}, 'facturas por vencer'],
  ['cuentas_por_pagar_cobrar', 'cuentas_granja', { ...T, granja_id: 1, tipo: 1, vence_at: 1 }, {}, 'cuentas de una granja'],
  ['cuentas_por_pagar_cobrar', 'cuentas_vencimiento', { ...T, estado: 1, vence_at: 1 }, {}, 'cuentas por vencer'],
  ['nomina_empleados_campo', 'nomina_granja', { ...T, granja_id: 1, periodo_inicio: -1 }, {}, 'nómina de una granja'],
  ['operaciones_idempotentes', 'caduca_7_dias', { created_at: 1 }, { expireAfterSeconds: 7 * 24 * 3600 }, 'borrar claves de reintento viejas']
];

const INDICES = DEFINICION.map(([coleccion, nombre, clave, opciones, descripcion]) => ({ coleccion, nombre, clave, opciones, descripcion }));

const mismaClave = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const mismasOpciones = (actual, indice) => Boolean(actual.unique) === Boolean(indice.opciones.unique)
  && JSON.stringify(actual.partialFilterExpression ?? null) === JSON.stringify(indice.opciones.partialFilterExpression ?? null)
  && (actual.expireAfterSeconds ?? null) === (indice.opciones.expireAfterSeconds ?? null);

/** Compara un índice deseado con los de su colección: 'falta', 'igual' o el motivo del conflicto. */
function estadoDe(existentes, indice) {
  const actual = existentes.find(x => x.name === indice.nombre) || existentes.find(x => mismaClave(x.key, indice.clave));
  if (!actual) return 'falta';
  if (!mismaClave(actual.key, indice.clave)) return `ya hay un índice ${actual.name} con otra clave`;
  if (!mismasOpciones(actual, indice)) return `el índice ${actual.name} existe con otras opciones (único, filtro o caducidad)`;
  return 'igual';
}

async function duplicados(db, { coleccion, clave, opciones }) {
  const grupo = Object.fromEntries(Object.keys(clave).map(campo => [campo, `$${campo}`]));
  const [fila] = await db.collection(coleccion).aggregate([
    ...(opciones.partialFilterExpression ? [{ $match: opciones.partialFilterExpression }] : []),
    { $group: { _id: grupo, n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }, { $count: 'grupos' }
  ]).toArray();
  return fila?.grupos || 0;
}

const crear = (db, indice) => db.collection(indice.coleccion).createIndex(indice.clave, { ...indice.opciones, name: indice.nombre });

/** Pasos para una lista de índices; lo comparten las migraciones de reglas y del modelo base. */
async function pasosDeIndices(db, indices) {
  const colecciones = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map(x => x.name));
  const cache = new Map();
  const indicesDe = async nombre => {
    if (!cache.has(nombre)) cache.set(nombre, colecciones.has(nombre) ? await db.collection(nombre).indexes() : []);
    return cache.get(nombre);
  };
  const pasos = [];
  for (const indice of indices) {
    const estado = estadoDe(await indicesDe(indice.coleccion), indice);
    if (estado === 'igual') continue;
    if (estado !== 'falta') {
      pasos.push({ bloqueado: true, aplicar: async () => {},
        descripcion: `${indice.coleccion}: ${estado}; se esperaba ${indice.nombre} (${indice.descripcion})` });
      continue;
    }
    const repetidos = indice.opciones.unique && colecciones.has(indice.coleccion) ? await duplicados(db, indice) : 0;
    if (repetidos) {
      pasos.push({ bloqueado: true, aplicar: async () => {},
        descripcion: `${indice.coleccion}: ${repetidos} grupos repetidos impiden «${indice.descripcion}»; revíselos antes de crear ${indice.nombre}` });
      continue;
    }
    pasos.push({ descripcion: `${indice.coleccion}: crear el índice ${indice.nombre} (${indice.descripcion})`, aplicar: () => crear(db, indice) });
  }
  return pasos;
}

/** Ejecuta una lista de pasos; sin `aplicar` solo los describe. */
async function ejecutarPasos(pasos, { aplicar = false, alAvanzar = () => {} } = {}) {
  for (const paso of pasos) {
    if (aplicar && !paso.bloqueado) await paso.aplicar();
    alAvanzar(`${paso.bloqueado ? 'bloqueado' : aplicar ? 'aplicado ' : 'pendiente'}  ${paso.descripcion}`);
  }
  return pasos.map(paso => paso.descripcion);
}

const prepararEsquema = async (db, opciones) => ejecutarPasos(await pasosDeIndices(db, INDICES), opciones);

/** Para el arranque: qué índices del modelo faltan o difieren, sin crear nada. */
const revisarEsquema = async db => (await pasosDeIndices(db, INDICES)).map(paso => paso.descripcion);

module.exports = { INDICES, prepararEsquema, revisarEsquema, pasosDeIndices, ejecutarPasos, estadoDe };
