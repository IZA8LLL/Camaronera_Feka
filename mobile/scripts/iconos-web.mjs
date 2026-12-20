// Copia los iconos de la web (frontend/public/icons.svg) a la app antes de compilar o arrancar:
// Angular solo copia archivos de dentro de mobile/, y así hay una sola fuente de iconos.
import { copyFileSync, mkdirSync } from 'node:fs';
mkdirSync(new URL('../src/recursos/', import.meta.url), { recursive: true });
copyFileSync(new URL('../../frontend/public/icons.svg', import.meta.url), new URL('../src/recursos/icons.svg', import.meta.url));
