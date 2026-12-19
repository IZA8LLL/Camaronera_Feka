'use strict';
/* SEC-07: consulta de un dato cifrado (RUC o cuenta bancaria). Exige el permiso <recurso>:revelar
   (o rol administrador) y deja registro en la auditoría antes de responder: si no se puede registrar,
   no se revela. */
const { registro } = require('../config/registro');
const mongoose = require('mongoose');
const { id, oid, sha } = require('../config/helpers');
const { descifrarCampo } = require('../services/crypto.service');
const { Auditoria } = require('../models/auditoria.model');

const RECURSOS = {
  proveedores: { coleccion: 'proveedores', permiso: 'proveedores', campos: { ruc: 'ruc', cuenta: 'cuenta_bancaria' }, granja: false },
  clientes: { coleccion: 'clientes_empacadoras', permiso: 'clientes', campos: { ruc: 'ruc' }, granja: false },
  nomina: { coleccion: 'nomina_empleados_campo', permiso: 'nomina', campos: { cuenta: 'cuenta_bancaria' }, granja: true }
};

const registrar = (req, recurso, recursoId, resultado, detalle) => Auditoria.create({
  tenant_id: req.auth.tenantId, usuario_id: req.auth.userId, accion: 'revelar', recurso, recurso_id: recursoId,
  fecha: new Date(), ip_hash: sha(req.ip || ''), resultado, detalle
});

// GET /api/datos-protegidos/:recurso/:id
async function revelarDato(req, res, next) {
  try {
    const def = RECURSOS[req.params.recurso];
    if (!def || !oid().safeParse(req.params.id).success) return res.status(404).json({ error: 'No encontrado' });
    const recursoId = id(req.params.id);
    if (!req.auth.isAdmin && !req.auth.grants.has(`${def.permiso}:revelar`)) {
      await registrar(req, def.coleccion, recursoId, 'denegado', 'Sin permiso para ver datos cifrados')
        .catch(error => registro.error('auditoria_fallida', { que: 'el rechazo', mensaje: error.message }));
      return res.status(403).json({ error: 'Permiso denegado' });
    }
    const filtro = { _id: recursoId, tenant_id: req.auth.tenantId };
    if (def.granja && !req.auth.isAdmin) filtro.granja_id = { $in: req.auth.granjaIds };
    const doc = await mongoose.connection.db.collection(def.coleccion).findOne(filtro);
    if (!doc) return res.status(404).json({ error: 'No encontrado' });

    const datos = {};
    for (const [campo, salida] of Object.entries(def.campos)) datos[salida] = descifrarCampo(campo, doc, def.coleccion);
    await registrar(req, def.coleccion, recursoId, 'exito', `Consultó ${Object.values(def.campos).join(' y ')}`);
    res.set('Cache-Control', 'no-store').json(datos);
  } catch (e) { next(e); }
}

module.exports = { revelarDato, RECURSOS };
