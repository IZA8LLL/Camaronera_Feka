
export interface Proveedor {
  _id?: string;
  id?: string;
  nombre: string;
  codigo?: string;
  email_contacto?: string;
  telefono?: string;
  activo?: boolean;
}

export interface LineaOrden {
  producto_id: string;
  producto: string | null;
  cantidad: number;
  precio_unitario: number;
}

export interface OrdenCompra {
  _id?: string;
  id: string;
  proveedor_id: string;
  proveedor?: string | null;
  granja_id?: string;
  numero_orden: string;
  fecha: string;
  estado: 'borrador' | 'aprobada' | 'recibida' | 'cancelada';
  lineas: LineaOrden[];
  total: number;
  /** La creó quien consulta: no puede aprobarla. */
  propia?: boolean;
}

export interface OpcionesOrden {
  granjas: { id: string; nombre: string }[];
  bodegas: { id: string; nombre: string; granja_id: string }[];
  productos: { id: string; nombre: string; sku: string | null; categoria: string | null; unidad: string | null }[];
  proveedores: { id: string; nombre: string }[];
}
