'use strict';
/* Validador genérico de DTOs con Zod.
   Los datos validados se guardan en req.data. */
const { z } = require('zod');
const { oid } = require('../config/helpers');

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

const loginDto = z.object({
  tenant_id: oid().optional(),
  email: z.string().email().max(254),
  password: z.string().min(1).max(1024),
  turnstile_token: z.string().min(1).optional()
}).strict();

const sampleDto = z.object({
  granja_id: oid(),
  piscina_id: oid(),
  ciclo_id: oid(),
  fecha: z.string().datetime(),
  peso_promedio_g: z.number().gt(0).max(100),
  talla_promedio_cm: z.number().gt(0).max(50),
  muestra_individuos: z.number().int().min(1).max(10000),
  biomasa_estimada_kg: z.number().min(0).max(1e8),
  observacion: z.string().max(1000).optional()
}).strict();

const waterDto = z.object({
  granja_id: oid(),
  piscina_id: oid(),
  ciclo_id: oid(),
  fecha: z.string().datetime(),
  oxigeno_mg_l: z.number().gt(0).max(30),
  salinidad_ppt: z.number().min(0).max(60),
  ph: z.number().min(0).max(14),
  temperatura_c: z.number().min(0).max(45),
  amonio_mg_l: z.number().min(0).max(50)
}).strict();

const feedDto = z.object({
  granja_id: oid(),
  piscina_id: oid(),
  ciclo_id: oid(),
  lote_id: oid(),
  fecha: z.string().datetime(),
  cantidad_kg: z.number().gt(0).max(100000),
  fca: z.number().min(0).max(20).optional(),
  biomasa_kg: z.number().min(0).max(1e8).optional(),
  observacion: z.string().max(1000).optional()
}).strict();

const cycleDto = z.object({
  granja_id: oid(),
  piscina_id: oid(),
  fecha_inicio: z.string().datetime()
}).strict();

const providerDto = z.object({
  codigo: z.string().min(1).max(40),
  nombre: z.string().min(1).max(160),
  ruc: z.string().regex(/^\d{10,13}$/),
  cuenta_bancaria: z.string().min(8).max(40),
  contacto: z.string().max(160).optional()
}).strict();

const milli = z.number().gt(0).max(1e8).refine(
  n => Number.isSafeInteger(Math.round(n * 1000)) && Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6
);

const cents = z.number().min(0).max(1e8).refine(
  n => Number.isSafeInteger(Math.round(n * 100)) && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6
);

const orderDto = z.object({
  granja_id: oid(),
  proveedor_id: oid(),
  bodega_id: oid(),
  numero: z.string().min(1).max(40),
  lineas: z.array(z.object({
    producto_id: oid(),
    cantidad: milli,
    precio_unitario: cents
  }).strict()).min(1).max(100)
}).strict();

const orderStateDto = z.object({ estado: z.enum(['aprobada', 'cancelada']) }).strict();

// Un lote por línea de la orden, en el mismo orden.
const receptionDto = z.object({
  lotes: z.array(z.object({
    codigo_lote: z.string().trim().min(1).max(60),
    vence_at: z.string().datetime().optional()
  }).strict()).min(1).max(100)
}).strict();

// El modelo no vuelve a cifrar un texto que ya parece un hash Argon2: no se admite como contraseña.
const contrasena = z.string().min(14, 'Use al menos 14 caracteres').max(256)
  .refine(x => !x.startsWith('$argon2'), 'Contraseña no admitida');

const passwordDto = z.object({ actual: z.string().min(1).max(1024), nueva: contrasena }).strict();
const passwordResetDto = z.object({ nueva: contrasena }).strict();

const ids = z.array(oid()).max(500);
const userCreateDto = z.object({
  email: z.string().email().max(254),
  nombre: z.string().trim().min(1).max(160),
  contrasena,
  rol_ids: ids.min(1),
  granja_ids: ids.default([]),
  piscina_ids: ids.default([])
}).strict();
const userUpdateDto = z.object({
  nombre: z.string().trim().min(1).max(160).optional(),
  activo: z.boolean().optional(),
  rol_ids: ids.min(1).optional(),
  granja_ids: ids.optional(),
  piscina_ids: ids.optional()
}).strict().refine(x => Object.keys(x).length > 0, 'No hay cambios');

module.exports = {
  validate,
  loginDto, sampleDto, waterDto, feedDto, cycleDto,
  providerDto, orderDto, orderStateDto, receptionDto,
  passwordDto, passwordResetDto, userCreateDto, userUpdateDto
};
