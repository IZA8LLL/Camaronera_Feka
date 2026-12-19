/** Utilidades comunes de los formularios: hora local, «Volver», envío y reintentos seguros. */
import { showToast } from '../core/toast';

/** Valor para `<input type="datetime-local">` en la hora del dispositivo. `toISOString()` daría la hora UTC. */
export function localDateTimeValue(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Vuelve a la pantalla anterior de la aplicación; si se entró directo, a la lista de piscinas. */
export function goBack(): void {
  // Angular numera cada navegación: la primera no tiene pantalla previa dentro de la aplicación.
  if ((history.state?.navigationId ?? 1) > 1) history.back();
  else window.location.hash = '#/piscinas';
}

export function bindBackButtons(root: ParentNode = document): void {
  root.querySelectorAll<HTMLButtonElement>('[data-back]').forEach(button => button.addEventListener('click', goBack));
}

function randomKey(): string {
  // randomUUID solo existe en contextos seguros; en la red local puede abrirse por HTTP.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Clave de reintento de un formulario. Mientras los datos no cambien, la clave es la misma y
 * el servidor registra la operación una sola vez aunque se envíe varias.
 */
export class RetryKey {
  private body = '';
  private key = '';

  for(payload: unknown): string {
    const body = JSON.stringify(payload);
    if (body !== this.body) { this.body = body; this.key = randomKey(); }
    return this.key;
  }

  /** Tras confirmarse: un envío posterior con los mismos datos es otra operación. */
  reset(): void { this.body = ''; }
}

export const retryHeaders = (key?: string): Record<string, string> => key ? { 'Idempotency-Key': key } : {};

/** Mensaje de error de la API ({ error }) o, si no lo trae, el genérico. */
export function mensajeDeError(err: unknown, generico: string): string {
  return err && typeof err === 'object' && 'error' in err ? String((err as { error: unknown }).error) : generico;
}

/** Valor de un campo del formulario por su id. */
export const valor = (id: string): string => (document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement).value;

/** Envío con el botón ocupado mientras dura y el error del servidor en un aviso.
 *  Usa `${prefijo}-submit`, `-btn-text` y `-spinner`. */
export function alEnviar(form: HTMLFormElement, prefijo: string, errorGenerico: string, accion: () => Promise<void>): void {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const boton = document.getElementById(`${prefijo}-submit`) as HTMLButtonElement;
    const texto = document.getElementById(`${prefijo}-btn-text`)!;
    const spinner = document.getElementById(`${prefijo}-spinner`)!;
    boton.disabled = true;
    texto.style.display = 'none';
    spinner.style.display = 'block';
    try {
      await accion();
    } catch (err: unknown) {
      showToast(mensajeDeError(err, errorGenerico), 'error');
    } finally {
      boton.disabled = false;
      texto.style.display = 'inline';
      spinner.style.display = 'none';
    }
  });
}
