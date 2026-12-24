/* ION-05: registros hechos sin red (agua, muestreos) que se envían cuando vuelve la conexión.
   Cada registro lleva un id generado en el dispositivo, que viaja como Idempotency-Key: si la respuesta
   se pierde y se reenvía, el servidor devuelve la respuesta guardada y no lo registra dos veces.
   Abonos, nómina y aprobaciones no pasan por aquí: necesitan saldo y estado al día. */
import type { ClienteApi } from './http';

export interface Pendiente {
  /** Idempotency-Key: 16 a 80 caracteres [A-Za-z0-9_-] (un UUID sirve). */
  id: string;
  ruta: string;
  cuerpo: unknown;
  creado: string;
  intentos: number;
  estado: 'pendiente' | 'rechazado';
  /** Usuario que lo registró: solo se envía con su sesión, no con la de otra persona en el mismo teléfono. */
  autor?: string;
  /** Por qué el servidor lo rechazó; la persona lo corrige o lo descarta. */
  error?: string;
}

/** Donde la app guarda la cola entre sesiones (Preferences de Capacitor, IndexedDB, memoria en pruebas). */
export interface AlmacenCola {
  leer(): Promise<Pendiente[]>;
  escribir(pendientes: Pendiente[]): Promise<void>;
}

export interface Resumen {
  enviados: number;
  rechazados: number;
  pendientes: number;
  /** true si se detuvo por falta de red, servidor caído, sesión vencida o versión antigua. */
  detenida: boolean;
}

export interface OpcionesCola {
  almacen: AlmacenCola;
  cliente: Pick<ClienteApi, 'pedir'>;
  /** crypto.randomUUID en la plataforma. */
  nuevoId: () => string;
  /** Usuario de la sesión actual (null si aún no se sabe). */
  autor?: () => string | null;
  ahora?: () => Date;
  /** Registros que caben sin enviar (500 por omisión): la cola vive en el almacenamiento del teléfono. */
  maximo?: number;
}

/** La cola está llena: hay que enviar (o descartar los rechazados) antes de registrar más.
    Nunca se borra un registro para hacer sitio. */
export class ColaLlena extends Error {
  readonly maximo: number;
  constructor(maximo: number) {
    super(`Hay ${maximo} registros sin enviar en este teléfono. Conéctese para enviarlos antes de registrar más.`);
    this.name = 'ColaLlena';
    this.maximo = maximo;
  }
}

// Códigos con los que vale la pena esperar y reintentar: el registro no tiene la culpa.
const ESPERAR = new Set([0, 401, 408, 425, 426, 429]);
const estadoDe = (error: unknown): number => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : 0;
};
const mensajeDe = (error: unknown): string => {
  const texto = (error as { error?: unknown } | null)?.error;
  return typeof texto === 'string' ? texto : 'Rechazado por el servidor';
};

export function crearCola({ almacen, cliente, nuevoId, autor = () => null, ahora = () => new Date(), maximo = 500 }: OpcionesCola) {
  let enCurso: Promise<Resumen> | null = null;
  // Las escrituras al almacén van en fila: agregar durante una sincronización no pisa la lista.
  let escrituras: Promise<unknown> = Promise.resolve();
  const modificar = (cambio: (lista: Pendiente[]) => Pendiente[]): Promise<Pendiente[]> => {
    const siguiente = escrituras.then(async () => {
      const lista = cambio(await almacen.leer());
      await almacen.escribir(lista);
      return lista;
    });
    escrituras = siguiente.catch(() => undefined);
    return siguiente;
  };

  async function agregar(ruta: string, cuerpo: unknown): Promise<Pendiente> {
    const quien = autor();
    const pendiente: Pendiente = {
      id: nuevoId(), ruta, cuerpo, creado: ahora().toISOString(), intentos: 0, estado: 'pendiente', ...(quien ? { autor: quien } : {})
    };
    await modificar(lista => {
      if (lista.length >= maximo) throw new ColaLlena(maximo);
      return [...lista, pendiente];
    });
    return pendiente;
  }

  async function enviarUno(pendiente: Pendiente): Promise<'enviado' | 'rechazado' | 'esperar'> {
    await modificar(lista => lista.map(x => x.id === pendiente.id ? { ...x, intentos: x.intentos + 1 } : x));
    try {
      await cliente.pedir(pendiente.ruta, {
        method: 'POST', headers: { 'Idempotency-Key': pendiente.id }, body: JSON.stringify(pendiente.cuerpo)
      });
      await modificar(lista => lista.filter(x => x.id !== pendiente.id));
      return 'enviado';
    } catch (error) {
      const status = estadoDe(error);
      if (ESPERAR.has(status) || status >= 500) return 'esperar';
      await modificar(lista => lista.map(x => x.id === pendiente.id ? { ...x, estado: 'rechazado', error: mensajeDe(error) } : x));
      return 'rechazado';
    }
  }

  async function recorrer(): Promise<Resumen> {
    const resumen: Resumen = { enviados: 0, rechazados: 0, pendientes: 0, detenida: false };
    const quien = autor();
    const propio = (x: Pendiente) => !x.autor || x.autor === quien;
    // secuencial: en orden de creación y de uno en uno, para no saturar una red débil y parar al primer fallo.
    for (const pendiente of (await almacen.leer()).filter(x => x.estado === 'pendiente' && propio(x))) {
      const resultado = await enviarUno(pendiente);
      if (resultado === 'enviado') resumen.enviados++;
      else if (resultado === 'rechazado') resumen.rechazados++;
      else { resumen.detenida = true; break; }
    }
    resumen.pendientes = (await almacen.leer()).filter(x => x.estado === 'pendiente').length;
    return resumen;
  }

  /** Envía lo pendiente. Si ya hay una sincronización en curso, devuelve esa misma. */
  function sincronizar(): Promise<Resumen> {
    enCurso ??= recorrer().finally(() => { enCurso = null; });
    return enCurso;
  }

  return {
    agregar,
    sincronizar,
    listar: () => almacen.leer(),
    /** Quita un registro rechazado (o uno pendiente que la persona decide no enviar). */
    descartar: (id: string) => modificar(lista => lista.filter(x => x.id !== id)).then(() => undefined)
  };
}

/** Almacén en memoria, para pruebas y para el navegador cuando no hay almacenamiento persistente. */
export function almacenColaEnMemoria(inicial: Pendiente[] = []): AlmacenCola {
  let lista = structuredClone(inicial);
  return {
    leer: async () => structuredClone(lista),
    escribir: async nueva => { lista = structuredClone(nueva); }
  };
}
