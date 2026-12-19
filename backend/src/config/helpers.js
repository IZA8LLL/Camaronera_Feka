'use strict';
/* Funciones utilitarias compartidas entre módulos del backend. */
const { z } = require('zod');
const mongoose = require('mongoose');
const { AsyncLocalStorage } = require('node:async_hooks');
const { createHash } = require('node:crypto');

// AsyncLocalStorage para aislamiento por tenant
const scopeStore = new AsyncLocalStorage();

// Validador de ObjectId como string hexadecimal de 24 caracteres
const oid = () => z.string().regex(/^[a-f\d]{24}$/i);

// Convertir string a ObjectId de Mongoose
const id = (v) => new mongoose.Types.ObjectId(v);

// Hash SHA-256
const sha = (v) => createHash('sha256').update(v).digest('hex');

// Convertir número a Decimal128
const dec = (v) => mongoose.Types.Decimal128.fromString(String(v));

// Limpiar texto de caracteres de control y HTML
const safeText = (v) => v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim();

// Campos base comunes a modelos con tenantScope
const base = {
  tenant_id: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  granja_id: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true }
};

// Opciones comunes de schema
const schemaOptions = {
  strict: 'throw',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: false
};

// Detectar operador $where en filtros (prevención NoSQL injection)
// Solo recorre objetos y listas simples: los tipos BSON (ObjectId, Decimal128, fechas) no llevan
// operadores, y un ObjectId alterado podía volverse cíclico y hacer la búsqueda infinita (SEC-03).
function containsWhere(value, vistos = new Set()) {
  if (!value || typeof value !== 'object' || vistos.has(value)) return false;
  if (!Array.isArray(value) && (value._bsontype || value instanceof Date || Buffer.isBuffer(value))) return false;
  vistos.add(value);
  return Object.entries(value).some(([key, item]) =>
    key === '$where' || containsWhere(item, vistos)
  );
}

/* DB-08: los datos de muestra son inventados. Solo se cargan en una base de esta máquina, salvo que
   se pida expresamente para una base remota de pruebas. Nunca en producción. */
function exigirBaseDeMuestra(uri = process.env.MONGO_URI || '') {
  if (process.env.NODE_ENV === 'production') throw new Error('No se cargan datos de muestra en producción.');
  const hosts = uri.replace(/^mongodb(\+srv)?:\/\//, '').split('/')[0].split('@').pop().split(',');
  const local = !uri.startsWith('mongodb+srv') && hosts.every(h => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(h));
  if (!local && process.env.SEED_PERMITIR_REMOTO !== 'si') {
    throw new Error('La base configurada no es local. Use npm run dev:local, o SEED_PERMITIR_REMOTO=si si es solo de pruebas.');
  }
}

module.exports = {
  scopeStore, oid, id, sha, dec, safeText,
  base, schemaOptions, containsWhere, exigirBaseDeMuestra
};
