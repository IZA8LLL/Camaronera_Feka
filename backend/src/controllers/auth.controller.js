'use strict';
/* Controlador de autenticación: Login, Refresh Token y Logout.
   Login verifica Argon2id y crea sesión con token par (access + refresh).
   Refresh rota atómicamente el refresh token y JTI. */
const { registro } = require('../config/registro');
const jwt = require('jsonwebtoken');
const argon2 = require('argon2');
const { randomBytes, randomUUID } = require('node:crypto');
const { env } = require('../config/env');
const { id, sha } = require('../config/helpers');
const { Usuario, Sesion, hashContrasena } = require('../models/usuario.model');
const { Auditoria } = require('../models/auditoria.model');

const cookieOptions = {
  httpOnly: true,
  secure: !require('../config/env').isDev,
  sameSite: 'strict',
  path: '/auth',
  maxAge: 7 * 24 * 60 * 60 * 1000  // 7 días
};

function createAccess(user, sessionId, jti) {
  return jwt.sign(
    { sub: String(user._id), tenant_id: String(user.tenant_id), sid: String(sessionId), jti },
    env.JWT_SECRET,
    { algorithm: 'HS256', audience: 'by-fekas-erp', issuer: 'by-fekas-corp', expiresIn: '15m' }
  );
}

// Dos pestañas o una red móvil que repite la petición pueden presentar el token recién rotado.
const GRACIA_REFRESH_MS = 30_000;
// Pasado este plazo desde el login hay que volver a identificarse, aunque la sesión se use a diario.
const SESION_MAXIMA_MS = 30 * 24 * 3600 * 1000;

/** Registra eventos de acceso; si la auditoría falla, la operación sigue y queda el aviso en el log. */
async function auditarAcceso(req, { tenantId, userId, accion, resultado = 'exito', detalle }) {
  try {
    await Auditoria.create({
      tenant_id: tenantId, usuario_id: userId, accion, recurso: 'sesiones_activas', recurso_id: userId,
      fecha: new Date(), ip_hash: sha(req.ip || ''), resultado, ...(detalle ? { detalle } : {})
    });
  } catch (error) { registro.error('auditoria_fallida', { que: 'el acceso', mensaje: error.message }); }
}

const inicioDe = session => (session.created_at || session._id.getTimestamp()).getTime();

function tokenPair() {
  return {
    refresh: randomBytes(32).toString('base64url'),
    jti: randomUUID()
  };
}

// SEC-04: sin usuario se verifica igual contra un hash con los mismos parámetros, para que el tiempo
// de respuesta no revele si el correo existe.
let hashFicticio;
const verificarFicticio = async password => {
  hashFicticio ??= hashContrasena(randomBytes(32).toString('hex'));
  await argon2.verify(await hashFicticio, password).catch(() => false);
  return false;
};

// POST /auth/login
async function login(req, res, next) {
  try {
    const { tenant_id, email, password } = req.data;
    const filter = { email: email.toLowerCase(), activo: true };
    if (tenant_id) filter.tenant_id = id(tenant_id);

    // SEC-05: el correo es único en todo el sistema (índice uniq_usuario_email_global). Si una base
    // antigua aún tiene el mismo correo en dos empresas, entra quien tenga la contraseña correcta.
    const candidatos = await Usuario.find(filter).select('+password_hash').limit(5);
    let user = null;
    // secuencial: se detiene en el primer candidato con la contraseña correcta (como mucho 5).
    for (const candidato of candidatos) {
      if (await argon2.verify(candidato.password_hash, password)) { user = candidato; break; }
    }
    if (!candidatos.length) await verificarFicticio(password);

    if (!user) {
      await Promise.all(candidatos.map(candidato =>
        auditarAcceso(req, { tenantId: candidato.tenant_id, userId: candidato._id, accion: 'login', resultado: 'denegado' })));
      return res.status(401).json({ error: 'Credenciales inválidas' });
    }

    const { refresh, jti } = tokenPair();
    const session = await Sesion.create({
      tenant_id: user.tenant_id,
      usuario_id: user._id,
      jti_hash: sha(jti),
      refresh_hash: sha(refresh),
      expires_at: new Date(Date.now() + cookieOptions.maxAge),
      revocada: false,
      ip_hash: sha(req.ip || ''),
      user_agent: (req.get('user-agent') || '').slice(0, 250)
    });

    // Actualizar último acceso
    await Usuario.updateOne({ _id: user._id }, { $set: { ultimo_acceso: new Date() } });
    await auditarAcceso(req, { tenantId: user.tenant_id, userId: user._id, accion: 'login' });

    res.cookie('refresh_token', `${session._id}.${refresh}`, cookieOptions);
    res.json({
      access_token: createAccess(user, session._id, jti),
      token_type: 'Bearer',
      expires_in: 900,
      user: {
        id: String(user._id),
        nombre: user.nombre,
        email: user.email,
        tenant_id: String(user.tenant_id)
      }
    });
  } catch (e) { next(e); }
}

