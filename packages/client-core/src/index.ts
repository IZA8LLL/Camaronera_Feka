/* Punto de entrada para la web y la app (vía «paths» de tsconfig). Node no lo ejecuta: las pruebas
   importan cada archivo con su extensión .ts. */
export { crearCliente, CLAVE_REFRESH, ServicioNoDisponible, VersionNoCompatible } from './http';
export type { AlmacenSeguro, ClienteApi, ErrorDeApi, OpcionesCliente } from './http';
export { crearCola, almacenColaEnMemoria, ColaLlena } from './cola';
export type { AlmacenCola, OpcionesCola, Pendiente, Resumen } from './cola';
