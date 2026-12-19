'use strict';
/* npm run db:migrar              → muestra lo que falta en la base (índices, permisos, validadores), sin escribir.
   npm run db:migrar -- --aplicar → lo aplica. Termina con código 2 si algo quedó bloqueado por datos repetidos. */
const mongoose = require('mongoose');
const { env } = require('../src/config/env');
const { migrarTodo } = require('../src/db/migrar');

async function principal() {
  const aplicar = process.argv.includes('--aplicar');
  await mongoose.connect(env.MONGO_URI, {
    autoIndex: false, serverSelectionTimeoutMS: 10_000,
    ...(env.MONGO_TLS_CA_FILE ? { tlsCAFile: env.MONGO_TLS_CA_FILE } : {}),
    ...(env.MONGO_TLS_CERT_KEY_FILE ? { tlsCertificateKeyFile: env.MONGO_TLS_CERT_KEY_FILE } : {})
  });
  console.log(`Base ${mongoose.connection.name} en ${mongoose.connection.host}${aplicar ? '' : ' (simulación: no se escribe nada)'}`);
  let bloqueados = 0;
  const hechos = await migrarTodo(mongoose.connection.db, {
    aplicar,
    alEmpezar: nombre => console.log(`\n${nombre}`),
    alAvanzar: texto => { if (texto.startsWith('bloqueado')) bloqueados++; console.log(`  ${texto}`); }
  });
  if (!hechos.length) console.log('\nLa base ya está al día.');
  else if (!aplicar) console.log('\nPara aplicarlo: npm run db:migrar -- --aplicar');
  if (bloqueados) {
    console.log(`\n${bloqueados} paso(s) bloqueado(s): corrija esos datos y vuelva a ejecutar la migración.`);
    process.exitCode = 2;
  }
}

principal()
  .catch(error => { console.error(error.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
