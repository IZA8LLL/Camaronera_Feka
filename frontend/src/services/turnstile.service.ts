interface TurnstileApi {
  render(element: HTMLElement, options: Record<string, unknown>): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

declare global {
  interface Window { turnstile?: TurnstileApi }
}

let scriptPromise: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('No se pudo cargar la verificación de acceso'));
      document.head.appendChild(script);
    }).catch(error => { scriptPromise = null; throw error; });
  }
  return scriptPromise!;
}

export async function mountLoginChallenge(element: HTMLElement): Promise<{
  enabled: boolean;
  token: () => string;
  reset: () => void;
  dispose: () => void;
}> {
  const response = await fetch('/auth/config', { credentials: 'include' });
  if (!response.ok) throw new Error('No se pudo consultar la configuración de acceso');
  const config = await response.json() as { turnstile_site_key: string | null };
  if (!config.turnstile_site_key) {
    return { enabled: false, token: () => '', reset: () => {}, dispose: () => {} };
  }
  await loadScript();
  if (!window.turnstile) throw new Error('No se pudo iniciar la verificación de acceso');
  let currentToken = '';
  const widgetId = window.turnstile.render(element, {
    sitekey: config.turnstile_site_key,
    action: 'login',
    callback: (token: string) => { currentToken = token; },
    'expired-callback': () => { currentToken = ''; },
    'error-callback': () => { currentToken = ''; }
  });
  return {
    enabled: true,
    token: () => currentToken,
    reset: () => { currentToken = ''; window.turnstile?.reset(widgetId); },
    dispose: () => window.turnstile?.remove(widgetId)
  };
}
