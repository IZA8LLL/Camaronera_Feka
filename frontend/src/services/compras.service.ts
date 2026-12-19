import { apiFetch } from './api.service';
import { retryHeaders } from '../shared/form-helpers';
import type { Proveedor, OrdenCompra, OpcionesOrden } from '../core/models/index';

export async function fetchProveedores(): Promise<Proveedor[]> {
  return apiFetch<Proveedor[]>('/api/proveedores');
}

export async function crearProveedor(data: {
  codigo: string;
  nombre: string;
  ruc: string;
  cuenta_bancaria: string;
  contacto?: string;
}, retryKey?: string): Promise<Proveedor> {
  return apiFetch<Proveedor>('/api/proveedores', {
    method: 'POST',
    headers: retryHeaders(retryKey),
    body: JSON.stringify(data)
  });
}

export async function fetchOrdenes(): Promise<OrdenCompra[]> {
  return apiFetch<OrdenCompra[]>('/api/ordenes');
}

export async function fetchOpcionesOrden(): Promise<OpcionesOrden> {
  return apiFetch<OpcionesOrden>('/api/ordenes/opciones');
}

export interface NuevaOrden {
  granja_id: string;
  proveedor_id: string;
  bodega_id: string;
  numero: string;
  lineas: { producto_id: string; cantidad: number; precio_unitario: number }[];
}

export async function crearOrdenCompra(data: NuevaOrden, retryKey?: string): Promise<{ id: string; numero: string; total: string }> {
  return apiFetch('/api/ordenes', { method: 'POST', headers: retryHeaders(retryKey), body: JSON.stringify(data) });
}

export async function cambiarEstadoOrden(id: string, estado: 'aprobada' | 'cancelada', retryKey?: string): Promise<void> {
  await apiFetch(`/api/ordenes/${id}/estado`, { method: 'PATCH', headers: retryHeaders(retryKey), body: JSON.stringify({ estado }) });
}

/** Un lote por línea, en el orden de las líneas de la orden. */
export async function recibirOrden(id: string, lotes: { codigo_lote: string; vence_at?: string }[], retryKey?: string): Promise<void> {
  await apiFetch(`/api/ordenes/${id}/recepcion`, { method: 'POST', headers: retryHeaders(retryKey), body: JSON.stringify({ lotes }) });
}
