/* ION-03: cliente de la API compartido por la web y la app móvil. No usa window, document ni navigator:
   lo que depende de la plataforma (almacén seguro, bloqueo entre pestañas, navegación) se inyecta.
   Solo sintaxis que Node puede borrar (sin enum ni propiedades en el constructor): las pruebas corren sin compilar. */
import type { ErrorApi, LoginEntrada, SesionNativaRespuesta, SesionRespuesta, UsuarioSesion } from '@camaronera/contratos';

/** Llavero del sistema (Keychain, Keystore) en la app; en la web no se usa: el refresh va en una cookie httpOnly. */
export interface AlmacenSeguro {
  leer(clave: string): Promise<string | null>;
  guardar(clave: string, valor: string): Promise<void>;
  borrar(clave: string): Promise<void>;
}

export interface OpcionesCliente {
  /** '' en la web (mismo origen, el proxy reenvía); la URL HTTPS de la API en la app. */
  base: string;
  modo: 'web' | 'nativo';
  /** Prefijo de las rutas de datos: '/api' en la web, '/api/v1' en la app (ION-07). */
  prefijoApi: string;
  /** Versión de la app: viaja como X-Cliente: movil/<versión> y el servidor puede exigir una mínima. */
  version?: string;
  almacen?: AlmacenSeguro;
  /** Ejecuta la renovación en exclusiva (en la web, entre pestañas con navigator.locks). */
  exclusivo?: <T>(trabajo: () => Promise<T>) => Promise<T>;
  /** La sesión terminó: llevar al usuario al login. */
  alCerrarSesion?: () => void;
  /** 32 bytes aleatorios en base64url (crypto.getRandomValues). Obligatorio en modo nativo. */
  secreto?: () => string;
  fetch?: typeof fetch;
}

/** Error de la API con su código HTTP. status 0: no hubo respuesta (sin red o servidor caído). */
export interface ErrorDeApi extends ErrorApi {
  status: number;
}

/** El servidor no contestó (caído o sin red): la sesión puede seguir siendo válida. */
export class ServicioNoDisponible extends Error {
  readonly error = 'El servidor no responde. Su sesión sigue abierta; intente de nuevo en unos minutos.';
  readonly status = 0;
  constructor() { super('Servicio no disponible'); }
}

/** El servidor exige una versión más nueva de la app (HTTP 426). */
export class VersionNoCompatible extends Error {
  readonly status = 426;
  readonly error: string;
  readonly version_minima: string | undefined;
  constructor(cuerpo: ErrorApi) {
    super('Versión no compatible');
    this.error = cuerpo.error;
    this.version_minima = cuerpo.version_minima;
  }
}

export type ClienteApi = ReturnType<typeof crearCliente>;

/** Clave del refresh en el almacén seguro: la app la consulta para entrar sin red con la sesión guardada. */
export const CLAVE_REFRESH = 'camaronera.refresh';
interface RefreshGuardado { actual: string; siguiente?: string; usuario?: UsuarioSesion }

