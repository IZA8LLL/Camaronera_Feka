'use strict';
/* Validador genérico de DTOs con Zod.
   Los datos validados se guardan en req.data. */
// ION-06: los esquemas viven en packages/contratos, compartidos con la web y la app móvil.
const contratos = require('../../../packages/contratos');

function parse(schema, req, res, next) {
  const result = schema.safeParse(req.body);
  if (!result.success) {
    return res.status(400).json({
      error: 'Entrada inválida',
      issues: result.error.issues.map(x => ({
        campo: x.path.join('.'),
        mensaje: x.message
      }))
    });
  }
  req.data = result.data;
  next();
}

// Factory para crear middleware de validación
const validate = (schema) => (req, res, next) => parse(schema, req, res, next);

// oid sigue en config/helpers para el resto del backend.
const { oid: _oid, ...dtos } = contratos;

module.exports = { validate, ...dtos };
