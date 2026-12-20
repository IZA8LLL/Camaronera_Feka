/* Capacitor (ION-01/04). Sin plataformas nativas en el repositorio: se añaden con
   «npx cap add android» o «npx cap add ios» en una máquina con Android Studio o Xcode.
   CAP_HOSTNAME: dominio desde el que carga el WebView. Para Turnstile debe estar registrado en el
   widget de Cloudflare y en TURNSTILE_HOSTNAMES_NATIVOS de la API; los orígenes resultantes
   (https://<dominio> en Android, capacitor://<dominio> en iOS) van en ORIGENES_NATIVOS. */
import type { CapacitorConfig } from '@capacitor/cli';

declare const process: { env: Record<string, string | undefined> };

const config: CapacitorConfig = {
  appId: 'com.fekascorp.camaronera',
  appName: 'Camaronera',
  webDir: 'www',
  server: {
    hostname: process.env['CAP_HOSTNAME'] ?? 'localhost',
    androidScheme: 'https'
  },
  android: { allowMixedContent: false }
};

export default config;
