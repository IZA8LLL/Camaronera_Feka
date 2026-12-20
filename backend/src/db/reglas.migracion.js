'use strict';
/* Deja la base lista para las reglas de pagos, inventario y sesión. Es repetible y solo añade:
   no borra ni modifica datos. Si un índice único no se puede crear porque ya hay duplicados,
   lo informa y no lo intenta: esos registros los tiene que revisar una persona. */
const { pasosDeIndices, ejecutarPasos, estadoDe } = require('./esquema.migracion');

// Índices que respaldan en la base las reglas que la API ya comprueba en cada transacción.
const INDICES = [
  { coleccion: 'cuentas_por_pagar_cobrar', nombre: 'uniq_cuenta_factura', clave: { tenant_id: 1, factura_id: 1 },
    opciones: { unique: true, partialFilterExpression: { factura_id: { $exists: true } } }, descripcion: 'una cuenta por venta' },
  { coleccion: 'cuentas_por_pagar_cobrar', nombre: 'uniq_cuenta_orden', clave: { tenant_id: 1, orden_compra_id: 1 },
    opciones: { unique: true, partialFilterExpression: { orden_compra_id: { $exists: true } } }, descripcion: 'una cuenta por orden' },
  { coleccion: 'nomina_empleados_campo', nombre: 'uniq_nomina_periodo',
    clave: { tenant_id: 1, usuario_id: 1, periodo_inicio: 1, periodo_fin: 1 }, opciones: { unique: true },
    descripcion: 'una nómina por empleado y período' },
  { coleccion: 'lotes_inventario', nombre: 'uniq_lote_codigo', clave: { tenant_id: 1, codigo_lote: 1 },
    opciones: { unique: true }, descripcion: 'código de lote único' },
  { coleccion: 'pagos_cuentas', nombre: 'pagos_por_cuenta', clave: { tenant_id: 1, cuenta_id: 1, fecha: -1 },
    opciones: {}, descripcion: 'historial de abonos' }
];

// Campos nuevos que un validador estricto (additionalProperties: false) rechazaría.
const CAMPOS = {
  facturas_venta: { peso_kg: { bsonType: 'decimal' } },
  planes_alimentacion: { creado_por: { bsonType: 'objectId' } },
  control_calidad_cosecha: { decidido_por: { bsonType: 'objectId' }, decidido_at: { bsonType: 'date' } },
  nomina_empleados_campo: { creado_por: { bsonType: 'objectId' }, pagado_por: { bsonType: 'objectId' } },
  ordenes_compra: { aprobado_at: { bsonType: 'date' }, cancelado_por: { bsonType: 'objectId' },
    recibido_por: { bsonType: 'objectId' }, recibido_at: { bsonType: 'date' } },
  sesiones_activas: { refresh_anterior_hash: { bsonType: 'string' }, revocada_at: { bsonType: 'date' },
    revocada_motivo: { bsonType: 'string' }, cliente: { enum: ['nativo'] } },
  usuarios: { contrasena_cambiada_at: { bsonType: 'date' } }
};

const PERMISOS = [['compras', 'aprobar'], ['compras', 'recibir'], ['usuarios', 'gestionar']];

/** Crea los índices que falten. Pensado para el arranque: no lanza, devuelve los avisos. */
async function asegurarIndicesReglas(db) {
  const avisos = [];
  for (const indice of INDICES) {
    try {
      if (estadoDe(await db.collection(indice.coleccion).indexes().catch(() => []), indice) !== 'falta') continue;
      await db.collection(indice.coleccion).createIndex(indice.clave, { ...indice.opciones, name: indice.nombre });
    } catch (error) { avisos.push(`${indice.nombre}: ${error.message}`); }
  }
  return avisos;
}

async function pasosDeReglas(db) {
  const pasos = [];
  const colecciones = new Map((await db.listCollections().toArray()).map(info => [info.name, info]));

  for (const [nombre, campos] of Object.entries(CAMPOS)) {
    const info = colecciones.get(nombre);
    const esquema = info?.options?.validator?.$jsonSchema;
    if (esquema?.additionalProperties !== false) continue;
    const faltan = Object.keys(campos).filter(campo => !esquema.properties?.[campo]);
    if (faltan.length) pasos.push({
      descripcion: `Validador de ${nombre}: admitir ${faltan.join(', ')}`,
      aplicar: () => db.command({ collMod: nombre, validator: {
        ...info.options.validator, $jsonSchema: { ...esquema, properties: { ...campos, ...esquema.properties } }
      } })
    });
  }

  pasos.push(...await pasosDeIndices(db, INDICES));

  for (const tenant_id of await db.collection('roles').distinct('tenant_id')) {
    for (const [recurso, accion] of PERMISOS) {
      const codigo = `${recurso}:${accion}`;
      if (await db.collection('permisos').findOne({ tenant_id, codigo })) continue;
      pasos.push({
        descripcion: `Empresa ${tenant_id}: crear el permiso ${codigo} y asignarlo al rol administrador`,
        aplicar: async () => {
          const ahora = new Date();
          const { insertedId } = await db.collection('permisos')
            .insertOne({ tenant_id, codigo, recurso, accion, descripcion: `${recurso} ${accion}`, created_at: ahora, updated_at: ahora });
          await db.collection('roles').updateOne({ tenant_id, codigo: 'administrador' },
            { $addToSet: { permiso_ids: insertedId }, $set: { updated_at: ahora } });
        }
      });
    }
  }
  return pasos;
}

const prepararReglas = async (db, opciones) => ejecutarPasos(await pasosDeReglas(db), opciones);

module.exports = { prepararReglas, asegurarIndicesReglas, INDICES };
