'use strict';
/* Validación estricta de variables de entorno con Zod.
   En development se relajan ciertos requisitos (TLS, HTTPS). */
require('dotenv').config();
const { z } = require('zod');
const path = require('node:path');

const isDev = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';

/* SEC-02: new URL() no acepta varios hosts (mongodb://a:27017,b:27017/...), que es la forma de
   conectarse sin depender de registros SRV. Este análisis sí, y no valida más de lo que se usa. */
function analizarUriMongo(uri) {
  const m = /^(mongodb(?:\+srv)?):\/\/(?:[^@/]*@)?([^/?]+)(?:\/([^?]*))?(?:\?(.*))?$/.exec(uri);
  if (!m) return null;
  return { protocolo: m[1], hosts: m[2].split(','), base: decodeURIComponent(m[3] || ''), parametros: new URLSearchParams(m[4] || '') };
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  MONGO_URI: z.string().min(20),
  MONGO_TLS_CA_FILE: z.string().optional(),
  MONGO_TLS_CERT_KEY_FILE: z.string().optional(),
  JWT_SECRET: z.string().min(32),
  ENCRYPTION_KEY_BASE64: z.string().min(43),
  // SEC-07: claves anteriores, solo para leer lo cifrado antes de un cambio de clave (base64, separadas por comas).
  ENCRYPTION_KEYS_ANTERIORES: z.string().optional(),
  TURNSTILE_SECRET: z.string().min(10).optional(),
  TURNSTILE_SITE_KEY: z.string().min(10).optional(),
  TURNSTILE_HOSTNAME: z.string().min(3).optional(),
  APP_ORIGIN: z.string().url(),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  // SEC-12: contadores de límites en MongoDB (compartidos entre instancias). Por omisión, solo en producción.
  LIMITES_COMPARTIDOS: z.enum(['si', 'no']).optional(),
  // Peticiones por minuto desde una misma IP. Una oficina tras un NAT comparte este cupo.
  LIMITE_IP_POR_MINUTO: z.coerce.number().int().min(10).max(100000).default(600),
  PRIVATE_UPLOAD_DIR: z.string().min(2).default('../uploads'),
  // deploy/.env.example las deja vacías y Compose las pasa como "": vacío equivale a no definida.
  BOOTSTRAP_EMAIL: z.preprocess(v => v === '' ? undefined : v, z.string().email().optional()),
  BOOTSTRAP_PASSWORD: z.preprocess(v => v === '' ? undefined : v, z.string().min(14).optional()),
  // ION-02: orígenes de la app nativa (Capacitor), separados por comas. Sin cookies: usan el token en el cuerpo.
  ORIGENES_NATIVOS: z.string().optional(),
  // ION-04: dominios con los que la app nativa resuelve Turnstile (server.hostname de Capacitor).
  TURNSTILE_HOSTNAMES_NATIVOS: z.string().optional(),
  // ION-07: versión más antigua de la app móvil que aún entiende esta API (x.y.z).
  // Vacía (como la pasa Compose cuando no se define) equivale a no exigir versión.
  VERSION_MINIMA_MOVIL: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/).or(z.literal('')).optional()
}).strict();

const envInput = Object.fromEntries(
  Object.keys(envSchema.shape)
    .filter(k => process.env[k] !== undefined)
    .map(k => [k, process.env[k]])
);

const env = envSchema.parse(envInput);

// Clave AES de 32 bytes para cifrado AES-256-GCM
const aesKey = Buffer.from(env.ENCRYPTION_KEY_BASE64, 'base64');
if (aesKey.length !== 32) {
  throw new Error('Se exige clave AES de 32 bytes (ENCRYPTION_KEY_BASE64 inválido)');
}

// En producción, validar TLS y HTTPS
if (env.NODE_ENV === 'production') {
  if (!env.MONGO_URI.includes('tls=true')) {
    throw new Error('MONGO_URI debe incluir tls=true en producción');
  }
  const mongoUrl = analizarUriMongo(env.MONGO_URI);
  if (!mongoUrl || mongoUrl.base !== 'by_fekas_corp_db') {
    throw new Error('URI MongoDB debe apuntar a by_fekas_corp_db');
  }
  if (['tlsInsecure', 'tlsAllowInvalidCertificates', 'tlsAllowInvalidHostnames']
      .some(k => mongoUrl.parametros.get(k) === 'true')) {
    throw new Error('URI MongoDB no debe permitir TLS inseguro');
  }
  if (new URL(env.APP_ORIGIN).protocol !== 'https:') {
    throw new Error('APP_ORIGIN debe usar HTTPS en producción');
  }
}
if (env.NODE_ENV === 'production' && (!env.TURNSTILE_SECRET || !env.TURNSTILE_SITE_KEY || !env.TURNSTILE_HOSTNAME)) {
  throw new Error('Configure TURNSTILE_SECRET, TURNSTILE_SITE_KEY y TURNSTILE_HOSTNAME en producción');
}
if (env.NODE_ENV === 'production' && env.TRUST_PROXY_HOPS === 0) {
  throw new Error('Configure TRUST_PROXY_HOPS según la cantidad de proxies confiables en producción');
}
if (env.NODE_ENV === 'production' && new URL(env.APP_ORIGIN).hostname !== env.TURNSTILE_HOSTNAME) {
  throw new Error('TURNSTILE_HOSTNAME debe coincidir con el dominio de APP_ORIGIN');
}

// Directorio de uploads privado
const privateUploadDir = path.resolve(env.PRIVATE_UPLOAD_DIR);
if (privateUploadDir === __dirname || privateUploadDir.startsWith(__dirname + path.sep)) {
  throw new Error('PRIVATE_UPLOAD_DIR debe estar fuera del directorio público');
}

const clavesAnteriores = (env.ENCRYPTION_KEYS_ANTERIORES || '').split(',').map(x => x.trim()).filter(Boolean)
  .map(texto => {
    const clave = Buffer.from(texto, 'base64');
    if (clave.length !== 32) throw new Error('Cada clave de ENCRYPTION_KEYS_ANTERIORES debe tener 32 bytes');
    return clave;
  });

const lista = texto => (texto || '').split(',').map(x => x.trim()).filter(Boolean);

// Un origen es esquema://host[:puerto], sin ruta. «*» y «null» no se admiten: el origen se compara exacto.
const origenesNativos = lista(env.ORIGENES_NATIVOS).map(origen => {
  const m = /^([a-z][a-z\d+.-]*):\/\/([a-z\d.-]+)(:\d{1,5})?$/i.exec(origen);
  if (!m) throw new Error(`ORIGENES_NATIVOS: «${origen}» no es un origen (esquema://host[:puerto])`);
  if (origen === env.APP_ORIGIN) throw new Error('ORIGENES_NATIVOS no debe repetir APP_ORIGIN');
  if (env.NODE_ENV === 'production' && m[1] === 'http') throw new Error('ORIGENES_NATIVOS no admite http en producción');
  return origen;
});
const hostnamesNativos = lista(env.TURNSTILE_HOSTNAMES_NATIVOS).map(host => {
  if (!/^[a-z\d.-]{3,253}$/i.test(host)) throw new Error(`TURNSTILE_HOSTNAMES_NATIVOS: «${host}» no es un dominio`);
  return host.toLowerCase();
});

module.exports = { env, aesKey, clavesAnteriores, privateUploadDir, isDev, analizarUriMongo, origenesNativos, hostnamesNativos };