// POST /auth/refresh
async function refresh(req, res, next) {
  try {
    const match = /^([a-f\d]{24})\.([A-Za-z0-9_-]{43})$/.exec(req.cookies?.refresh_token || '');
    if (!match) return res.status(401).json({ error: 'Sesión inválida' });

    const oldHash = sha(match[2]);
    const userSession = await Sesion.findOne({ _id: id(match[1]), revocada: false, expires_at: { $gt: new Date() } });
    if (!userSession) return res.status(401).json({ error: 'Sesión inválida' });

    if (userSession.refresh_hash !== oldHash) {
      // Un token ya rotado que vuelve pasada la ventana de gracia indica que alguien lo copió: se cierra la sesión.
      const reutilizado = userSession.refresh_anterior_hash === oldHash &&
        Date.now() - (userSession.rotada_en?.getTime() || 0) > GRACIA_REFRESH_MS;
      if (reutilizado) {
        await Sesion.updateOne({ _id: userSession._id },
          { $set: { revocada: true, revocada_at: new Date(), revocada_motivo: 'refresh_reutilizado' } });
        await auditarAcceso(req, { tenantId: userSession.tenant_id, userId: userSession.usuario_id,
          accion: 'refresh', resultado: 'denegado', detalle: 'Token de renovación reutilizado; sesión revocada' });
      }
      return res.status(401).json({ error: 'Sesión inválida' });
    }
    const limite = inicioDe(userSession) + SESION_MAXIMA_MS;
    if (Date.now() >= limite) {
      await Sesion.updateOne({ _id: userSession._id },
        { $set: { revocada: true, revocada_at: new Date(), revocada_motivo: 'duracion_maxima' } });
      return res.status(401).json({ error: 'Sesión vencida; vuelva a iniciar sesión' });
    }

    const user = await Usuario.findOne({
      _id: userSession.usuario_id,
      tenant_id: userSession.tenant_id,
      activo: true
    });
    if (!user) return res.status(401).json({ error: 'Sesión inválida' });

    const { refresh: newRefresh, jti } = tokenPair();
    const session = await Sesion.findOneAndUpdate(
      { _id: userSession._id, refresh_hash: oldHash, revocada: false },
      {
        $set: {
          refresh_hash: sha(newRefresh),
          refresh_anterior_hash: oldHash,
          jti_hash: sha(jti),
          rotada_en: new Date(),
          expires_at: new Date(Math.min(Date.now() + cookieOptions.maxAge, limite))
        }
      },
      { returnDocument: 'after' }
    );

    if (!session) return res.status(401).json({ error: 'Sesión reutilizada' });

    res.cookie('refresh_token', `${session._id}.${newRefresh}`, { ...cookieOptions, maxAge: Math.min(cookieOptions.maxAge, limite - Date.now()) });
    res.json({
      access_token: createAccess(user, session._id, jti),
      token_type: 'Bearer',
      expires_in: 900,
      user: {
        id: String(user._id),
        nombre: user.nombre,
        email: user.email,
        tenant_id: String(user.tenant_id)
      }
    });
  } catch (e) { next(e); }
}

// POST /api/cuenta/contrasena  { actual, nueva }: cambia la propia contraseña y cierra las demás sesiones.
async function cambiarContrasena(req, res, next) {
  try {
    const { actual, nueva } = req.data;
    const user = await Usuario.findOne({ _id: req.auth.userId, tenant_id: req.auth.tenantId, activo: true }).select('+password_hash');
    if (!user || !(await argon2.verify(user.password_hash, actual))) {
      await auditarAcceso(req, { tenantId: req.auth.tenantId, userId: req.auth.userId, accion: 'cambiar_contrasena', resultado: 'denegado' });
      return res.status(403).json({ error: 'La contraseña actual no es correcta' });
    }
    if (await argon2.verify(user.password_hash, nueva)) {
      return res.status(400).json({ error: 'La nueva contraseña debe ser distinta de la actual' });
    }
    // updateOne y no save(): un usuario cargado desde la base puede no cumplir el esquema completo.
    await Usuario.updateOne({ _id: user._id, tenant_id: user.tenant_id },
      { $set: { password_hash: await hashContrasena(nueva), contrasena_cambiada_at: new Date() } });
    const { modifiedCount } = await Sesion.updateMany(
      { usuario_id: user._id, tenant_id: user.tenant_id, revocada: false, _id: { $ne: req.auth.sessionId } },
      { $set: { revocada: true, revocada_at: new Date(), revocada_motivo: 'cambio_contrasena' } }
    );
    await auditarAcceso(req, { tenantId: user.tenant_id, userId: user._id, accion: 'cambiar_contrasena',
      detalle: `${modifiedCount} sesiones cerradas` });
    res.json({ sesiones_cerradas: modifiedCount });
  } catch (e) { next(e); }
}

// POST /api/logout
async function logout(req, res, next) {
  try {
    await Sesion.updateOne(
      { _id: req.auth.sessionId, tenant_id: req.auth.tenantId, usuario_id: req.auth.userId },
      { $set: { revocada: true, revocada_at: new Date(), revocada_motivo: 'logout' } }
    );
    await auditarAcceso(req, { tenantId: req.auth.tenantId, userId: req.auth.userId, accion: 'logout' });

    res.clearCookie('refresh_token', {
      path: '/auth', httpOnly: true,
      secure: !require('../config/env').isDev,
      sameSite: 'strict'
    });
    res.status(204).end();
  } catch (e) { next(e); }
}

module.exports = { login, refresh, logout, cambiarContrasena, cookieOptions, auditarAcceso, SESION_MAXIMA_MS };
