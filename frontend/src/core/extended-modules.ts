export interface Choice { id: string; label: string; granja_id?: string; piscina_id?: string; proveedor_id?: string; cliente_id?: string }
export type ChoiceSets = Record<string, Choice[]>;
export interface Field {
  key: string;
  label: string;
  kind: 'text' | 'number' | 'date' | 'select';
  choices?: string;
  values?: { id: string; label: string }[];
  optional?: boolean;
  onlyType?: 'pagar' | 'cobrar';
  step?: string;
}
export interface ModuleDefinition {
  key: string;
  title: string;
  description: string;
  fields: Field[];
  columns: string[];
}

const select = (key: string, label: string, choices: string): Field => ({ key, label, kind: 'select', choices });
const text = (key: string, label: string, optional = false): Field => ({ key, label, kind: 'text', optional });
const num = (key: string, label: string, step = '0.01'): Field => ({ key, label, kind: 'number', step });
const date = (key: string, label: string): Field => ({ key, label, kind: 'date' });
const farm = select('granja_id', 'Granja', 'granjas');
const pool = select('piscina_id', 'Piscina', 'piscinas');
const cycle = select('ciclo_id', 'Ciclo activo', 'ciclos');

export const modules: ModuleDefinition[] = [
  { key: 'siembras', title: 'Siembra de larvas', description: 'Lotes de postlarvas incorporados a los ciclos de cultivo.',
    fields: [farm, cycle, select('proveedor_id', 'Proveedor', 'proveedores'), date('fecha', 'Fecha de siembra'),
      num('cantidad', 'Postlarvas', '1'), num('densidad_m2', 'Densidad por m²'),
      text('lote_larvas', 'Lote de larvas'), num('supervivencia_estimada_pct', 'Supervivencia estimada (%)')],
    columns: ['fecha', 'lote_larvas', 'cantidad', 'densidad_m2'] },
  { key: 'planes-alimentacion', title: 'Planes de alimentación', description: 'Raciones definidas para cada ciclo y producto.',
    fields: [farm, cycle, select('producto_id', 'Producto', 'productos'), date('fecha_inicio', 'Inicio'),
      date('fecha_fin', 'Fin'), num('racion_diaria_kg', 'Ración diaria (kg)'), num('frecuencia_diaria', 'Tomas al día', '1')],
    columns: ['fecha_inicio', 'racion_diaria_kg', 'frecuencia_diaria', 'estado'] },
  { key: 'mortalidad', title: 'Registro de mortalidad', description: 'Bajas observadas en una piscina y ciclo.',
    fields: [farm, pool, cycle, date('fecha', 'Fecha'), num('cantidad', 'Cantidad', '1'),
      text('causa', 'Causa'), text('observacion', 'Observación', true)],
    columns: ['fecha', 'cantidad', 'causa', 'piscina_id'] },
  { key: 'cosechas', title: 'Cosechas', description: 'Programación y ejecución de pesca comercial.',
    fields: [farm, pool, cycle, date('fecha', 'Fecha programada')],
    columns: ['fecha', 'piscina_id', 'peso_neto_kg', 'estado'] },
  { key: 'calidad-cosecha', title: 'Calidad de cosecha', description: 'Evaluación de calidad posterior a la cosecha.',
    fields: [farm, select('cosecha_id', 'Cosecha ejecutada', 'cosechas'), date('fecha', 'Fecha de análisis'),
      num('gramaje_g', 'Gramaje (g)'), num('metabisulfito_ppm', 'Metabisulfito (ppm)'),
      { key: 'textura', label: 'Textura', kind: 'select', values: [{ id: 'firme', label: 'Firme' }, { id: 'media', label: 'Media' }, { id: 'blanda', label: 'Blanda' }] },
      text('observacion', 'Observación', true)],
    columns: ['fecha', 'gramaje_g', 'metabisulfito_ppm', 'aprobado'] },
  { key: 'clientes', title: 'Clientes empacadores', description: 'Empacadoras y compradores registrados.',
    fields: [text('codigo', 'Código'), text('nombre', 'Razón social'), text('ruc', 'RUC'), text('contacto', 'Contacto', true)],
    columns: ['codigo', 'nombre', 'contacto', 'activo'] },
  { key: 'facturas', title: 'Registro de ventas', description: 'Control comercial interno de ventas asociadas a cosechas aprobadas.',
    fields: [farm, select('cliente_id', 'Cliente', 'clientes'), select('cosecha_id', 'Cosecha', 'cosechas'),
      text('numero', 'Número interno'), date('fecha', 'Fecha'), date('vence_at', 'Vencimiento'),
      num('subtotal', 'Subtotal'), num('impuestos', 'Impuestos'),
      // Sin kilos, la venta corresponde a la cosecha entera; con kilos, se puede vender por partes.
      { ...num('peso_kg', 'Kilos vendidos (si vende por partes)'), optional: true }],
    columns: ['numero', 'fecha', 'peso_kg', 'total', 'estado'] },
  { key: 'cuentas', title: 'Cuentas por pagar y cobrar', description: 'Saldos de compras y ventas, con abonos registrados.',
    fields: [farm, { key: 'tipo', label: 'Tipo', kind: 'select', values: [{ id: 'pagar', label: 'Por pagar' }, { id: 'cobrar', label: 'Por cobrar' }] },
      { ...select('proveedor_id', 'Proveedor', 'proveedores'), onlyType: 'pagar' },
      { ...select('orden_compra_id', 'Orden de compra', 'ordenes'), onlyType: 'pagar' },
      { ...select('cliente_id', 'Cliente', 'clientes'), onlyType: 'cobrar' },
      { ...select('factura_id', 'Registro de venta', 'facturas'), onlyType: 'cobrar' },
      date('fecha_emision', 'Emisión'), date('vence_at', 'Vencimiento'), num('monto_original', 'Monto')],
    columns: ['tipo', 'fecha_emision', 'monto_original', 'saldo_pendiente', 'estado'] },
  { key: 'nomina', title: 'Nómina de campo', description: 'Roles de pago del personal asignado a cada granja.',
    fields: [farm, select('usuario_id', 'Empleado', 'usuarios'), date('periodo_inicio', 'Inicio del período'),
      date('periodo_fin', 'Fin del período'), num('dias_trabajados', 'Días trabajados', '1'),
      num('sueldo_bruto', 'Sueldo bruto'), num('deducciones', 'Deducciones'), text('cuenta_bancaria', 'Cuenta bancaria')],
    columns: ['periodo_inicio', 'usuario_id', 'sueldo_neto', 'estado'] }
];

export const moduleByKey = Object.fromEntries(modules.map(module => [module.key, module])) as Record<string, ModuleDefinition>;
