import { ServicioNoDisponible, VersionNoCompatible } from '@camaronera/client-core';

/** Texto para la persona a partir de lo que lanzó el cliente. */
export function mensajeDe(error: unknown, generico = 'No se pudo completar la operación'): string {
  if (error instanceof VersionNoCompatible) {
    return `Esta versión de la app ya no es compatible. Actualícela${error.version_minima ? ` (mínima ${error.version_minima})` : ''}.`;
  }
  if (error instanceof ServicioNoDisponible) return 'Sin conexión con el servidor.';
  const texto = (error as { error?: unknown } | null)?.error;
  return typeof texto === 'string' ? texto : generico;
}
