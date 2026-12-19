'use strict';
/* OPS-02: registro estructurado. Una línea JSON por evento, con el identificador de la petición para
   seguir un incidente de punta a punta. Nunca incluye correos, contraseñas, tokens ni cuerpos. */
const { randomUUID } = require('node:crypto');

const silencioso = process.env.NODE_ENV === 'test' && process.env.REGISTRO_EN_PRUEBAS !== 'si';

function escribir(nivel, evento, datos = {}) {
  if (silencioso && nivel !== 'error') return;
  const linea = JSON.stringify({ fecha: new Date().toISOString(), nivel, evento, ...datos });
  (nivel === 'error' ? process.stderr : process.stdout).write(linea + '\n');
}

const registro = {
  info: (evento, datos) => escribir('info', evento, datos),
  aviso: (evento, datos) => escribir('aviso', evento, datos),
  error: (evento, datos) => escribir('error', evento, datos)
};

// Las rutas se registran sin identificadores, para agrupar y no guardar qué registro se consultó.
const rutaGenerica = url => url.split('?')[0].replace(/[a-f\d]{24}/gi, ':id').slice(0, 200);
const ID_VALIDO = /^[A-Za-z0-9._-]{8,64}$/;

/** Asigna un identificador a cada petición (o respeta el del proxy) y registra cómo terminó. */
function registrarPeticiones(req, res, next) {
  const entrante = req.get('x-request-id');
  req.id = entrante && ID_VALIDO.test(entrante) ? entrante : randomUUID();
  res.set('X-Request-Id', req.id);
  const inicio = process.hrtime.bigint();
  res.on('finish', () => {
    if (req.path === '/health' || req.path === '/health/ready') return;
    const estado = res.statusCode;
    escribir(estado >= 500 ? 'error' : 'info', 'peticion', {
      id: req.id, metodo: req.method, ruta: rutaGenerica(req.originalUrl), estado,
      ms: Math.round(Number(process.hrtime.bigint() - inicio) / 1e5) / 10,
      ...(req.auth?.tenantId ? { tenant: String(req.auth.tenantId) } : {})
    });
  });
  next();
}

module.exports = { registro, registrarPeticiones, rutaGenerica };
