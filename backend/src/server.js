'use strict';
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const mongoose = require('mongoose');
const multer = require('multer');

const { env, isDev } = require('./config/env');
const { connectDB } = require('./config/db');
const { migrarTodo } = require('./db/migrar');
const { sanitize } = require('./middlewares/sanitize.middleware');
const { registro, registrarPeticiones } = require('./config/registro');
const { crearLimitador } = require('./services/limites.service');
const { corsPorOrigen, versionCliente } = require('./middlewares/cliente.middleware');
const authRoutes = require('./routes/auth.routes');
const apiRoutes = require('./routes/api.routes');

// Bootstrap imports
const { Usuario, Rol, Permiso } = require('./models/usuario.model');

const app = express();

// Errores que significan «no hay base», no «la petición está mal».
const ERRORES_DE_CONEXION = /^Mongo(Network|NetworkTimeout|ServerSelection|NotConnected|TopologyClosed|PoolCleared)Error$/;
const baseNoDisponible = err => ERRORES_DE_CONEXION.test(err?.name || '') || mongoose.connection.readyState !== 1;

app.disable('x-powered-by');
app.set('trust proxy', env.TRUST_PROXY_HOPS);

// OPS-02: durante el cierre ordenado no se aceptan conexiones nuevas y /health/ready responde 503.
const estado = { drenando: false };
app.use(registrarPeticiones);
app.use((req, res, next) => {
  if (estado.drenando) res.set('Connection', 'close');
  next();
});

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'none'"]
    }
  },
  hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
  frameguard: { action: 'deny' },
  noSniff: true
}));

// ION-02: la web con cookie y la app nativa sin ella; otro origen no recibe cabeceras CORS.
app.use(corsPorOrigen);

if (!isDev) {
  app.use((req, res, next) => {
    // Los controles de salud llegan por HTTP interno (Docker, el balanceador) y no llevan datos.
    if (req.secure || req.path === '/health' || req.path === '/health/ready') return next();
    return res.redirect(308, `${env.APP_ORIGIN}${req.originalUrl}`);
  });
}

app.use(express.json({ limit: '64kb' }));
app.use(cookieParser());

app.use(sanitize);

app.use(crearLimitador({ nombre: 'ip', ventanaMs: 60_000, limite: env.LIMITE_IP_POR_MINUTO }));

app.use(versionCliente);

app.use('/auth', authRoutes);
// ION-07: la app móvil usa /api/v1; la web, que se despliega con la API, sigue en /api.
app.use('/api/v1', apiRoutes);
app.use('/api/v1', (_req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));
app.use('/api', apiRoutes);

// Vida: el proceso responde. Sirve para reiniciarlo si se cuelga, no para enviarle tráfico.
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected'
  });
});

// Disponibilidad: el balanceador solo debe enviar tráfico si la base contesta (OPS-01).
app.get('/health/ready', async (req, res) => {
  try {
    if (estado.drenando) throw new Error('cerrando');
    if (mongoose.connection.readyState !== 1) throw new Error('sin conexión');
    await mongoose.connection.db.admin().ping();
    res.json({ status: 'ready', timestamp: new Date().toISOString() });
  } catch {
    res.status(503).json({ status: 'unavailable', timestamp: new Date().toISOString() });
  }
});

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(413).json({ error: 'Archivo excede límites' });
  }
  if (err?.status) {
    return res.status(err.status).json({ error: err.message });
  }
  if (err?.code === 121) {
    registro.error('validador_rechazo', { id: req.id, mensaje: err.message });
    return res.status(409).json({ error: 'La base de datos aún no admite este registro; aplique las actualizaciones pendientes' });
  }
  if (err?.code === 11000) {
    return res.status(409).json({ error: 'Ya existe un registro con esos datos' });
  }
  if (err instanceof mongoose.Error.ValidationError || err instanceof mongoose.Error.CastError) {
    return res.status(400).json({ error: 'Documento inválido' });
  }
  if (baseNoDisponible(err)) {
    registro.error('base_no_disponible', { id: req.id, mensaje: err.message });
    res.set('Retry-After', '30');
    return res.status(503).json({ error: 'El servicio no está disponible en este momento; su sesión sigue abierta. Intente de nuevo en unos minutos.' });
  }
  registro.error('fallo_servidor', { id: req.id, mensaje: err?.message, pila: err?.stack?.split('\n').slice(0, 6).join(' | ') });
  // El identificador permite encontrar el error en los registros sin mostrar detalles al usuario.
  res.status(500).json({ error: 'Error interno', id: req.id });
});

