'use strict';
/* Middleware de autenticación JWT.
   Verifica el Access Token, la sesión vigente y carga permisos RBAC.
   Ejecuta el callback dentro del contexto de tenantScope. */
const { registro } = require('../config/registro');
const jwt = require('jsonwebtoken');
const { env } = require('../config/env');
const { oid, id, sha, scopeStore } = require('../config/helpers');
const { Usuario, Rol, Permiso, Sesion } = require('../models/usuario.model');
const { Auditoria } = require('../models/auditoria.model');

async function authenticate(req, res, next) {
  const match = /^Bearer (.+)$/.exec(req.get('authorization') || '');
  if (!match) return res.status(401).json({ error: 'Token requerido' });

  // OPS-01: solo un token inválido es 401. Si falla la base, el error sigue al manejador (503)
  // y el cliente conserva la sesión en lugar de volver al login.
  let payload;
  try {
    payload = jwt.verify(match[1], env.JWT_SECRET, {
      algorithms: ['HS256'],
      audience: 'by-fekas-erp',
      issuer: 'by-fekas-corp'
    });
  } catch {
    return res.status(401).json({ error: 'Token inválido' });
  }

  let auth;
  try {

    // Validar estructura del payload
    if (![payload.sub, payload.tenant_id, payload.sid].every(x => oid().safeParse(x).success) ||
        typeof payload.jti !== 'string') {
      return res.status(401).json({ error: 'Token inválido' });
    }

    const tenantId = id(payload.tenant_id);
    const userId = id(payload.sub);

    // Verificar sesión activa y usuario
    const [session, user] = await Promise.all([
      Sesion.findOne({
        _id: id(payload.sid),
        tenant_id: tenantId,
        usuario_id: userId,
        jti_hash: sha(payload.jti),
        revocada: false,
        expires_at: { $gt: new Date() }
      }),
      Usuario.findOne({ _id: userId, tenant_id: tenantId, activo: true })
    ]);

    if (!session || !user) {
      return res.status(401).json({ error: 'Sesión revocada' });
    }

    // Cargar roles y permisos
    const roles = await Rol.find({
      _id: { $in: user.rol_ids },
      tenant_id: tenantId,
      activo: true
    });
    const permisoIds = roles.flatMap(r => r.permiso_ids);
    const permisos = await Permiso.find({
      _id: { $in: permisoIds },
      tenant_id: tenantId
    }).select('recurso accion');

    const grants = new Set(permisos.map(p => `${p.recurso}:${p.accion}`));

    // Contexto de autenticación
    auth = {
      tenantId,
      userId,
      sessionId: session._id,
      granjaIds: user.granja_ids,
      piscinaIds: user.piscina_ids,
      isAdmin: roles.some(r => r.codigo === 'administrador'),
      grants
    };
  } catch (error) {
    return next(error);
  }

  // Fuera del try: un error de la ruta no debe convertirse en un 401.
  req.auth = auth;
  scopeStore.run(req.auth, next);
}

// Middleware de autorización por recurso:acción
// SEC-10: cada rechazo queda en la auditoría. Si el registro falla, la respuesta no espera ni cambia.
const permit = (resource, action) => (req, res, next) => {
  if (req.auth?.isAdmin || req.auth?.grants?.has(`${resource}:${action}`)) return next();
  if (req.auth) {
    Auditoria.create({
      tenant_id: req.auth.tenantId, usuario_id: req.auth.userId, accion: 'acceso', recurso: resource,
      fecha: new Date(), ip_hash: sha(req.ip || ''), resultado: 'denegado',
      detalle: `Falta ${resource}:${action} para ${req.method} ${req.originalUrl.split('?')[0]}`.slice(0, 300)
    }).catch(error => registro.error('auditoria_fallida', { que: 'el rechazo', mensaje: error.message }));
  }
  return res.status(403).json({ error: 'Permiso denegado' });
};

module.exports = { authenticate, permit };
