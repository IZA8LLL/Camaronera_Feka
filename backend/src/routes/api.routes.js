'use strict';
/* Rutas protegidas por JWT y permisos RBAC.
   Todas pasan por authenticate + operationLimit. */
const { Router } = require('express');
const { crearLimitador } = require('../services/limites.service');
const { authenticate, permit } = require('../middlewares/auth.middleware');
const {
  validate, sampleDto, waterDto, feedDto, cycleDto, providerDto, orderDto, orderStateDto, receptionDto,
  passwordDto, passwordResetDto, userCreateDto, userUpdateDto
} = require('../middlewares/validate.middleware');
const { listarPiscinas } = require('../controllers/piscina.controller');
const { obtenerMapa, piscinasCercanas, guardarTrazado, borrarTrazado, trazarPendientes } = require('../controllers/mapa.controller');
const { trazadoDto, trazadoAutomaticoDto } = require('../modules/mapa.specs');
const {
  crearMuestreo,
  crearParametrosAgua,
  crearAlimentacion,
  listarKardex,
  listarLotes,
  listarGranjas,
  obtenerSiguienteCiclo,
  crearCiclo
} = require('../controllers/operacion.controller');
const { listarOrdenes, listarProveedores, crearProveedor, crearOrden, opcionesOrden, cambiarEstadoOrden, recibirOrden } = require('../controllers/compras.controller');
const { logout, cambiarContrasena } = require('../controllers/auth.controller');
const { revelarDato } = require('../controllers/protegidos.controller');
const { listarUsuarios, opcionesUsuarios, crearUsuario, actualizarUsuario, restablecerContrasena } = require('../controllers/usuarios.controller');
const { specs, executeHarvestDto, decisionDto, planStateDto, payrollStateDto, paymentDto } = require('../modules/extended.specs');
const { listModule, createModule, optionsModule, setPlanState, executeHarvest, decideQuality, payAccount, listPayments, setPayrollState } = require('../controllers/extended.controller');

const router = Router();

// Rate limiting para operaciones: 60 por minuto por usuario
const operationLimit = crearLimitador({
  nombre: 'operaciones', ventanaMs: 60_000, limite: 60,
  clave: req => req.auth?.userId?.toString() || req.ip
});

// Todas las rutas /api requieren autenticación
router.use(authenticate, operationLimit);

router.get('/me', (req, res) => {
  res.json({
    id: String(req.auth.userId),
    granja_ids: req.auth.granjaIds.map(String),
    piscina_ids: req.auth.piscinaIds.map(String),
    permisos: [...req.auth.grants],
    isAdmin: req.auth.isAdmin
  });
});

router.get('/granjas', permit('granjas', 'leer'), listarGranjas);

router.get('/piscinas', permit('piscinas', 'leer'), listarPiscinas);

// Geolocalización de piscinas
router.get('/mapa', permit('piscinas', 'leer'), obtenerMapa);
router.get('/mapa/cercanas', permit('piscinas', 'leer'), piscinasCercanas);
router.post('/mapa/trazado-automatico', permit('piscinas', 'editar'), validate(trazadoAutomaticoDto), trazarPendientes);
router.put('/piscinas/:id/trazado', permit('piscinas', 'editar'), validate(trazadoDto), guardarTrazado);
router.delete('/piscinas/:id/trazado', permit('piscinas', 'editar'), borrarTrazado);

router.get('/ciclos/siguiente', permit('piscinas', 'leer'), obtenerSiguienteCiclo);
router.post('/ciclos', permit('ciclos', 'crear'), validate(cycleDto), crearCiclo);

router.post('/muestreos', permit('muestreos', 'crear'), validate(sampleDto), crearMuestreo);

router.post('/parametros-agua', permit('agua', 'crear'), validate(waterDto), crearParametrosAgua);

router.post('/alimentacion', permit('alimentacion', 'crear'), validate(feedDto), crearAlimentacion);

