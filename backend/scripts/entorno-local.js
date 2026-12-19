'use strict';
/* npm run dev:local — API completa con una MongoDB temporal en esta máquina y datos de muestra.
   No lee la base configurada en .env ni necesita internet. Los datos se pierden al cerrar.
   npm run db:poblar — lo mismo sobre la base de .env, que debe estar en esta máquina y sin usuarios:
   instalación inicial, migraciones y datos de prueba que se quedan. No arranca la API. */
const { randomBytes } = require('node:crypto');
const { mkdirSync, writeFileSync, rmSync } = require('node:fs');
const path = require('node:path');

const CORREO = 'admin@fekascorp.com'; // El cargador de muestra vincula las granjas a este usuario.
const archivo = path.resolve(__dirname, '../.local/acceso.txt');
// El entorno temporal escribe aparte, para no pisar el acceso de la base local persistente.
const archivoTemporal = path.resolve(__dirname, '../.local/acceso-temporal.txt');

async function poblarBaseConfigurada() {
  require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
  const { exigirBaseDeMuestra } = require('../src/config/helpers');
  exigirBaseDeMuestra(process.env.MONGO_URI);
  const clave = randomBytes(15).toString('base64url');
  // Solo el acceso inicial es nuevo; JWT y la clave de cifrado son las de .env, porque los datos se quedan.
  Object.assign(process.env, { BOOTSTRAP_EMAIL: CORREO, BOOTSTRAP_PASSWORD: clave, SEED_USER_PASSWORD: clave });
  const { bootstrap } = require('../src/server');
  const { mongoose } = require('../src/config/db');
  const { migrarTodo } = require('../src/db/migrar');
  const { seedDatabase } = require('../seeds/seed_camaronera_data');
  const { sembrarPiscinasMapa } = require('../seeds/piscinas_mapa');

  await bootstrap();
  await seedDatabase();
  await migrarTodo(mongoose.connection.db, { aplicar: true });
  await sembrarPiscinasMapa(mongoose.connection.db);
  console.log(`\nBase ${mongoose.connection.name} lista en ${mongoose.connection.host}.`);
  await mongoose.disconnect();

  mkdirSync(path.dirname(archivo), { recursive: true });
  writeFileSync(archivo, `Base local persistente\nCorreo: ${CORREO}\nContraseña: ${clave}\n`, { mode: 0o600 });
  console.log(`Credenciales del administrador: ${archivo}\n`);
}

async function principal() {
  if (process.argv.includes('--base-configurada')) return poblarBaseConfigurada();
  const { startIsolatedMongo } = require('../test-support/isolated-mongo');
  const mongo = await startIsolatedMongo('camaronera_local');
  // E2E_CLAVE: contraseña fija para las pruebas de punta a punta (solo esta base temporal).
  const clave = process.env.E2E_CLAVE && process.env.E2E_CLAVE.length >= 14 ? process.env.E2E_CLAVE : randomBytes(15).toString('base64url');

  // Se definen antes de cargar la configuración: dotenv no reemplaza variables ya presentes.
  Object.assign(process.env, {
    NODE_ENV: 'development',
    MONGO_URI: mongo.uri, MONGO_TLS_CA_FILE: '', MONGO_TLS_CERT_KEY_FILE: '',
    JWT_SECRET: randomBytes(32).toString('hex'),
    ENCRYPTION_KEY_BASE64: randomBytes(32).toString('base64'),
    APP_ORIGIN: process.env.ORIGEN_LOCAL || 'http://localhost:5173',
    BOOTSTRAP_EMAIL: CORREO, BOOTSTRAP_PASSWORD: clave, SEED_USER_PASSWORD: clave,
    PORT: process.env.PUERTO_LOCAL || '3000'
  });

  const { app, connectDB, bootstrap } = require('../src/server');
  const { env } = require('../src/config/env');
  const { mongoose } = require('../src/config/db');
  const { migrarTodo } = require('../src/db/migrar');
  const { seedDatabase } = require('../seeds/seed_camaronera_data');
  const { sembrarPiscinasMapa } = require('../seeds/piscinas_mapa');

  await bootstrap();
  await seedDatabase();
  // Los datos de muestra traen roles propios: la migración les añade los permisos nuevos.
  await migrarTodo(mongoose.connection.db, { aplicar: true });
  await sembrarPiscinasMapa(mongoose.connection.db);
  await mongoose.disconnect();
  await connectDB();

  // Con E2E_CLAVE la contraseña ya la conoce quien lanzó las pruebas: no se deja en disco.
  const escribirAcceso = !process.env.E2E_CLAVE;
  if (escribirAcceso) {
    mkdirSync(path.dirname(archivoTemporal), { recursive: true });
    writeFileSync(archivoTemporal, `Entorno local temporal\nCorreo: ${CORREO}\nContraseña: ${clave}\n`, { mode: 0o600 });
  }

  const server = app.listen(env.PORT, '127.0.0.1', () => {
    console.log(`\nAPI local lista en http://127.0.0.1:${env.PORT}`);
    if (escribirAcceso) console.log(`Credenciales de esta ejecución: ${archivoTemporal}\n`);
  });

  let cerrando = false;
  const cerrar = () => {
    if (cerrando) return;
    cerrando = true;
    rmSync(archivoTemporal, { force: true });
    server.close();
    server.closeAllConnections();
    mongo.stop().finally(() => process.exit(0));
  };
  process.on('SIGINT', cerrar);
  process.on('SIGTERM', cerrar);
  server.on('error', error => { console.error(error.message); cerrar(); });
}

principal().catch(error => { console.error(error.message || error); process.exit(1); });
