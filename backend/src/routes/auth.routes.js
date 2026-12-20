'use strict';
/* Rutas públicas: Login y Refresh Token.
   Login requiere verificación Turnstile y rate limiting. */
const { Router } = require('express');
const { crearLimitador } = require('../services/limites.service');
const { sha } = require('../config/helpers');
const { checkBot, checkBotNativo } = require('../middlewares/bot.middleware');
const { exigirClienteMovil } = require('../middlewares/cliente.middleware');
const { validate, loginDto } = require('../middlewares/validate.middleware');
const { login, loginNativo, refresh, refreshNativo } = require('../controllers/auth.controller');
const { env } = require('../config/env');

const router = Router();

router.get('/config', (_req, res) => {
  res.json({ turnstile_site_key: env.NODE_ENV === 'production' ? env.TURNSTILE_SITE_KEY : null });
});

// Login, en 15 minutos (SEC-12):
// - 5 intentos por IP y correo;
// - 20 fallidos por IP, sea cual sea el correo: frena probar una contraseña contra muchas cuentas;
// - 10 fallidos por correo, desde cualquier IP: frena atacar una cuenta desde muchas direcciones.
const correoDe = req => sha(String(req.body?.email || '').toLowerCase());
const ESPERA = 'Demasiados intentos de inicio de sesión; espere 15 minutos';
const loginLimit = crearLimitador({ nombre: 'login', ventanaMs: 15 * 60_000, limite: 5,
  clave: req => `${req.ip}:${correoDe(req)}`, mensaje: ESPERA });
const loginLimitIp = crearLimitador({ nombre: 'login-ip', ventanaMs: 15 * 60_000, limite: 20,
  omitirExitosas: true, mensaje: ESPERA });
const loginLimitCuenta = crearLimitador({ nombre: 'login-cuenta', ventanaMs: 15 * 60_000, limite: 10,
  clave: correoDe, omitirExitosas: true, mensaje: ESPERA });

// Verificar origen para refresh
function cookieOrigin(req, res, next) {
  // En desarrollo, permitir cualquier origen
  if (require('../config/env').isDev) return next();
  if (req.get('origin') !== env.APP_ORIGIN) {
    return res.status(403).json({ error: 'Origen inválido' });
  }
  next();
}

// POST /auth/login
router.post('/login', loginLimitIp, loginLimitCuenta, loginLimit, checkBot, validate(loginDto), login);

// POST /auth/refresh
router.post('/refresh', cookieOrigin, refresh);

// ION-01: app nativa. El refresh viaja en el cuerpo y no es una credencial que el navegador envíe solo,
// por eso no hace falta comprobar el origen; sí se limita por IP para frenar a quien pruebe tokens.
const refreshNativoLimit = crearLimitador({ nombre: 'refresh-nativo', ventanaMs: 15 * 60_000, limite: 60 });
router.post('/nativo/login', exigirClienteMovil, loginLimitIp, loginLimitCuenta, loginLimit, checkBotNativo, validate(loginDto), loginNativo);
router.post('/nativo/refresh', exigirClienteMovil, refreshNativoLimit, refreshNativo);

module.exports = router;
