'use strict';
/* npm run mapa:preparar              → muestra lo que falta en la base, sin escribir.
   npm run mapa:preparar -- --aplicar → lo aplica. */
const mongoose = require('mongoose');
const { env } = require('../src/config/env');
const { prepararMapa } = require('../src/db/mapa.migracion');

async function principal() {
  const aplicar = process.argv.includes('--aplicar');
  await mongoose.connect(env.MONGO_URI, {
    autoIndex: false, serverSelectionTimeoutMS: 10_000,
    ...(env.MONGO_TLS_CA_FILE ? { tlsCAFile: env.MONGO_TLS_CA_FILE } : {}),
    ...(env.MONGO_TLS_CERT_KEY_FILE ? { tlsCertificateKeyFile: env.MONGO_TLS_CERT_KEY_FILE } : {})
  });
  console.log(`Base ${mongoose.connection.name} en ${mongoose.connection.host}`);
  const pasos = await prepararMapa(mongoose.connection.db, { aplicar, alAvanzar: texto => console.log(`  ${texto}`) });
  if (!pasos.length) console.log('  El mapa ya está listo en esta base.');
  else if (!aplicar) console.log('\nPara aplicarlo: npm run mapa:preparar -- --aplicar');
}

principal()
  .catch(error => { console.error(error.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
