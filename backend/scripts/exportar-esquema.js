'use strict';
/* npm run db:exportar-esquema [-- archivo.json]
   Solo lee: guarda los índices y validadores de cada colección para compararlos con el código.
   No copia documentos. Por defecto escribe en .local/, que git ignora. */
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
const { env } = require('../src/config/env');

async function principal() {
  const destino = process.argv[2] || path.join(__dirname, '..', '.local', `esquema-${new Date().toISOString().slice(0, 10)}.json`);
  await mongoose.connect(env.MONGO_URI, {
    autoIndex: false, serverSelectionTimeoutMS: 10_000,
    ...(env.MONGO_TLS_CA_FILE ? { tlsCAFile: env.MONGO_TLS_CA_FILE } : {}),
    ...(env.MONGO_TLS_CERT_KEY_FILE ? { tlsCertificateKeyFile: env.MONGO_TLS_CERT_KEY_FILE } : {})
  });
  const db = mongoose.connection.db;
  const colecciones = (await db.listCollections({ type: 'collection' }).toArray())
    .filter(info => !info.name.startsWith('system.'))
    .sort((a, b) => a.name.localeCompare(b.name));
  const esquema = {};
  for (const info of colecciones) {
    esquema[info.name] = {
      validador: info.options?.validator ?? null,
      nivel: info.options?.validationLevel ?? null,
      accion: info.options?.validationAction ?? null,
      indices: (await db.collection(info.name).indexes()).map(({ v, ns, ...resto }) => resto)
    };
  }
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, `${JSON.stringify({ base: db.databaseName, exportado_at: new Date().toISOString(), colecciones: esquema }, null, 2)}\n`);
  console.log(`${colecciones.length} colecciones exportadas a ${destino}`);
}

principal()
  .catch(error => { console.error(error.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
