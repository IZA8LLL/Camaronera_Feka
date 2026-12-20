
import type { AguaEntrada } from '@camaronera/contratos';

/** Lo que acepta POST /api/parametros-agua: sale del esquema del backend (ION-06). */
export type AguaPayload = AguaEntrada;

export interface AguaResponse extends AguaPayload {
  id: string;
  alerta: boolean;
  tenant_id: string;
  created_at: string;
}