export function crearCliente(op: OpcionesCliente) {
  const pedirRed = op.fetch ?? ((url: string, init?: RequestInit) => fetch(url, init));
  const exclusivo = op.exclusivo ?? (<T>(trabajo: () => Promise<T>) => trabajo());
  if (op.modo === 'nativo' && (!op.almacen || !op.secreto)) {
    throw new Error('El modo nativo necesita un almacén seguro y un generador de secretos');
  }
  let acceso: string | null = null;
  let usuario: UsuarioSesion | null = null;
  let renovando: Promise<SesionRespuesta | null> | null = null;

  async function llamar(ruta: string, init: RequestInit): Promise<Response> {
    const cabeceras = new Headers(init.headers);
    if (op.version) cabeceras.set('X-Cliente', `movil/${op.version}`);
    if (init.body && !cabeceras.has('Content-Type')) cabeceras.set('Content-Type', 'application/json');
    try {
      return await pedirRed(op.base + ruta, { ...init, headers: cabeceras, credentials: op.modo === 'web' ? 'include' : 'omit' });
    } catch {
      throw new ServicioNoDisponible();
    }
  }

  async function errorDe(res: Response): Promise<ErrorDeApi | VersionNoCompatible> {
    const cuerpo: ErrorApi = await res.json().catch(() => ({ error: 'Error de conexión' }));
    if (res.status === 426) return new VersionNoCompatible(cuerpo);
    return { ...cuerpo, status: res.status };
  }

  const almacen = () => op.almacen as AlmacenSeguro;
  async function leerGuardado(): Promise<RefreshGuardado | null> {
    try {
      const guardado = JSON.parse(await almacen().leer(CLAVE_REFRESH) ?? 'null') as RefreshGuardado | null;
      return typeof guardado?.actual === 'string' ? guardado : null;
    } catch {
      return null;
    }
  }

  async function aceptar(datos: SesionRespuesta): Promise<SesionRespuesta> {
    if (op.modo === 'nativo') {
      await almacen().guardar(CLAVE_REFRESH, JSON.stringify({ actual: (datos as SesionNativaRespuesta).refresh_token, usuario: datos.user }));
    }
    acceso = datos.access_token;
    usuario = datos.user;
    return datos;
  }

  /* ION-01: el secreto siguiente se guarda antes de enviar. Si la respuesta se pierde, el próximo intento
     repite la misma petición y el servidor la reconoce, aunque haya pasado tiempo sin red. */
  async function peticionDeRenovacion(): Promise<Response | null> {
    if (op.modo === 'web') return llamar('/auth/refresh', { method: 'POST' });
    const guardado = await leerGuardado();
    if (!guardado) return null;
    if (!guardado.siguiente) {
      guardado.siguiente = (op.secreto as () => string)();
      await almacen().guardar(CLAVE_REFRESH, JSON.stringify(guardado));
    }
    return llamar('/auth/nativo/refresh', {
      method: 'POST', body: JSON.stringify({ refresh_token: guardado.actual, siguiente: guardado.siguiente })
    });
  }

  /** null si la sesión ya no vale; lanza ServicioNoDisponible si no se pudo saber. */
  function renovar(): Promise<SesionRespuesta | null> {
    renovando ??= exclusivo(async () => {
      const res = await peticionDeRenovacion();
      if (!res) return null;
      if (res.status === 426) throw await errorDe(res);
      if (res.status >= 500) throw new ServicioNoDisponible();
      if (!res.ok) {
        if (op.modo === 'nativo') await almacen().borrar(CLAVE_REFRESH);
        return null;
      }
      const datos = await res.json().catch(() => null) as SesionRespuesta | null;
      if (!datos?.access_token || !datos.user) return null;
      return aceptar(datos);
    }).finally(() => { renovando = null; });
    return renovando;
  }

  function terminar(): void {
    acceso = null;
    usuario = null;
    op.alCerrarSesion?.();
  }

  /** Petición autenticada. Lanza ErrorDeApi, VersionNoCompatible o ServicioNoDisponible. */
  async function pedir<T = unknown>(ruta: string, init: RequestInit = {}): Promise<T> {
    const conToken = (token: string | null): RequestInit => {
      const cabeceras = new Headers(init.headers);
      if (token) cabeceras.set('Authorization', `Bearer ${token}`);
      return { ...init, headers: cabeceras };
    };
    // La app pudo arrancar sin red: con la red de vuelta, el refresh del llavero da el primer acceso.
    if (!acceso && op.modo === 'nativo' && !ruta.startsWith('/auth/')) await renovar();
    let res = await llamar(ruta, conToken(acceso));
    // Si el token expiró, se renueva una vez. Sin servidor, ServicioNoDisponible sube sin cerrar la sesión.
    if (res.status === 401 && acceso && !ruta.startsWith('/auth/')) {
      const renovada = await renovar();
      if (!renovada) {
        terminar();
        throw { error: 'Sesión expirada', status: 401 } satisfies ErrorDeApi;
      }
      res = await llamar(ruta, conToken(renovada.access_token));
    }
    if (!res.ok) throw await errorDe(res);
    if (res.status === 204) return undefined as T;
    return res.json() as Promise<T>;
  }

  async function entrar(datos: LoginEntrada): Promise<SesionRespuesta> {
    const res = await llamar(op.modo === 'nativo' ? '/auth/nativo/login' : '/auth/login', {
      method: 'POST', body: JSON.stringify(datos)
    });
    if (!res.ok) throw await errorDe(res);
    return aceptar(await res.json() as SesionRespuesta);
  }

  /** App: el usuario de la sesión guardada, para saber de quién son los registros aunque se arranque sin red. */
  async function recuperarUsuario(): Promise<UsuarioSesion | null> {
    if (!usuario && op.modo === 'nativo') usuario = (await leerGuardado())?.usuario ?? null;
    return usuario;
  }

  /** true si hay sesión (en memoria o recuperada con el refresh). */
  async function restaurar(): Promise<boolean> {
    if (acceso) return true;
    return !!await renovar();
  }

  async function salir(): Promise<void> {
    try {
      if (await restaurar()) await pedir(`${op.prefijoApi}/logout`, { method: 'POST' });
    } catch {
      // Sin red la sesión se cierra igual en el dispositivo; el servidor la vence sola.
    } finally {
      if (op.modo === 'nativo') await almacen().borrar(CLAVE_REFRESH);
      terminar();
    }
  }

  return {
    pedir, entrar, salir, renovar, restaurar, recuperarUsuario,
    token: () => acceso,
    usuario: () => usuario,
    fijarToken: (token: string | null) => { acceso = token; }
  };
}
