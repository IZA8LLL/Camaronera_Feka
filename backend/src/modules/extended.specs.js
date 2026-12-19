'use strict';
const { z } = require('zod');
const { oid } = require('../config/helpers');

const date = z.iso.datetime();
const text = z.string().trim().min(1).max(160);
const note = z.string().trim().max(1000).optional();
const positive = z.number().positive().max(1e9);
const nonnegative = z.number().nonnegative().max(1e9);
const money = z.number().nonnegative().max(1e9).refine(n => Number.isSafeInteger(Math.round(n * 100)) && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6);
const farm = { granja_id: oid() };
const poolCycle = { ...farm, piscina_id: oid(), ciclo_id: oid() };

const specs = {
  siembras: {
    collection: 'siembras_larvas', permission: 'siembras', farm: true,
    schema: z.object({ ...farm, ciclo_id: oid(), proveedor_id: oid(), fecha: date,
      cantidad: z.number().int().positive().max(1e9), densidad_m2: positive,
      lote_larvas: text, supervivencia_estimada_pct: z.number().min(0).max(100) }).strict()
  },
  'planes-alimentacion': {
    collection: 'planes_alimentacion', permission: 'planes', farm: true,
    schema: z.object({ ...farm, ciclo_id: oid(), producto_id: oid(), fecha_inicio: date,
      fecha_fin: date, racion_diaria_kg: positive, frecuencia_diaria: z.number().int().min(1).max(24) }).strict()
  },
  mortalidad: {
    collection: 'registro_mortalidad', permission: 'mortalidad', farm: true, pool: true,
    schema: z.object({ ...poolCycle, fecha: date, cantidad: z.number().int().positive().max(1e9),
      causa: text, observacion: note }).strict()
  },
  cosechas: {
    collection: 'cosechas_pesca', permission: 'cosechas', farm: true, pool: true,
    schema: z.object({ ...poolCycle, fecha: date }).strict()
  },
  'calidad-cosecha': {
    collection: 'control_calidad_cosecha', permission: 'calidad', farm: true,
    schema: z.object({ ...farm, cosecha_id: oid(), fecha: date, gramaje_g: positive,
      metabisulfito_ppm: nonnegative, textura: z.enum(['firme', 'media', 'blanda']), observacion: note }).strict()
  },
  clientes: {
    collection: 'clientes_empacadoras', permission: 'clientes', farm: false,
    schema: z.object({ codigo: text, nombre: text, ruc: z.string().regex(/^\d{10,13}$/), contacto: note }).strict()
  },
  facturas: {
    collection: 'facturas_venta', permission: 'facturas', farm: true,
    schema: z.object({ ...farm, cliente_id: oid(), cosecha_id: oid(), numero: text,
      fecha: date, vence_at: date, subtotal: money, impuestos: money,
      // Kilos vendidos cuando la cosecha se vende por partes; sin este dato, la venta es la cosecha entera.
      peso_kg: positive.optional() }).strict()
  },
  cuentas: {
    collection: 'cuentas_por_pagar_cobrar', permission: 'cuentas', farm: true,
    schema: z.object({ ...farm, tipo: z.enum(['pagar', 'cobrar']),
      proveedor_id: oid().optional(), cliente_id: oid().optional(),
      orden_compra_id: oid().optional(), factura_id: oid().optional(),
      fecha_emision: date, vence_at: date, monto_original: money }).strict()
  },
  nomina: {
    collection: 'nomina_empleados_campo', permission: 'nomina', farm: true,
    schema: z.object({ ...farm, usuario_id: oid(), periodo_inicio: date, periodo_fin: date,
      dias_trabajados: z.number().int().min(1).max(31), sueldo_bruto: money,
      deducciones: money, cuenta_bancaria: z.string().trim().min(8).max(40) }).strict()
  }
};

const executeHarvestDto = z.object({ peso_bruto_kg: positive, peso_neto_kg: positive,
  cantidad_estimada: z.number().int().positive().max(1e9) }).strict();
const decisionDto = z.object({ aprobado: z.boolean() }).strict();
const planStateDto = z.object({ estado: z.enum(['aprobado', 'cerrado']) }).strict();
const payrollStateDto = z.object({ estado: z.enum(['aprobada', 'pagada']) }).strict();
const paymentDto = z.object({ monto: money.positive(),
  medio: z.enum(['transferencia', 'efectivo', 'cheque', 'otro']).optional(),
  referencia: z.string().trim().min(1).max(80).optional() }).strict();

module.exports = { specs, executeHarvestDto, decisionDto, planStateDto, payrollStateDto, paymentDto };
