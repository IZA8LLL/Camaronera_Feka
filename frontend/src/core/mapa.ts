/** Datos del mapa de piscinas. Las posiciones siguen GeoJSON: [longitud, latitud]. */
export type Posicion = [number, number];
export interface Poligono { type: 'Polygon'; coordinates: Posicion[][] }

export interface PiscinaMapa {
  id: string; codigo: string; granja_id: string; granja_nombre: string | null; estado: string | null;
  area_ha: string | null; ciclo_id: string | null; ciclo_codigo: string | null; especie: string | null;
  biomasa_kg: string | null; oxigeno_mg_l: string | null; ph: string | null; alerta: boolean;
  ultima_lectura_agua: string | null;
}
export interface PiscinaTrazada extends PiscinaMapa {
  area_trazada_ha: number; centro: Posicion; trazado_origen: 'automatico' | 'manual' | null;
}
export interface GranjaMapa {
  id: string; codigo: string; nombre: string; ubicacion: string | null;
  centro: Posicion; centro_aproximado: boolean; piscinas: number; trazadas: number;
}
export interface Mapa {
  type: 'FeatureCollection';
  features: { type: 'Feature'; id: string; geometry: Poligono; properties: PiscinaTrazada }[];
  granjas: GranjaMapa[];
  sin_trazar: PiscinaMapa[];
  puede_trazar: boolean;
}

export type Situacion = 'alerta' | 'activa' | 'mantenimiento' | 'inactiva';
export const SITUACIONES: Record<Situacion, { nombre: string; color: string; linea?: string; insignia: string }> = {
  alerta: { nombre: 'Alerta de agua', color: '#ff6b5e', insignia: 'badge--danger' },
  activa: { nombre: 'Activa', color: '#46e08d', insignia: 'badge--success' },
  mantenimiento: { nombre: 'Mantenimiento', color: '#ffc940', linea: '10 6', insignia: 'badge--warning' },
  inactiva: { nombre: 'Inactiva', color: '#d5dde3', linea: '2 7', insignia: 'badge--neutral' }
};

export function situacionDe(piscina: Pick<PiscinaMapa, 'alerta' | 'estado'>): Situacion {
  if (piscina.alerta) return 'alerta';
  return piscina.estado === 'activa' || piscina.estado === 'mantenimiento' ? piscina.estado : 'inactiva';
}

const METROS_POR_GRADO = Math.PI / 180 * 6_371_008.8;

/** Área en hectáreas de un contorno sin cerrar. Misma fórmula que usa el servidor. */
export function areaHa(puntos: Posicion[]): number {
  if (puntos.length < 3) return 0;
  const [lng0, lat0] = puntos[0];
  const k = METROS_POR_GRADO * Math.cos(lat0 * Math.PI / 180);
  const metros = puntos.map(([lng, lat]) => [(lng - lng0) * k, (lat - lat0) * METROS_POR_GRADO]);
  const suma = metros.reduce((total, [x, y], i) => {
    const [x2, y2] = metros[(i + 1) % metros.length];
    return total + x * y2 - x2 * y;
  }, 0);
  return Math.abs(suma) / 20_000;
}

/** Cierra el contorno y redondea a unos 1 cm. */
export function aPoligono(puntos: Posicion[]): Poligono {
  const anillo = puntos.map(p => p.map(v => Number(v.toFixed(7))) as Posicion);
  return { type: 'Polygon', coordinates: [[...anillo, [...anillo[0]]]] };
}
