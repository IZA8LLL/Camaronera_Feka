'use strict';
/* Deja la base lista para el mapa. Es repetible y solo añade: no borra ni cambia datos. */
const INDICE = { clave: { tenant_id: 1, geometria: '2dsphere' }, opciones: { name: 'geo_piscinas' } };
const PERMISO = { codigo: 'piscinas:editar', recurso: 'piscinas', accion: 'editar', descripcion: 'piscinas editar' };
const CAMPOS = {
  geometria: { bsonType: 'object' }, trazado_origen: { enum: ['automatico', 'manual'] },
  trazado_at: { bsonType: 'date' }, trazado_por: { bsonType: 'objectId' }
};

const asegurarIndiceGeo = db => db.collection('piscinas_estanques').createIndex(INDICE.clave, INDICE.opciones);

async function pasosDelMapa(db) {
  const pasos = [];
  const [info] = await db.listCollections({ name: 'piscinas_estanques' }).toArray();
  const esquema = info?.options?.validator?.$jsonSchema;
  if (esquema?.additionalProperties === false) {
    const faltan = Object.keys(CAMPOS).filter(campo => !esquema.properties?.[campo]);
    if (faltan.length) pasos.push({
      descripcion: `Validador de piscinas_estanques: admitir ${faltan.join(', ')}`,
      aplicar: () => db.command({ collMod: 'piscinas_estanques', validator: {
        ...info.options.validator, $jsonSchema: { ...esquema, properties: { ...CAMPOS, ...esquema.properties } }
      } })
    });
  }

  const indices = info ? await db.collection('piscinas_estanques').indexes() : [];
  if (!indices.some(indice => indice.name === INDICE.opciones.name)) {
    pasos.push({ descripcion: 'Crear el índice geoespacial de piscinas', aplicar: () => asegurarIndiceGeo(db) });
  }

  for (const tenant_id of await db.collection('roles').distinct('tenant_id')) {
    if (await db.collection('permisos').findOne({ tenant_id, codigo: PERMISO.codigo })) continue;
    pasos.push({
      descripcion: `Empresa ${tenant_id}: crear el permiso ${PERMISO.codigo} y asignarlo al rol administrador`,
      aplicar: async () => {
        const ahora = new Date();
        const { insertedId } = await db.collection('permisos')
          .insertOne({ ...PERMISO, tenant_id, created_at: ahora, updated_at: ahora });
        await db.collection('roles').updateOne({ tenant_id, codigo: 'administrador' },
          { $addToSet: { permiso_ids: insertedId }, $set: { updated_at: ahora } });
      }
    });
  }
  return pasos;
}

async function prepararMapa(db, { aplicar = false, alAvanzar = () => {} } = {}) {
  const pasos = await pasosDelMapa(db);
  for (const paso of pasos) {
    if (aplicar) await paso.aplicar();
    alAvanzar(`${aplicar ? 'aplicado ' : 'pendiente'}  ${paso.descripcion}`);
  }
  return pasos.map(paso => paso.descripcion);
}

module.exports = { prepararMapa, asegurarIndiceGeo };
