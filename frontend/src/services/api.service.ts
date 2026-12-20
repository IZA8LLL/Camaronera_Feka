/* Cliente HTTP de la web: el núcleo compartido con la app (packages/client-core, ION-03) y los
   adaptadores del navegador. El refresh viaja en una cookie httpOnly; el acceso, solo en memoria. */
import { crearCliente, ServicioNoDisponible } from '@camaronera/client-core';
import type { SesionRespuesta } from '@camaronera/contratos';

export { ServicioNoDisponible };

export const clienteWeb = crearCliente({
  base: '', // La aplicación usa el mismo origen y el proxy local reenvía la API.
  modo: 'web',
  prefijoApi: '/api',
  // Una sola renovación a la vez entre pestañas: la cookie rota y la segunda llegaría con la anterior.
  exclusivo: trabajo => navigator.locks
    ? navigator.locks.request('by-fekas-session-refresh', () => trabajo()) as ReturnType<typeof trabajo>
    : trabajo(),
  alCerrarSesion: () => { window.location.hash = '#/login'; }
});

export const setAccessToken = clienteWeb.fijarToken;
export const getAccessToken = clienteWeb.token;
/** null si la sesión ya no vale; lanza ServicioNoDisponible si no se pudo saber. */
export const restoreAccessToken = (): Promise<SesionRespuesta | null> => clienteWeb.renovar();
export const apiFetch = clienteWeb.pedir;
