'use strict';
/* npm run db:recifrar              → cuenta los valores cifrados con una clave anterior o en el formato previo.
   npm run db:recifrar -- --aplicar → los vuelve a cifrar con la clave actual (ENCRYPTION_KEY_BASE64).
   Para cambiar la clave: ponga la nueva en ENCRYPTION_KEY_BASE64, la anterior en ENCRYPTION_KEYS_ANTERIORES,
   ejecute esto con --aplicar y, cuando diga que no queda nada, retire la anterior.
   Termina con código 2 si algún valor no se pudo leer con las claves configuradas. */
const mongoose = require('mongoose');
const { env } = require('../src/config/env');
const { recifrar } = require('../src/db/cifrado.migracion');
const { CLAVE_ACTUAL } = require('../src/services/crypto.service');

async function principal() {
  const aplicar = process.argv.includes('--aplicar');
  await mongoose.connect(env.MONGO_URI, {
    autoIndex: false, serverSelectionTimeoutMS: 10_000,
    ...(env.MONGO_TLS_CA_FILE ? { tlsCAFile: env.MONGO_TLS_CA_FILE } : {}),
    ...(env.MONGO_TLS_CERT_KEY_FILE ? { tlsCertificateKeyFile: env.MONGO_TLS_CERT_KEY_FILE } : {})
  });
  console.log(`Base ${mongoose.connection.name} en ${mongoose.connection.host}; clave actual ${CLAVE_ACTUAL}` +
    (aplicar ? '' : ' (simulación: no se escribe nada)'));
  const resumen = await recifrar(mongoose.connection.db, { aplicar });
  if (!resumen.length) { console.log('Todo está cifrado con la clave actual.'); return; }
  for (const f of resumen) {
    console.log(`  ${f.coleccion}.${f.campo}: ${f.pendientes} pendiente(s)` +
      (aplicar ? `, ${f.recifrados} recifrado(s)${f.ilegibles ? `, ${f.ilegibles} ilegible(s)` : ''}` : ''));
  }
  if (!aplicar) console.log('Para aplicarlo: npm run db:recifrar -- --aplicar');
  if (resumen.some(f => f.ilegibles)) {
    console.log('Hay valores que ninguna clave configurada descifra: añada la clave con que se cifraron a ENCRYPTION_KEYS_ANTERIORES.');
    process.exitCode = 2;
  }
}

principal()
  .catch(error => { console.error(error.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
