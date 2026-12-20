import { signal } from '@angular/core';

/* El mismo tema y la misma clave que la web (frontend/src/shared/theme.ts y public/theme-init.js):
   la paleta de tokens.css cambia con data-theme en <html>. */
const CLAVE = 'by-fekas-theme';
type Tema = 'light' | 'dark';

function leer(): Tema {
  try { return localStorage.getItem(CLAVE) === 'dark' ? 'dark' : 'light'; } catch { return 'light'; }
}

export const oscuro = signal(false);

/** Se llama antes de arrancar Angular, para que la primera pantalla ya salga con su tema. */
export function aplicarTemaGuardado(): void {
  const tema = leer();
  document.documentElement.dataset['theme'] = tema;
  oscuro.set(tema === 'dark');
}

export function alternarTema(): void {
  const tema: Tema = oscuro() ? 'light' : 'dark';
  document.documentElement.dataset['theme'] = tema;
  oscuro.set(tema === 'dark');
  try { localStorage.setItem(CLAVE, tema); } catch { /* sigue valiendo hasta cerrar la app */ }
}
