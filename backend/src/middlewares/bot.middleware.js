'use strict';
/* Middleware de verificación Cloudflare Turnstile.
   En desarrollo (NODE_ENV=development) se omite la verificación. */
const { env, isDev, hostnamesNativos } = require('../config/env');

/* ION-04: la app nativa también resuelve Turnstile (no se relaja la protección). Su WebView carga desde
   server.hostname de Capacitor, así que Cloudflare informa ese dominio: se acepta solo en /auth/nativo. */
const crearCheckBot = (dominios, { omitir = isDev } = {}) => async function checkBot(req, res, next) {
  // En desarrollo, omitir verificación de Turnstile
  if (omitir) return next();

  try {
    const ua = req.get('user-agent') || '';
    if (ua.length < 8 || /^(curl|wget|python-requests)\b/i.test(ua)) {
      return res.status(403).json({ error: 'Cliente no admitido' });
    }

    const token = req.body?.turnstile_token;
    if (typeof token !== 'string' || token.length > 2048) {
      return res.status(403).json({ error: 'Challenge requerido' });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let result;

    try {
      const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          secret: env.TURNSTILE_SECRET,
          response: token,
          remoteip: req.ip
        }),
        signal: controller.signal
      });
      result = await response.json();
    } finally {
      clearTimeout(timer);
    }

    if (!result.success ||
        !dominios().includes(result.hostname) ||
        result.action !== 'login') {
      return res.status(403).json({ error: 'Challenge inválido' });
    }

    next();
  } catch (e) {
    next(e);
  }
};

const checkBot = crearCheckBot(() => [env.TURNSTILE_HOSTNAME]);
const checkBotNativo = crearCheckBot(() => [env.TURNSTILE_HOSTNAME, ...hostnamesNativos]);

module.exports = { checkBot, checkBotNativo, crearCheckBot };
