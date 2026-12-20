/* Adaptadores de Capacitor para el núcleo compartido (packages/client-core).
   - Refresh en el llavero del sistema (Keychain en iOS, Keystore en Android): ION-01.
   - Cola de registros hechos sin red, en Preferences, que se envía al volver la conexión: ION-05.
   - Última lista de piscinas guardada, para consultarla sin red. */
import { Capacitor } from '@capacitor/core';
import { Network } from '@capacitor/network';
import { Preferences } from '@capacitor/preferences';
import { SecureStoragePlugin } from 'capacitor-secure-storage-plugin';
import { CLAVE_REFRESH, crearCliente, crearCola } from '@camaronera/client-core';
import type { AlmacenCola, AlmacenSeguro, Pendiente } from '@camaronera/client-core';
import { ENTORNO } from '../entornos/entorno';

/** Prefijo versionado de la API (ION-07). */
export const API = '/api/v1';

// En el navegador (ng serve) el complemento guardaría el token en localStorage: ahí se queda en memoria.
const memoria = new Map<string, string>();
const llavero: AlmacenSeguro = Capacitor.isNativePlatform()
  ? {
      leer: clave => SecureStoragePlugin.get({ key: clave }).then(r => r.value, () => null),
      guardar: async (clave, valor) => { await SecureStoragePlugin.set({ key: clave, value: valor }); },
      borrar: async clave => { await SecureStoragePlugin.remove({ key: clave }).catch(() => undefined); }
    }
  : {
      leer: async clave => memoria.get(clave) ?? null,
      guardar: async (clave, valor) => { memoria.set(clave, valor); },
      borrar: async clave => { memoria.delete(clave); }
    };

const leerJson = async <T>(clave: string, vacio: T): Promise<T> => {
  const { value } = await Preferences.get({ key: clave });
  try { return value ? JSON.parse(value) as T : vacio; } catch { return vacio; }
};
const guardarJson = (clave: string, valor: unknown) => Preferences.set({ key: clave, value: JSON.stringify(valor) });

const almacenCola: AlmacenCola = {
  leer: () => leerJson<Pendiente[]>('camaronera.cola', []),
  escribir: async lista => { await guardarJson('camaronera.cola', lista); }
};

/** 32 bytes del generador del sistema, en base64url: el secreto que la app propone al renovar. */
function secreto(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const CLAVE_PISCINAS = 'camaronera.piscinas';
let alCerrar: () => void = () => {};
/** La navegación la pone el componente raíz, que tiene el router. */
export const alCerrarSesion = (accion: () => void) => { alCerrar = accion; };

/* Al cerrar la sesión se borra la copia de piscinas: en un teléfono compartido, quien entre después
   no debe ver, ni sin red, las granjas de otra persona. Los registros pendientes sí se quedan, con su autor. */
function sesionCerrada() {
  void Preferences.remove({ key: CLAVE_PISCINAS });
  alCerrar();
}

export const cliente = crearCliente({
  base: ENTORNO.api, modo: 'nativo', prefijoApi: API, version: ENTORNO.version,
  almacen: llavero, secreto, alCerrarSesion: sesionCerrada
});

export const cola = crearCola({
  almacen: almacenCola, cliente, nuevoId: () => crypto.randomUUID(),
  autor: () => cliente.usuario()?.id ?? null
});

/** Envía lo pendiente; antes intenta recuperar el acceso, por si la app arrancó sin red. */
export async function enviarPendientes() {
  await cliente.restaurar().catch(() => false);
  return cola.sincronizar();
}

/** Hay una sesión guardada en el dispositivo, aunque ahora no se pueda comprobar por falta de red. */
export const haySesionGuardada = async () => !!await llavero.leer(CLAVE_REFRESH);

export const conectado = async () => (await Network.getStatus()).connected;
export const alCambiarRed = (accion: (conectado: boolean) => void) =>
  Network.addListener('networkStatusChange', estado => accion(estado.connected));

export const piscinasGuardadas = {
  leer: <T>() => leerJson<{ fecha: string; filas: T[] } | null>(CLAVE_PISCINAS, null),
  guardar: <T>(filas: T[]) => guardarJson(CLAVE_PISCINAS, { fecha: new Date().toISOString(), filas })
};
