/* ION-04: la app resuelve Turnstile igual que la web, en su WebView. En desarrollo la API no da
   clave y el login no lo pide. El dominio del WebView (CAP_HOSTNAME) debe estar en el widget. */
import { ENTORNO } from '../entornos/entorno';

interface Turnstile {
  render(elemento: HTMLElement, opciones: Record<string, unknown>): string;
  remove(id: string): void;
}
declare global { interface Window { turnstile?: Turnstile } }

let script: Promise<void> | null = null;
const cargar = () => script ??= new Promise<void>((resolver, rechazar) => {
  const etiqueta = document.createElement('script');
  etiqueta.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  etiqueta.async = true;
  etiqueta.onload = () => resolver();
  etiqueta.onerror = () => { script = null; rechazar(new Error('No se pudo cargar la verificación')); };
  document.head.append(etiqueta);
});

/** Pinta el desafío en el elemento y resuelve con el token; null si la API no lo exige. */
export async function verificarHumano(elemento: HTMLElement): Promise<string | null> {
  const config = await fetch(`${ENTORNO.api}/auth/config`).then(r => r.json() as Promise<{ turnstile_site_key: string | null }>);
  if (!config.turnstile_site_key) return null;
  await cargar();
  return new Promise((resolver, rechazar) => {
    // El widget se quita siempre al terminar: si no, cada reintento pinta otro encima y se acumulan.
    let id: string | undefined;
    const terminar = (resultado: () => void) => { if (id) window.turnstile?.remove(id); resultado(); };
    const fallo = (mensaje: string) => () => terminar(() => rechazar(new Error(mensaje)));
    id = window.turnstile?.render(elemento, {
      sitekey: config.turnstile_site_key, action: 'login',
      callback: (token: string) => terminar(() => resolver(token)),
      'error-callback': fallo('La verificación falló; intente de nuevo'),
      // Sin estas dos, un desafío vencido deja el botón en «Entrando…» para siempre.
      'expired-callback': fallo('La verificación venció; intente de nuevo'),
      'timeout-callback': fallo('La verificación tardó demasiado; intente de nuevo')
    });
    if (!id) rechazar(new Error('No se pudo cargar la verificación'));
  });
}
