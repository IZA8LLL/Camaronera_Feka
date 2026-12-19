'use strict';
/* Escrituras seguras ante reintentos.
   Cada operación de negocio, su auditoría y su clave de idempotencia se confirman
   en la misma transacción: o queda todo registrado o no queda nada. */
const mongoose = require('mongoose');
const { createHash } = require('node:crypto');
const { sha } = require('../config/helpers');
const { Auditoria } = require('../models/auditoria.model');

const COLECCION = 'operaciones_idempotentes';
const CLAVE_VALIDA = /^[A-Za-z0-9_-]{16,80}$/;

const fallo = (status, mensaje) => Object.assign(new Error(mensaje), { status });

// Solo quita caracteres de control: el escape de HTML corresponde a la salida.
const limpiarDetalle = valor => String(valor || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 500);

function registroAuditoria(req, { accion, recurso, recursoId, resultado = 'exito', detalle = '' }) {
  const texto = limpiarDetalle(detalle);
  return {
    tenant_id: req.auth.tenantId,
    usuario_id: req.auth.userId,
    accion, recurso,
    recurso_id: recursoId,
    fecha: new Date(),
    ip_hash: sha(req.ip || ''),
    resultado,
    ...(texto ? { detalle: texto } : {})
  };
}

function claveDe(req) {
  const clave = req.get('idempotency-key');
  if (!clave) return null;
  if (!CLAVE_VALIDA.test(clave)) throw fallo(400, 'Clave de idempotencia inválida');
  return `${req.auth.tenantId}:${req.auth.userId}:${clave}`;
}

const huellaDe = req => createHash('sha256')
  .update(`${req.method} ${req.baseUrl}${req.path}\n${JSON.stringify(req.data ?? req.body ?? null)}`)
  .digest('hex');

/**
 * Ejecuta `trabajo(session)` en una transacción.
 * `trabajo` devuelve { status, cuerpo, auditoria } y no debe tener efectos fuera de MongoDB,
 * porque el driver puede repetirlo ante un conflicto de escritura.
 */
async function enTransaccion(req, trabajo) {
  const clave = claveDe(req);
  const huella = clave && huellaDe(req);
  const session = await mongoose.startSession();
  let salida;

  const previa = async opciones => {
    const guardada = await mongoose.connection.db.collection(COLECCION).findOne({ _id: clave }, opciones);
    if (!guardada) return null;
    if (guardada.huella !== huella) throw fallo(409, 'La clave de idempotencia ya se usó con otros datos');
    return { status: guardada.status, cuerpo: guardada.cuerpo, repetida: true };
  };

  try {
    await session.withTransaction(async () => {
      if (clave) {
        salida = await previa({ session });
        if (salida) return;
      }
      const { status = 200, cuerpo, auditoria } = await trabajo(session);
      if (auditoria) await Auditoria.create([registroAuditoria(req, auditoria)], { session });
      if (clave) {
        await mongoose.connection.db.collection(COLECCION).insertOne({
          _id: clave, tenant_id: req.auth.tenantId, huella, status, cuerpo, created_at: new Date()
        }, { session });
      }
      salida = { status, cuerpo };
    });
    return salida;
  } catch (error) {
    // Dos envíos simultáneos: el segundo recupera la respuesta del que sí se confirmó.
    if (clave && error?.code === 11000) {
      const guardada = await previa({});
      if (guardada) return guardada;
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

function responder(res, { status, cuerpo, repetida }) {
  if (repetida) res.set('Idempotent-Replay', 'true');
  return res.status(status).json(cuerpo);
}

module.exports = { enTransaccion, responder, registroAuditoria, fallo, COLECCION };
