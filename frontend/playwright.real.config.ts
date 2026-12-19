import { defineConfig } from '@playwright/test';

/* TEST-01: recorridos de punta a punta, sin simular la API. Levanta la API real con una MongoDB
   temporal y datos de muestra (backend/scripts/entorno-local.js) y la web con un proxy hacia ella.
   Las pruebas de tests/ siguen simulando la API para cubrir estados visuales. */
export const CLAVE_E2E = 'clave-de-pruebas-e2e-locales';
const WEB = 'http://127.0.0.1:4176';

export default defineConfig({
  testDir: './tests-real',
  // Comparten una sola base: en orden, una a la vez.
  fullyParallel: false,
  workers: 1,
  forbidOnly: true,
  retries: 0,
  timeout: 60_000,
  reporter: 'list',
  use: { baseURL: WEB, trace: 'retain-on-failure', screenshot: 'only-on-failure', viewport: { width: 1440, height: 1000 } },
  webServer: [
    {
      command: 'node ../backend/scripts/entorno-local.js',
      url: 'http://127.0.0.1:3100/health/ready',
      env: { PUERTO_LOCAL: '3100', E2E_CLAVE: CLAVE_E2E, ORIGEN_LOCAL: WEB },
      timeout: 180_000,
      reuseExistingServer: false
    },
    {
      command: 'npx ng serve --host 127.0.0.1 --port 4176 --proxy-config proxy.e2e.json',
      url: WEB,
      timeout: 180_000,
      reuseExistingServer: false
    }
  ]
});
