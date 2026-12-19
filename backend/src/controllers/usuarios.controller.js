'use strict';
/* Gestión de cuentas: alta, baja, asignación de roles y granjas, y contraseña temporal.
   Todo queda auditado. Reglas contra la escalada de privilegios:
   - solo un administrador asigna el rol administrador o modifica a otro administrador;
   - quien no es administrador solo asigna granjas que él mismo tiene;
   - nadie cambia su propio acceso desde aquí (evita quedarse fuera o subirse de rol). */
const mongoose = require('mongoose');
const { id, oid, safeText } = require('../config/helpers');
const { Usuario, Sesion, hashContrasena } = require('../models/usuario.model');
const { enTransaccion, responder, fallo } = require('../services/transaccion.service');

const coleccion = nombre => mongoose.connection.db.collection(nombre);
const ids = valores => [...new Set(valores)].map(x => id(x));
const contiene = (lista, valor) => lista.some(x => x.equals(valor));

function objetivo(req) {
  if (!oid().safeParse(req.params.id).success) throw fallo(400, 'Identificador inválido');
  return id(req.params.id);
}

/** Usuarios que este gestor puede ver: todos si es administrador; si no, los que comparten alguna granja. */
const alcance = auth => ({ tenant_id: auth.tenantId, ...(auth.isAdmin ? {} : { granja_ids: { $in: auth.granjaIds } }) });

async function rolesDe(tenantId, rolIds, session) {
  const roles = await coleccion('roles').find(
    { tenant_id: tenantId, _id: { $in: rolIds }, activo: true }, { session, projection: { codigo: 1 } }
  ).toArray();
  if (roles.length !== rolIds.length) throw fallo(400, 'Algún rol no existe o está inactivo');
  return roles;
}

/** Comprueba roles, granjas y piscinas pedidas contra lo que el gestor puede conceder. */
async function validarAsignacion(req, { rol_ids, granja_ids, piscina_ids }, session) {
  const salida = {};
  if (rol_ids) {
    salida.rol_ids = ids(rol_ids);
    const roles = await rolesDe(req.auth.tenantId, salida.rol_ids, session);
    if (!req.auth.isAdmin && roles.some(rol => rol.codigo === 'administrador')) {
      throw fallo(403, 'Solo un administrador puede asignar el rol administrador');
    }
  }
  if (granja_ids) {
    salida.granja_ids = ids(granja_ids);
    if (!req.auth.isAdmin && salida.granja_ids.some(g => !contiene(req.auth.granjaIds, g))) {
      throw fallo(403, 'Solo puede asignar granjas que usted tiene asignadas');
    }
    const existentes = await coleccion('granjas_camaroneras').countDocuments(
      { tenant_id: req.auth.tenantId, _id: { $in: salida.granja_ids } }, { session }
    );
    if (existentes !== salida.granja_ids.length) throw fallo(400, 'Alguna granja no existe');
  }
  if (piscina_ids) {
    salida.piscina_ids = ids(piscina_ids);
    const validas = await coleccion('piscinas_estanques').countDocuments(
      { tenant_id: req.auth.tenantId, _id: { $in: salida.piscina_ids }, granja_id: { $in: salida.granja_ids || [] } }, { session }
    );
    if (validas !== salida.piscina_ids.length) throw fallo(400, 'Cada piscina debe pertenecer a una de las granjas asignadas');
  }
  return salida;
}

async function esAdministrador(usuario, session) {
  if (!usuario.rol_ids?.length) return false;
  return !!await coleccion('roles').findOne(
    { tenant_id: usuario.tenant_id, _id: { $in: usuario.rol_ids }, codigo: 'administrador' }, { session, projection: { _id: 1 } }
  );
}

async function cargarObjetivo(req, session) {
  const usuario = await coleccion('usuarios').findOne({ ...alcance(req.auth), _id: objetivo(req) }, { session });
  if (!usuario) throw fallo(404, 'Usuario inexistente o fuera de su alcance');
  if (!req.auth.isAdmin && await esAdministrador(usuario, session)) {
    throw fallo(403, 'Solo un administrador puede modificar a otro administrador');
  }
  return usuario;
}

const revocarSesiones = (usuario, motivo, session) => Sesion.updateMany(
  { tenant_id: usuario.tenant_id, usuario_id: usuario._id, revocada: false },
  { $set: { revocada: true, revocada_at: new Date(), revocada_motivo: motivo } }, { session }
);

// GET /api/usuarios
async function listarUsuarios(req, res, next) {
  try {
    const filas = await coleccion('usuarios').find(alcance(req.auth), {
      projection: { nombre: 1, email: 1, activo: 1, rol_ids: 1, granja_ids: 1, piscina_ids: 1, ultimo_acceso: 1 }
    }).sort({ nombre: 1 }).limit(500).toArray();
    res.json(filas.map(x => ({
      id: String(x._id), nombre: x.nombre, email: x.email, activo: !!x.activo,
      rol_ids: (x.rol_ids || []).map(String), granja_ids: (x.granja_ids || []).map(String),
      piscina_ids: (x.piscina_ids || []).map(String), ultimo_acceso: x.ultimo_acceso || null,
      propio: x._id.equals(req.auth.userId)
    })));
  } catch (e) { next(e); }
}

