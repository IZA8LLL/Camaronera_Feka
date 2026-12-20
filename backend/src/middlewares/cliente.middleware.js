'use strict';
/* Clientes de la API: la web (APP_ORIGIN, con cookie) y la app nativa (ORIGENES_NATIVOS, sin cookie).
   ION-02: CORS por origen exacto. ION-07: versión mínima de la app móvil. */
const cors = require('cors');
const { env, origenesNativos } = require('../config/env');

const COMUNES = {
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Cliente'],
  maxAge: 600
};

/** Devuelve el origen de la lista que coincide, nunca el texto recibido. */
function opcionesCors(origen) {
  if (origen === env.APP_ORIGIN) return { ...COMUNES, origin: env.APP_ORIGIN, credentials: true };
  const nativo = origenesNativos.find(permitido => permitido === origen);
  // La app nativa no usa cookies: sin credentials, el WebView no las envía ni las acepta.
  if (nativo) return { ...COMUNES, origin: nativo, credentials: false };
  return { origin: false };
}

const corsPorOrigen = cors((req, callback) => callback(null, opcionesCors(req.get('origin'))));

// X-Cliente: movil/1.4.2. Sin cabecera es la web, que se despliega junto con la API.
const CABECERA = /^movil\/(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
const menor = (a, b) => {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
};

function versionCliente(req, res, next) {
  const cabecera = req.get('x-cliente');
  if (!cabecera) return next();
  const m = CABECERA.exec(cabecera);
  if (!m) return res.status(400).json({ error: 'Cabecera X-Cliente inválida' });
  const version = m.slice(1).map(Number);
  req.cliente = { tipo: 'movil', version: version.join('.') };
  if (env.VERSION_MINIMA_MOVIL && menor(version, env.VERSION_MINIMA_MOVIL.split('.').map(Number))) {
    return res.status(426).json({
      error: 'Esta versión de la aplicación ya no es compatible; actualícela desde la tienda',
      version_minima: env.VERSION_MINIMA_MOVIL
    });
  }
  next();
}

/** Las rutas nativas exigen la cabecera: así la versión mínima se aplica siempre a la app. */
function exigirClienteMovil(req, res, next) {
  if (req.cliente?.tipo !== 'movil') return res.status(400).json({ error: 'Falta la cabecera X-Cliente' });
  next();
}

module.exports = { corsPorOrigen, opcionesCors, versionCliente, exigirClienteMovil };
