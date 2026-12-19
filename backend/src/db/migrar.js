'use strict';
/* Todas las migraciones, en orden. Cada parte es repetible y solo añade, así que se puede correr en
   cada despliegue: sin `aplicar` describe lo pendiente y no escribe nada. */
const { prepararEsquema } = require('./esquema.migracion');
const { prepararMapa } = require('./mapa.migracion');
const { prepararReglas } = require('./reglas.migracion');
const { prepararCifrado } = require('./cifrado.migracion');

// Acciones que el código asigna a los permisos. El modelo documentado solo admitía las cinco primeras.
const ACCIONES = ['leer', 'crear', 'editar', 'eliminar', 'aprobar', 'ejecutar', 'abonar', 'pagar', 'recibir', 'gestionar', 'revelar'];

/** DB-07: si `permisos` tiene un validador con una lista cerrada de acciones, añade las que faltan. */
async function prepararPermisos(db, { aplicar = false, alAvanzar = () => {} } = {}) {
  const [info] = await db.listCollections({ name: 'permisos' }).toArray();
  const validador = info?.options?.validator;
  const accion = validador?.$jsonSchema?.properties?.accion;
  const faltan = Array.isArray(accion?.enum) ? ACCIONES.filter(x => !accion.enum.includes(x)) : [];
  if (!faltan.length) return [];
  const descripcion = `Validador de permisos: admitir las acciones ${faltan.join(', ')}`;
  if (aplicar) {
    const esquema = validador.$jsonSchema;
    await db.command({ collMod: 'permisos', validator: { ...validador, $jsonSchema: { ...esquema,
      properties: { ...esquema.properties, accion: { ...accion, enum: [...accion.enum, ...faltan] } } } } });
  }
  alAvanzar(`${aplicar ? 'aplicado ' : 'pendiente'}  ${descripcion}`);
  return [descripcion];
}

const PARTES = [
  ['Modelo de datos', prepararEsquema],
  ['Permisos', prepararPermisos],
  ['Mapa de piscinas', prepararMapa],
  ['Compras, pagos y sesiones', prepararReglas],
  ['Datos cifrados', prepararCifrado]
];

/** Devuelve las descripciones de lo pendiente (o de lo aplicado) en todas las partes. */
async function migrarTodo(db, { aplicar = false, alAvanzar = () => {}, alEmpezar = () => {} } = {}) {
  const hechos = [];
  for (const [nombre, preparar] of PARTES) {
    alEmpezar(nombre);
    hechos.push(...await preparar(db, { aplicar, alAvanzar }));
  }
  return hechos;
}

module.exports = { migrarTodo, ACCIONES };
