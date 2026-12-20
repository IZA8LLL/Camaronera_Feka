import type { AlimentacionEntrada, ErrorApi } from '@camaronera/contratos';

export * from './usuario.model';
export * from './piscina.model';
export * from './muestreo.model';
export * from './agua.model';
export * from './orden-compra.model';

/** Lo que acepta POST /api/alimentacion: sale del esquema del backend (ION-06). */
export type AlimentacionPayload = AlimentacionEntrada;

export type ApiError = ErrorApi;
