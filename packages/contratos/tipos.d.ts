/* ION-06: tipos derivados de los esquemas de index.js. Los clientes los importan con «import type»,
   así no añaden código al paquete final. Requiere allowJs en el tsconfig del cliente. */
import type { z } from 'zod';
import type * as contratos from './index.js';

type Entrada<T extends z.ZodType> = z.input<T>;

export type LoginEntrada = Entrada<typeof contratos.loginDto>;
export type MuestreoEntrada = Entrada<typeof contratos.sampleDto>;
export type AguaEntrada = Entrada<typeof contratos.waterDto>;
export type AlimentacionEntrada = Entrada<typeof contratos.feedDto>;
export type CicloEntrada = Entrada<typeof contratos.cycleDto>;
export type ProveedorEntrada = Entrada<typeof contratos.providerDto>;
export type OrdenEntrada = Entrada<typeof contratos.orderDto>;
export type EstadoOrdenEntrada = Entrada<typeof contratos.orderStateDto>;
export type RecepcionEntrada = Entrada<typeof contratos.receptionDto>;
export type ContrasenaEntrada = Entrada<typeof contratos.passwordDto>;
export type UsuarioNuevoEntrada = Entrada<typeof contratos.userCreateDto>;
export type UsuarioCambioEntrada = Entrada<typeof contratos.userUpdateDto>;

/** Usuario que acompaña a cada respuesta de sesión. */
export interface UsuarioSesion {
  id: string;
  nombre: string;
  email: string;
  tenant_id: string;
}

/** POST /auth/login y /auth/refresh (web: el refresh va en una cookie httpOnly). */
export interface SesionRespuesta {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  user: UsuarioSesion;
}

/** POST /auth/nativo/login y /auth/nativo/refresh (app: el refresh va en el cuerpo, al llavero). */
export interface SesionNativaRespuesta extends SesionRespuesta {
  refresh_token: string;
  refresh_expires_in: number;
}

/** La app propone el secreto siguiente (32 bytes en base64url) y lo guarda antes de enviar:
    si la respuesta se pierde, repite la misma petición (ION-01). */
export interface RefreshNativoEntrada {
  refresh_token: string;
  siguiente: string;
}

/** Cuerpo de cualquier respuesta de error. 426 trae version_minima; 500, el id para buscar en los registros. */
export interface ErrorApi {
  error: string;
  issues?: Array<{ campo: string; mensaje: string }>;
  version_minima?: string;
  id?: string;
}
