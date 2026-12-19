'use strict';
/* npm run reglas:preparar              → muestra lo que falta en la base, sin escribir.
   npm run reglas:preparar -- --aplicar → lo aplica. */
const mongoose = require('mongoose');
const { env } = require('../src/config/env');
const { prepararReglas } = require('../src/db/reglas.migracion');

async function principal() {
  const aplicar = process.argv.includes('--aplicar');
  await mongoose.connect(env.MONGO_URI, {
    autoIndex: false, serverSelectionTimeoutMS: 10_000,
    ...(env.MONGO_TLS_CA_FILE ? { tlsCAFile: env.MONGO_TLS_CA_FILE } : {}),
    ...(env.MONGO_TLS_CERT_KEY_FILE ? { tlsCertificateKeyFile: env.MONGO_TLS_CERT_KEY_FILE } : {})
  });
  console.log(`Base ${mongoose.connection.name} en ${mongoose.connection.host}`);
  const pasos = await prepararReglas(mongoose.connection.db, { aplicar, alAvanzar: texto => console.log(`  ${texto}`) });
  if (!pasos.length) console.log('  Las reglas de pagos, inventario y sesión ya están listas en esta base.');
  else if (!aplicar) console.log('\nPara aplicarlo: npm run reglas:preparar -- --aplicar');
}

principal()
  .catch(error => { console.error(error.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
