'use strict';
/* Plugin tenantScope: aislamiento automático por tenant_id y granja_id.
   Inyecta filtros en find, update, delete, aggregate y save.
   Sin contexto de seguridad, la operación falla. */
const { scopeStore } = require('../config/helpers');

function tenantScope(schema) {
  const contexto = () => {
    const ctx = scopeStore.getStore();
    if (!ctx) throw new Error('Falta contexto de seguridad');
    return ctx;
  };

  // Condiciones del alcance. SEC-03: se añaden con $and, nunca fusionadas con el filtro de la consulta:
  // where() mezclaba { granja_id: <id> } con { granja_id: { $in } } y la restricción se perdía.
  function condiciones(ctx, modelName) {
    const lista = [{ tenant_id: ctx.tenantId }];
    if (!ctx.isAdmin) {
      lista.push({ granja_id: { $in: ctx.granjaIds } });
      if (schema.path('piscina_id')) lista.push({ piscina_id: { $in: ctx.piscinaIds } });
      if (modelName === 'Piscina') lista.push({ _id: { $in: ctx.piscinaIds } });
    }
    return lista;
  }

  // Un documento nuevo debe caer dentro del alcance; tenant_id se completa si falta.
  function exigirDentro(ctx, doc) {
    if (!doc.tenant_id) doc.tenant_id = ctx.tenantId;
    const igual = (a, b) => a != null && b != null && String(a) === String(b);
    if (!igual(doc.tenant_id, ctx.tenantId) ||
        (!ctx.isAdmin && !ctx.granjaIds.some(x => igual(x, doc.granja_id)))) {
      throw new Error('Granja/tenant fuera de alcance');
    }
    if (doc.piscina_id && !ctx.isAdmin && !ctx.piscinaIds.some(x => igual(x, doc.piscina_id))) {
      throw new Error('Piscina fuera de alcance');
    }
  }

  function scopeQuery() {
    const ctx = contexto();
    this.and(condiciones(ctx, this.model.modelName));

    // Proteger campos inmutables en operaciones de actualización
    const update = this.getUpdate?.();
    if (update) {
      const keys = [
        ...Object.keys(update),
        ...Object.keys(update.$set || {}),
        ...Object.keys(update.$unset || {})
      ];
      const protectedFields = [
        'tenant_id', 'granja_id', 'piscina_id',
        'created_at', 'aprobado_por', 'rol_ids', 'saldo_aprobado'
      ];
      if (keys.some(k => protectedFields.includes(k))) {
        throw new Error('Campo protegido');
      }
    }
  }

  // Aplicar scope a todas las operaciones de lectura/escritura
  const ops = [
    'find', 'findOne', 'countDocuments', 'distinct',
    'updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace',
    'deleteOne', 'deleteMany', 'findOneAndDelete'
  ];
  for (const op of ops) {
    schema.pre(op, scopeQuery);
  }

  // Scope para aggregation pipeline
  schema.pre('aggregate', function () {
    const ctx = contexto();
    this.pipeline().unshift({ $match: { $and: condiciones(ctx, this.model().modelName) } });
  });

  // Scope para nuevos documentos
  schema.pre('save', function () { exigirDentro(contexto(), this); });
  schema.pre('insertMany', function (docs) {
    const ctx = contexto();
    for (const doc of [].concat(docs)) exigirDentro(ctx, doc);
  });
  // bulkWrite mezcla altas, cambios y borrados con filtros propios: no se admite en modelos con alcance.
  schema.pre('bulkWrite', function () {
    throw new Error('bulkWrite no está permitido en colecciones con alcance por granja');
  });
}

module.exports = { tenantScope };
