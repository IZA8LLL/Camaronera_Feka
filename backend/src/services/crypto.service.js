'use strict';
/* Cifrado de campos sensibles (RUC, cuentas bancarias) con AES-256-GCM.
   SEC-07:
   - cada valor guarda key_id, el identificador de la clave con que se cifró;
   - se escribe siempre con la clave actual (ENCRYPTION_KEY_BASE64) y se puede leer con las anteriores
     (ENCRYPTION_KEYS_ANTERIORES, separadas por comas), lo que permite cambiar la clave sin perder datos;
   - los datos asociados (AAD) ligan el valor a su empresa, colección y campo: un RUC copiado a otra
     empresa o a otro campo no se descifra;
   - los valores anteriores a este cambio (sin key_id ni AAD) se siguen leyendo, y `npm run db:recifrar`
     los pasa al formato nuevo. */
const { randomBytes, createCipheriv, createDecipheriv, createHash } = require('node:crypto');
const { aesKey, clavesAnteriores } = require('../config/env');

const idDeClave = clave => createHash('sha256').update(clave).digest('hex').slice(0, 12);
const ACTUAL = { id: idDeClave(aesKey), clave: aesKey };
const CLAVES = new Map([[ACTUAL.id, ACTUAL.clave], ...clavesAnteriores.map(clave => [idDeClave(clave), clave])]);

// Nombres de los campos en los documentos (vienen del modelo original: ruc_cifrado, cuenta_cifrada).
const CAMPOS = {
  ruc: { dato: 'ruc_cifrado', iv: 'ruc_iv', tag: 'ruc_tag', clave: 'ruc_key_id' },
  cuenta: { dato: 'cuenta_cifrada', iv: 'cuenta_iv', tag: 'cuenta_tag', clave: 'cuenta_key_id' },
  cedula: { dato: 'cedula_cifrada', iv: 'cedula_iv', tag: 'cedula_tag', clave: 'cedula_key_id' }
};

const aad = (tenantId, coleccion, campo) => Buffer.from(`${tenantId}|${coleccion}|${campo}`);
const comoBuffer = v => (v == null ? null : Buffer.isBuffer(v) ? v : Buffer.from(v.buffer ?? v));

function descifrarCon(clave, { data, iv, tag }, datosAsociados) {
  const decipher = createDecipheriv('aes-256-gcm', clave, iv);
  if (datosAsociados) decipher.setAAD(datosAsociados);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

/** Campos listos para guardar en el documento: { ruc_cifrado, ruc_iv, ruc_tag, ruc_key_id }. */
function cifrarCampo(campo, texto, { tenantId, coleccion }) {
  const nombres = CAMPOS[campo];
  if (!nombres) throw new Error(`Campo cifrado desconocido: ${campo}`);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', ACTUAL.clave, iv);
  cipher.setAAD(aad(tenantId, coleccion, campo));
  const data = Buffer.concat([cipher.update(String(texto), 'utf8'), cipher.final()]);
  return { [nombres.dato]: data, [nombres.iv]: iv, [nombres.tag]: cipher.getAuthTag(), [nombres.clave]: ACTUAL.id };
}

/** El texto original, o null si el documento no tiene ese campo. Falla si la clave no está disponible. */
function descifrarCampo(campo, doc, coleccion) {
  const nombres = CAMPOS[campo];
  const partes = { data: comoBuffer(doc[nombres.dato]), iv: comoBuffer(doc[nombres.iv]), tag: comoBuffer(doc[nombres.tag]) };
  if (!partes.data || !partes.iv || !partes.tag) return null;
  const keyId = doc[nombres.clave];
  if (keyId) {
    const clave = CLAVES.get(keyId);
    if (!clave) throw new Error(`No está disponible la clave ${keyId}; añádala a ENCRYPTION_KEYS_ANTERIORES`);
    return descifrarCon(clave, partes, aad(doc.tenant_id, coleccion, campo));
  }
  // Formato anterior: sin identificador ni datos asociados. Se prueba con cada clave conocida.
  for (const clave of CLAVES.values()) {
    try { return descifrarCon(clave, partes); } catch { /* otra clave */ }
  }
  throw new Error('Ninguna clave conocida descifra este valor');
}

module.exports = { cifrarCampo, descifrarCampo, CAMPOS, CLAVE_ACTUAL: ACTUAL.id };
