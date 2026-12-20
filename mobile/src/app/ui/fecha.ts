/* El mismo formato de fecha que la web (frontend/src/core/measurement.ts). */
const formato = new Intl.DateTimeFormat('es-EC', { dateStyle: 'medium', timeStyle: 'short' });

export function fecha(valor: string | null | undefined, faltante = 'Sin lectura registrada'): string {
  if (!valor) return faltante;
  const d = new Date(valor);
  return Number.isNaN(d.getTime()) ? 'Fecha no disponible' : formato.format(d);
}
