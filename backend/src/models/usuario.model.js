'use strict';
/* Modelos de seguridad: Usuario, Rol, Permiso, Sesión.
   El pre('save') de usuario transforma la contraseña a Argon2id. */
const mongoose = require('mongoose');
const argon2 = require('argon2');
const { schemaOptions } = require('../config/helpers');

const PARAMETROS_ARGON2 = { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 };
const hashContrasena = texto => argon2.hash(texto, PARAMETROS_ARGON2);

const userSchema = new mongoose.Schema({
  tenant_id: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  email: { type: String, required: true, lowercase: true, trim: true },
  password_hash: { type: String, required: true, select: false },
  nombre: { type: String, required: true },
  activo: { type: Boolean, required: true, default: true },
  rol_ids: { type: [mongoose.Schema.Types.ObjectId], default: [], immutable: true },
  granja_ids: { type: [mongoose.Schema.Types.ObjectId], default: [], immutable: true },
  piscina_ids: { type: [mongoose.Schema.Types.ObjectId], default: [], immutable: true },
  ultimo_acceso: Date,
  contrasena_cambiada_at: Date,
  cedula_cifrada: { type: Buffer, select: false },
  cedula_iv: { type: Buffer, select: false },
  cedula_tag: { type: Buffer, select: false }
}, schemaOptions);

userSchema.index({ tenant_id: 1, email: 1 }, { unique: true });

// Hash Argon2id automático al guardar contraseña
userSchema.pre('save', async function () {
  if (this.isModified('password_hash') && !this.password_hash.startsWith('$argon2id$')) {
    this.password_hash = await hashContrasena(this.password_hash);
  }
});

const Usuario = mongoose.model('Usuario', userSchema, 'usuarios');

const rolSchema = new mongoose.Schema({
  tenant_id: mongoose.Schema.Types.ObjectId,
  codigo: String,
  nombre: String,
  permiso_ids: [mongoose.Schema.Types.ObjectId],
  activo: Boolean
}, schemaOptions);

const Rol = mongoose.model('Rol', rolSchema, 'roles');

const permisoSchema = new mongoose.Schema({
  tenant_id: mongoose.Schema.Types.ObjectId,
  codigo: String,
  recurso: String,
  accion: String,
  descripcion: String
}, schemaOptions);

const Permiso = mongoose.model('Permiso', permisoSchema, 'permisos');

const sesionSchema = new mongoose.Schema({
  tenant_id: mongoose.Schema.Types.ObjectId,
  usuario_id: mongoose.Schema.Types.ObjectId,
  jti_hash: String,
  refresh_hash: String,
  expires_at: Date,
  revocada: Boolean,
  ip_hash: String,
  user_agent: String,
  rotada_en: Date,
  // Hash del refresh anterior: si reaparece fuera de la ventana de gracia, alguien lo copió.
  refresh_anterior_hash: String,
  revocada_at: Date,
  revocada_motivo: String,
  // ION-01: 'nativo' si el refresh viaja en el cuerpo (app móvil). Sin campo, la sesión es de la web (cookie).
  cliente: { type: String, enum: ['nativo'] }
}, schemaOptions);

const Sesion = mongoose.model('Sesion', sesionSchema, 'sesiones_activas');

module.exports = { Usuario, Rol, Permiso, Sesion, hashContrasena };
