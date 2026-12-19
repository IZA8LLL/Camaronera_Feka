'use strict';
/* SEC-07: campos cifrados con identificador de clave.
   - prepararCifrado (parte de db:migrar): si una colección tiene un validador que no admite campos
     nuevos, le añade los *_key_id. Repetible y solo añade.
   - recifrar (npm run db:recifrar): pasa a la clave actual, con datos asociados, todo valor cifrado con
     una clave anterior o en el formato previo. Repetible: lo ya recifrado no vuelve a tocarse, y un
     documento que cambió mientras tanto se deja para la siguiente pasada. */
const { CAMPOS, CLAVE_ACTUAL, cifrarCampo, descifrarCampo } = require('../services/crypto.service');

const OBJETIVOS = [
  ['proveedores', ['ruc', 'cuenta']],
  ['clientes_empacadoras', ['ruc']],
  ['nomina_empleados_campo', ['cuenta']],
  ['usuarios', ['cedula']]
];

async function prepararCifrado(db, { aplicar = false, alAvanzar = () => {} } = {}) {
  const hechos = [];
  for (const [coleccion, campos] of OBJETIVOS) {
    const [info] = await db.listCollections({ name: coleccion }).toArray();
    const esquema = info?.options?.validator?.$jsonSchema;
    if (esquema?.additionalProperties !== false) continue;
    const faltan = campos.map(c => CAMPOS[c].clave).filter(nombre => !esquema.properties?.[nombre]);
    if (!faltan.length) continue;
    const descripcion = `Validador de ${coleccion}: admitir ${faltan.join(', ')}`;
    if (aplicar) {
      const nuevos = Object.fromEntries(faltan.map(nombre => [nombre, { bsonType: 'string' }]));
      await db.command({ collMod: coleccion, validator: {
        ...info.options.validator, $jsonSchema: { ...esquema, properties: { ...esquema.properties, ...nuevos } }
      } });
    }
    alAvanzar(`${aplicar ? 'aplicado ' : 'pendiente'}  ${descripcion}`);
    hechos.push(descripcion);
  }
  return hechos;
}

/** Devuelve, por colección y campo, cuántos valores faltaban, cuántos se recifraron y cuántos no se pudieron leer. */
async function recifrar(db, { aplicar = false } = {}) {
  const resumen = [];
  for (const [coleccion, campos] of OBJETIVOS) {
    for (const campo of campos) {
      const n = CAMPOS[campo];
      const cursor = db.collection(coleccion).find(
        { [n.dato]: { $exists: true }, [n.clave]: { $ne: CLAVE_ACTUAL } },
        { projection: { tenant_id: 1, [n.dato]: 1, [n.iv]: 1, [n.tag]: 1, [n.clave]: 1 } }
      );
      const fila = { coleccion, campo, pendientes: 0, recifrados: 0, ilegibles: 0 };
      for await (const doc of cursor) {
        fila.pendientes++;
        if (!aplicar) continue;
        let texto;
        try { texto = descifrarCampo(campo, doc, coleccion); } catch { fila.ilegibles++; continue; }
        if (texto == null) continue;
        const nuevo = cifrarCampo(campo, texto, { tenantId: doc.tenant_id, coleccion });
        // Solo si el valor sigue siendo el que se leyó.
        const r = await db.collection(coleccion).updateOne({ _id: doc._id, [n.tag]: doc[n.tag] }, { $set: nuevo });
        fila.recifrados += r.modifiedCount;
      }
      if (fila.pendientes) resumen.push(fila);
    }
  }
  return resumen;
}

module.exports = { prepararCifrado, recifrar, OBJETIVOS };
