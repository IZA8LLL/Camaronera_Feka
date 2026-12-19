'use strict';
/* SEC-12: límites de peticiones.
   - En producción los contadores viven en MongoDB (colección limites_peticiones, con caducidad), así que
     se comparten entre instancias y sobreviven a un reinicio. En desarrollo y pruebas, en memoria.
     LIMITES_COMPARTIDOS=si|no lo fuerza.
   - Las claves se guardan resumidas con SHA-256: la colección no contiene IP ni correos. */
const mongoose = require('mongoose');
const { rateLimit } = require('express-rate-limit');
const { sha } = require('../config/helpers');
const { env } = require('../config/env');

const COLECCION = 'limites_peticiones';
const compartidos = () => (env.LIMITES_COMPARTIDOS ? env.LIMITES_COMPARTIDOS === 'si' : env.NODE_ENV === 'production');

class AlmacenMongo {
  constructor(prefijo) { this.prefijo = prefijo; this.localKeys = false; }
  init(opciones) { this.ventanaMs = opciones.windowMs; }
  coleccion() { return mongoose.connection.db.collection(COLECCION); }
  id(clave) { return sha(`${this.prefijo}:${clave}`); }

  async increment(clave) {
    const ahora = new Date();
    const vigente = { $gt: ['$reinicio', ahora] };
    // Una sola operación atómica: si la ventana venció (o no existe), empieza de nuevo en 1.
    const doc = await this.coleccion().findOneAndUpdate({ _id: this.id(clave) }, [{ $set: {
      cuenta: { $cond: [vigente, { $add: ['$cuenta', 1] }, 1] },
      reinicio: { $cond: [vigente, '$reinicio', new Date(ahora.getTime() + this.ventanaMs)] }
    } }], { upsert: true, returnDocument: 'after' });
    return { totalHits: doc.cuenta, resetTime: doc.reinicio };
  }

  async decrement(clave) {
    await this.coleccion().updateOne({ _id: this.id(clave), cuenta: { $gt: 0 } }, { $inc: { cuenta: -1 } });
  }

  async resetKey(clave) { await this.coleccion().deleteOne({ _id: this.id(clave) }); }
}

/** Un limitador con respuesta JSON en español. Cada limitador tiene su propio almacén. */
function crearLimitador({ nombre, ventanaMs, limite, clave, omitirExitosas = false, mensaje }) {
  return rateLimit({
    windowMs: ventanaMs,
    limit: limite,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests: omitirExitosas,
    ...(clave ? { keyGenerator: clave } : {}),
    ...(compartidos() ? { store: new AlmacenMongo(nombre) } : {}),
    handler: (req, res, _next, opciones) => res.status(opciones.statusCode).json({
      error: mensaje || 'Demasiadas peticiones; espere un momento e intente de nuevo'
    })
  });
}

module.exports = { crearLimitador, AlmacenMongo, COLECCION };