async function bootstrap() {
  if (!env.BOOTSTRAP_EMAIL || !env.BOOTSTRAP_PASSWORD) {
    throw new Error('Defina BOOTSTRAP_EMAIL y BOOTSTRAP_PASSWORD');
  }
  // Una base nueva recibe primero sus índices y luego los datos, todos o ninguno (DB-07).
  await connectDB({ revisarEsquema: false });
  if (await Usuario.exists({})) {
    await mongoose.disconnect();
    throw new Error('Bootstrap permitido solo en una base de datos sin usuarios');
  }
  await migrarTodo(mongoose.connection.db, { aplicar: true });

  const tenant = new mongoose.Types.ObjectId();
  const actions = [
    ['granjas', 'leer'], ['piscinas', 'leer'], ['piscinas', 'editar'], ['ciclos', 'crear'], ['muestreos', 'crear'], ['agua', 'crear'],
    ['alimentacion', 'crear'], ['kardex', 'leer'], ['compras', 'leer'],
    ['compras', 'crear'], ['compras', 'aprobar'], ['compras', 'recibir'], ['proveedores', 'crear'], ['adjuntos', 'crear'],
    ['usuarios', 'gestionar']
  ];
  for (const resource of ['siembras', 'planes', 'mortalidad', 'cosechas', 'calidad', 'clientes', 'facturas', 'cuentas', 'nomina']) {
    actions.push([resource, 'leer'], [resource, 'crear']);
  }
  actions.push(['planes', 'aprobar'], ['cosechas', 'ejecutar'], ['calidad', 'aprobar'],
    ['cuentas', 'abonar'], ['nomina', 'aprobar'], ['nomina', 'pagar']);

  let user;
  try {
    await mongoose.connection.transaction(async session => {
      const permissions = await Permiso.insertMany(actions.map(([recurso, accion]) => ({
        tenant_id: tenant, codigo: `${recurso}:${accion}`, recurso, accion, descripcion: `${recurso} ${accion}`
      })), { session });
      const [role] = await Rol.create([{
        tenant_id: tenant, codigo: 'administrador', nombre: 'Administrador',
        permiso_ids: permissions.map(x => x._id), activo: true
      }], { session });
      [user] = await Usuario.create([{
        tenant_id: tenant, email: env.BOOTSTRAP_EMAIL, password_hash: env.BOOTSTRAP_PASSWORD,
        nombre: 'Administrador inicial', activo: true, rol_ids: [role._id], granja_ids: [], piscina_ids: []
      }], { session });
    });
  } catch (error) {
    await mongoose.disconnect();
    throw new Error(`El bootstrap no se completó y no dejó datos: ${error.message}`);
  }

  console.log(`\nBootstrap completado:`);
  console.log(`   Tenant: ${tenant}`);
  console.log(`   Usuario: ${user.email}`);
  console.log(`   Asigne granja_ids y piscina_ids antes de operar.\n`);
  await mongoose.disconnect();
}

/** OPS-02: deja de aceptar conexiones, espera las peticiones en curso (hasta plazoMs) y cierra MongoDB.
    El balanceador ve /health/ready en 503 en cuanto empieza. Repetible: la segunda llamada espera la primera. */
function cerrarOrdenadamente(server, { motivo = 'señal', plazoMs = 25_000 } = {}) {
  if (server.cierre) return server.cierre;
  estado.drenando = true;
  registro.info('apagado', { motivo, plazo_ms: plazoMs });
  server.cierre = new Promise(resolve => {
    const forzar = setTimeout(() => {
      registro.aviso('apagado_forzado', { motivo: 'peticiones sin terminar al vencer el plazo' });
      server.closeAllConnections();
    }, plazoMs);
    forzar.unref();
    server.close(async () => {
      clearTimeout(forzar);
      await mongoose.disconnect().catch(error => registro.error('apagado_mongo', { mensaje: error.message }));
      registro.info('apagado_completo');
      resolve();
    });
    server.closeIdleConnections();
  });
  return server.cierre;
}

async function iniciar() {
  await connectDB();
  const server = app.listen(env.PORT, () => {
    registro.info('arranque', { puerto: env.PORT, entorno: env.NODE_ENV });
    if (isDev) console.log(`\nBy Fekas Corp. — ERP Camaronera\n   API en http://localhost:${env.PORT} (${env.NODE_ENV})\n`);
  });
  server.on('error', err => {
    registro.error('servidor_http', { mensaje: err.code === 'EADDRINUSE' ? `El puerto ${env.PORT} ya está en uso` : err.message });
    process.exit(1);
  });
  for (const senal of ['SIGTERM', 'SIGINT']) {
    process.once(senal, () => cerrarOrdenadamente(server, { motivo: senal }).then(() => process.exit(0)));
  }
  // Un error no controlado deja el proceso en estado dudoso: se registra y se cierra ordenadamente.
  const fatal = (tipo, error) => {
    registro.error(tipo, { mensaje: error?.message || String(error), pila: error?.stack?.split('\n').slice(0, 6).join(' | ') });
    cerrarOrdenadamente(server, { motivo: tipo, plazoMs: 10_000 }).then(() => process.exit(1));
  };
  process.on('unhandledRejection', error => fatal('rechazo_no_controlado', error));
  process.on('uncaughtException', error => fatal('excepcion_no_controlada', error));
  return server;
}

if (require.main === module) {
  if (process.argv[2] === 'bootstrap') {
    bootstrap().catch(e => { console.error(e.message); process.exitCode = 1; });
  } else {
    iniciar().catch(e => { registro.error('arranque_fallido', { mensaje: e.message }); process.exitCode = 1; });
  }
}

module.exports = { app, connectDB, bootstrap, cerrarOrdenadamente, iniciar };