router.get('/lotes', (req, res, next) => {
  if (req.auth?.isAdmin || req.auth?.grants?.has('alimentacion:crear') || req.auth?.grants?.has('kardex:leer')) return next();
  return res.status(403).json({ error: 'Permiso denegado' });
}, listarLotes);

router.get('/kardex', permit('kardex', 'leer'), listarKardex);

router.get('/ordenes', permit('compras', 'leer'), listarOrdenes);
router.get('/ordenes-compra', permit('compras', 'leer'), listarOrdenes);
router.post('/ordenes', permit('compras', 'crear'), validate(orderDto), crearOrden);
router.post('/ordenes-compra', permit('compras', 'crear'), validate(orderDto), crearOrden);
router.get('/ordenes/opciones', permit('compras', 'crear'), opcionesOrden);
router.patch('/ordenes/:id/estado', permit('compras', 'aprobar'), validate(orderStateDto), cambiarEstadoOrden);
router.post('/ordenes/:id/recepcion', permit('compras', 'recibir'), validate(receptionDto), recibirOrden);

// SEC-07: ver un RUC o una cuenta bancaria exige <recurso>:revelar y queda en la auditoría.
router.get('/datos-protegidos/:recurso/:id', revelarDato);

router.get('/proveedores', (req, res, next) => {
  if (req.auth?.isAdmin || req.auth?.grants?.has('compras:leer') || req.auth?.grants?.has('proveedores:leer')) return next();
  return res.status(403).json({ error: 'Permiso denegado' });
}, listarProveedores);
router.post('/proveedores', permit('proveedores', 'crear'), validate(providerDto), crearProveedor);

// Cuenta propia: cinco intentos cada 15 minutos para que no sirva para adivinar la contraseña actual.
const passwordLimit = crearLimitador({
  nombre: 'contrasena', ventanaMs: 15 * 60_000, limite: 5, clave: req => req.auth.userId.toString(),
  mensaje: 'Demasiados intentos de cambio de contraseña; espere 15 minutos'
});
router.post('/cuenta/contrasena', passwordLimit, validate(passwordDto), cambiarContrasena);
router.post('/logout', logout);

router.get('/usuarios', permit('usuarios', 'gestionar'), listarUsuarios);
router.get('/usuarios/opciones', permit('usuarios', 'gestionar'), opcionesUsuarios);
router.post('/usuarios', permit('usuarios', 'gestionar'), validate(userCreateDto), crearUsuario);
router.patch('/usuarios/:id', permit('usuarios', 'gestionar'), validate(userUpdateDto), actualizarUsuario);
router.post('/usuarios/:id/contrasena', permit('usuarios', 'gestionar'), validate(passwordResetDto), restablecerContrasena);

for (const [path, spec] of Object.entries(specs)) {
  router.get(`/${path}`, permit(spec.permission, 'leer'), listModule(path));
  router.get(`/${path}/opciones`, permit(spec.permission, 'crear'), optionsModule(path));
  router.post(`/${path}`, permit(spec.permission, 'crear'), validate(spec.schema), createModule(path));
}
router.patch('/planes-alimentacion/:id/estado', permit('planes', 'aprobar'), validate(planStateDto), setPlanState);
router.patch('/cosechas/:id/ejecutar', permit('cosechas', 'ejecutar'), validate(executeHarvestDto), executeHarvest);
router.patch('/calidad-cosecha/:id/decision', permit('calidad', 'aprobar'), validate(decisionDto), decideQuality);
router.patch('/cuentas/:id/abonar', permit('cuentas', 'abonar'), validate(paymentDto), payAccount);
router.get('/cuentas/:id/pagos', permit('cuentas', 'leer'), listPayments);
router.patch('/nomina/:id/estado', (req, res, next) => {
  const permission = req.body?.estado === 'pagada' ? 'pagar' : 'aprobar';
  return permit('nomina', permission)(req, res, next);
}, validate(payrollStateDto), setPayrollState);

module.exports = router;
