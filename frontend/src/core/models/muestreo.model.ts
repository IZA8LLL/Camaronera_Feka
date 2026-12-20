
import type { MuestreoEntrada } from '@camaronera/contratos';

/** Lo que acepta POST /api/muestreos: sale del esquema del backend (ION-06). */
export type MuestreoPayload = MuestreoEntrada;

export interface MuestreoResponse extends MuestreoPayload {
  id: string;
  tenant_id: string;
  created_at: string;
}
