import { apiFetch } from './api.service';
import { retryHeaders } from '../shared/form-helpers';
import type { MuestreoPayload, AguaPayload, AlimentacionPayload } from '../core/models/index';

export interface LoteRow {
  id: string;
  _id: string;
  granja_id: string;
  bodega_id: string;
  codigo_lote: string;
  cantidad_actual: number;
  costo_unitario: number;
  vence_at?: string | null;
  producto?: string | null;
  categoria?: string | null;
}

export interface GranjaRow {
  id: string;
  _id: string;
  codigo: string;
  nombre: string;
  ubicacion?: string;
}

export interface CicloItem {
  id: string;
  codigo: string;
  estado: string;
  piscina_id: string;
  granja_id: string;
}

export interface SiguienteCicloResponse {
  year: number;
  total_registrados: number;
  siguiente_codigo: string;
  siguiente_id: string | null;
  ciclos_existentes: CicloItem[];
}

export async function crearMuestreo(payload: MuestreoPayload, retryKey?: string) {
  return apiFetch('/api/muestreos', {
    method: 'POST',
    headers: retryHeaders(retryKey),
    body: JSON.stringify(payload)
  });
}

export async function crearParametrosAgua(payload: AguaPayload, retryKey?: string) {
  return apiFetch('/api/parametros-agua', {
    method: 'POST',
    headers: retryHeaders(retryKey),
    body: JSON.stringify(payload)
  });
}

export async function crearAlimentacion(payload: AlimentacionPayload, retryKey?: string) {
  return apiFetch('/api/alimentacion', {
    method: 'POST',
    headers: retryHeaders(retryKey),
    body: JSON.stringify(payload)
  });
}

export async function fetchLotes(): Promise<LoteRow[]> {
  // Solo lotes con saldo, vigentes y de una categoría autorizada como alimento.
  return apiFetch<LoteRow[]>('/api/lotes?uso=alimentacion');
}

export async function fetchGranjas(): Promise<GranjaRow[]> {
  return apiFetch<GranjaRow[]>('/api/granjas');
}

export async function fetchSiguienteCiclo(params: {
  piscina_id?: string;
  granja_id?: string;
  fecha?: string;
}, signal?: AbortSignal): Promise<SiguienteCicloResponse> {
  const query = new URLSearchParams();
  if (params.piscina_id) query.set('piscina_id', params.piscina_id);
  if (params.granja_id) query.set('granja_id', params.granja_id);
  if (params.fecha) query.set('fecha', new Date(params.fecha).toISOString());
  return apiFetch<SiguienteCicloResponse>(`/api/ciclos/siguiente?${query.toString()}`, { signal });
}

export async function crearCiclo(payload: {
  granja_id: string;
  piscina_id: string;
  fecha_inicio: string;
}, retryKey?: string): Promise<{ id: string; codigo: string }> {
  return apiFetch('/api/ciclos', { method: 'POST', headers: retryHeaders(retryKey), body: JSON.stringify(payload) });
}
