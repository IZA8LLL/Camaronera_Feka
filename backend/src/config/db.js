'use strict';
/* Conexión a MongoDB con TLS y validación de Replica Set.
   Rechaza cuentas con roles administrativos por seguridad. */
const mongoose = require('mongoose');
const { env, isDev } = require('./env');
const { containsWhere } = require('./helpers');
const { registro } = require('./registro');
const { asegurarIndiceGeo } = require('../db/mapa.migracion');
const { asegurarIndicesReglas } = require('../db/reglas.migracion');
const { revisarEsquema } = require('../db/esquema.migracion');

// Configuración estricta de Mongoose
mongoose.set('strictQuery', true);
mongoose.set('bufferCommands', false);

// Plugin global: bloquear operador $where en todas las operaciones
mongoose.plugin(schema => {
  const ops = [
    'find', 'findOne', 'countDocuments',
    'updateOne', 'updateMany', 'findOneAndUpdate',
    'deleteOne', 'deleteMany', 'findOneAndDelete'
  ];
  for (const operation of ops) {
    schema.pre(operation, function () {
      if (containsWhere(this.getFilter())) {
        throw new Error('Operador $where prohibido');
      }
    });
  }
  schema.pre('aggregate', function () {
    if (containsWhere(this.pipeline())) {
      throw new Error('Operador $where prohibido');
    }
  });
});

function opcionesConexion() {
  const opts = { serverSelectionTimeoutMS: 10000, autoIndex: false };
  // TLS solo en producción o si la URI lo incluye
  if (!isDev || env.MONGO_URI.includes('tls=true')) opts.tls = true;
  if (env.MONGO_TLS_CA_FILE) opts.tlsCAFile = env.MONGO_TLS_CA_FILE;
  if (env.MONGO_TLS_CERT_KEY_FILE) opts.tlsCertificateKeyFile = env.MONGO_TLS_CERT_KEY_FILE;
  return opts;
}

// Replica set o Atlas: necesario para las transacciones de inventario.
async function comprobarDespliegue() {
  try {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') {
      registro.aviso('mongo', { mensaje: 'Se recomienda MongoDB replica set para transacciones de inventario' });
    }
  } catch {
    registro.aviso('mongo', { mensaje: 'No se pudo verificar el tipo de deployment MongoDB' });
  }
}

// En producción la cuenta de la API no puede tener roles administrativos.
const ROLES_PROHIBIDOS = new Set(['root', 'atlasAdmin', 'readWriteAnyDatabase', 'dbOwner', 'userAdminAnyDatabase', 'dbAdminAnyDatabase']);
async function comprobarRoles() {
  let roles;
  try {
    const auth = await mongoose.connection.db.admin().command({ connectionStatus: 1 });
    roles = auth.authInfo?.authenticatedUserRoles || [];
  } catch {
    registro.aviso('mongo', { mensaje: 'No se pudo verificar los roles de la cuenta MongoDB' });
    return;
  }
  if (roles.some(r => ROLES_PROHIBIDOS.has(r.role))) {
    await mongoose.disconnect();
    throw new Error('La cuenta MongoDB tiene permisos administrativos; use un rol limitado');
  }
}

// En desarrollo y pruebas el arranque crea los índices imprescindibles. En producción los crea
// db:migrar con una cuenta propia: la cuenta de la API no tiene permiso para crear índices (OPS-03).
async function asegurarIndicesDesarrollo(db) {
  // La API no debe operar si la base no puede garantizar estas dos invariantes.
  try {
    const cycleCollection = db.collection('ciclos_cultivo');
    await cycleCollection.createIndex({ tenant_id: 1, codigo: 1 }, { unique: true, name: 'uniq_ciclo_codigo_tenant' });
    await cycleCollection.createIndex(
      { tenant_id: 1, piscina_id: 1 },
      { unique: true, partialFilterExpression: { estado: 'activo' }, name: 'uniq_ciclo_activo_piscina' }
    );
  } catch (error) {
    await mongoose.disconnect();
    throw new Error(`No se pudieron asegurar los índices de ciclos: ${error.message}`);
  }
  // Las claves de reintento caducan a los 7 días. Sin este índice la API funciona, pero acumula claves.
  await db.collection('operaciones_idempotentes')
    .createIndex({ created_at: 1 }, { expireAfterSeconds: 7 * 24 * 3600, name: 'caduca_7_dias' })
    .catch(error => registro.aviso('mongo', { mensaje: 'No se pudo asegurar la caducidad de las claves de reintento:', detalle: error.message }));
  // Solo lo exige la búsqueda por cercanía; el resto del mapa funciona sin él.
  await asegurarIndiceGeo(db)
    .catch(error => registro.aviso('mongo', { mensaje: 'No se pudo asegurar el índice geoespacial:', detalle: error.message }));
  // Respaldan reglas que la API ya comprueba en cada transacción; si faltan, la API sigue funcionando.
  for (const aviso of await asegurarIndicesReglas(db)) {
    registro.aviso('mongo', { mensaje: 'No se pudo asegurar un índice de reglas (ejecute npm run reglas:preparar):', detalle: aviso });
  }
}

// DB-01: los índices del modelo los crea la migración, no el arranque. Aquí solo se comprueba
// que estén; en producción no se atiende sin ellos, porque la unicidad depende de la base.
async function exigirEsquema(db) {
  const pendientes = await revisarEsquema(db);
  if (!pendientes.length) return;
  const resumen = `${pendientes.length} índice(s) del modelo faltan o difieren; ejecute npm run db:migrar`;
  if (isDev) {
    registro.aviso('esquema', { mensaje: `${resumen}. Primero: ${pendientes[0]}` });
    return;
  }
  await mongoose.disconnect();
  throw new Error(`${resumen} -- --aplicar antes de arrancar. Primero: ${pendientes[0]}`);
}

/* revisarEsquema: false solo para quien va a migrar justo después (bootstrap, entorno local). */
async function connectDB({ revisarEsquema: revisar = true } = {}) {
  await mongoose.connect(env.MONGO_URI, opcionesConexion());
  registro.info('mongo_conectado', { base: mongoose.connection.name });
  await comprobarDespliegue();
  if (!isDev) await comprobarRoles();
  if (isDev) await asegurarIndicesDesarrollo(mongoose.connection.db);
  if (revisar) await exigirEsquema(mongoose.connection.db);
}

module.exports = { connectDB, mongoose };
