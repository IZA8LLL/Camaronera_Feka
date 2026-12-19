import type { Mapa, PiscinaMapa, Poligono, Posicion } from '../core/mapa';
import { retryHeaders } from '../shared/form-helpers';
import { apiFetch } from './api.service';

export const fetchMapa = () => apiFetch<Mapa>('/api/mapa');

export const guardarTrazado = (id: string, geometria: Poligono, retryKey?: string) =>
  apiFetch<{ id: string; area_trazada_ha: number }>(`/api/piscinas/${id}/trazado`, {
    method: 'PUT', headers: retryHeaders(retryKey), body: JSON.stringify({ geometria })
  });

export const borrarTrazado = (id: string) => apiFetch(`/api/piscinas/${id}/trazado`, { method: 'DELETE' });

export const trazarPendientes = (granjaId?: string) =>
  apiFetch<{ trazadas: number }>('/api/mapa/trazado-automatico', {
    method: 'POST', body: JSON.stringify(granjaId ? { granja_id: granjaId } : {})
  });

export function fetchCercanas([lng, lat]: Posicion, radioM: number) {
  const query = new URLSearchParams({ lng: lng.toFixed(6), lat: lat.toFixed(6), radio_m: String(radioM) });
  return apiFetch<(PiscinaMapa & { distancia_m: number })[]>(`/api/mapa/cercanas?${query}`);
}