// GET /api/usuarios/opciones
async function opcionesUsuarios(req, res, next) {
  try {
    const t = { tenant_id: req.auth.tenantId };
    const granjas = req.auth.isAdmin ? {} : { _id: { $in: req.auth.granjaIds } };
    const [roles, g, p] = await Promise.all([
      coleccion('roles').find({ ...t, activo: true }, { projection: { codigo: 1, nombre: 1 } }).sort({ nombre: 1 }).toArray(),
      coleccion('granjas_camaroneras').find({ ...t, ...granjas }, { projection: { nombre: 1 } }).sort({ nombre: 1 }).toArray(),
      coleccion('piscinas_estanques').find({ ...t, ...(req.auth.isAdmin ? {} : { granja_id: { $in: req.auth.granjaIds } }) },
        { projection: { codigo: 1, granja_id: 1 } }).sort({ codigo: 1 }).limit(2000).toArray()
    ]);
    res.json({
      roles: roles.filter(r => req.auth.isAdmin || r.codigo !== 'administrador')
        .map(r => ({ id: String(r._id), codigo: r.codigo, nombre: r.nombre || r.codigo })),
      granjas: g.map(x => ({ id: String(x._id), nombre: x.nombre })),
      piscinas: p.map(x => ({ id: String(x._id), codigo: x.codigo, granja_id: String(x.granja_id) }))
    });
  } catch (e) { next(e); }
}

// POST /api/usuarios
async function crearUsuario(req, res, next) {
  try {
    const d = req.data;
    const email = d.email.toLowerCase();
    responder(res, await enTransaccion(req, async session => {
      const asignacion = await validarAsignacion(req, d, session);
      // El correo identifica a la persona en todo el sistema, no solo en esta empresa (SEC-05).
      if (await Usuario.exists({ email }).session(session)) {
        throw fallo(409, 'Ya existe un usuario con ese correo');
      }
      const [usuario] = await Usuario.create([{
        tenant_id: req.auth.tenantId, email, nombre: safeText(d.nombre), password_hash: d.contrasena, activo: true,
        rol_ids: asignacion.rol_ids, granja_ids: asignacion.granja_ids, piscina_ids: asignacion.piscina_ids
      }], { session });
      return {
        status: 201,
        cuerpo: { id: String(usuario._id) },
        auditoria: { accion: 'crear', recurso: 'usuarios', recursoId: usuario._id,
          detalle: `${asignacion.rol_ids.length} roles, ${asignacion.granja_ids.length} granjas` }
      };
    }));
  } catch (e) {
    if (e?.code === 11000) return res.status(409).json({ error: 'Ya existe un usuario con ese correo' });
    next(e);
  }
}

// PATCH /api/usuarios/:id  { nombre?, activo?, rol_ids?, granja_ids?, piscina_ids? }
async function actualizarUsuario(req, res, next) {
  try {
    const d = req.data;
    if (objetivo(req).equals(req.auth.userId) && ['activo', 'rol_ids', 'granja_ids', 'piscina_ids'].some(k => k in d)) {
      throw fallo(403, 'No puede cambiar su propio acceso; pídalo a otro administrador');
    }
    responder(res, await enTransaccion(req, async session => {
      const usuario = await cargarObjetivo(req, session);
      // Las piscinas se validan contra las granjas que quedarán asignadas.
      const granjas = d.granja_ids ?? (d.piscina_ids ? (usuario.granja_ids || []).map(String) : undefined);
      const asignacion = await validarAsignacion(req, { ...d, granja_ids: granjas }, session);
      if (!d.granja_ids) delete asignacion.granja_ids;
      // Al cambiar las granjas sin indicar piscinas, se conservan solo las de las granjas que quedan.
      if (d.granja_ids && !d.piscina_ids) {
        const quedan = await coleccion('piscinas_estanques').find(
          { tenant_id: req.auth.tenantId, _id: { $in: usuario.piscina_ids || [] }, granja_id: { $in: asignacion.granja_ids } },
          { session, projection: { _id: 1 } }
        ).toArray();
        asignacion.piscina_ids = quedan.map(x => x._id);
      }
      const cambios = { ...asignacion, ...(d.nombre ? { nombre: safeText(d.nombre) } : {}),
        ...('activo' in d ? { activo: d.activo } : {}), updated_at: new Date() };
      await coleccion('usuarios').updateOne({ _id: usuario._id, tenant_id: req.auth.tenantId }, { $set: cambios }, { session });
      const cerradas = d.activo === false ? (await revocarSesiones(usuario, 'usuario_desactivado', session)).modifiedCount : 0;
      return {
        cuerpo: { id: String(usuario._id), sesiones_cerradas: cerradas },
        auditoria: { accion: d.activo === false ? 'desactivar' : d.activo === true ? 'activar' : 'actualizar',
          recurso: 'usuarios', recursoId: usuario._id,
          detalle: Object.keys(cambios).filter(k => k !== 'updated_at').join(', ') }
      };
    }));
  } catch (e) { next(e); }
}

// POST /api/usuarios/:id/contrasena  { nueva }: contraseña temporal fijada por un gestor.
async function restablecerContrasena(req, res, next) {
  try {
    if (objetivo(req).equals(req.auth.userId)) throw fallo(400, 'Para su propia cuenta use «Cambiar contraseña»');
    const hash = await hashContrasena(req.data.nueva);
    responder(res, await enTransaccion(req, async session => {
      const usuario = await cargarObjetivo(req, session);
      await coleccion('usuarios').updateOne({ _id: usuario._id, tenant_id: req.auth.tenantId },
        { $set: { password_hash: hash, contrasena_cambiada_at: new Date(), updated_at: new Date() } }, { session });
      const { modifiedCount } = await revocarSesiones(usuario, 'contrasena_restablecida', session);
      return {
        cuerpo: { id: String(usuario._id), sesiones_cerradas: modifiedCount },
        auditoria: { accion: 'restablecer_contrasena', recurso: 'usuarios', recursoId: usuario._id,
          detalle: `${modifiedCount} sesiones cerradas` }
      };
    }));
  } catch (e) { next(e); }
}

module.exports = { listarUsuarios, opcionesUsuarios, crearUsuario, actualizarUsuario, restablecerContrasena };
