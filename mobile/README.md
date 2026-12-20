# App de campo (Ionic + Capacitor)

App para el personal en las piscinas. Muestra las piscinas y permite registrar la calidad del agua y los muestreos. Si no hay señal, los registros se guardan en el teléfono y se envían solos cuando vuelve la red.

Comparte con la web los contratos (`packages/contratos`) y el cliente de la API (`packages/client-core`). Lo propio del teléfono, como el llavero o el estado de la red, está en `src/app/plataforma.ts`.

También comparte el aspecto. `angular.json` carga la paleta, los componentes y las tarjetas de la web (`frontend/src/theme/tokens.css`, `components.css` y `pages.css`), y `scripts/iconos-web.mjs` copia sus iconos antes de `npm start` y `npm run build`. Un cambio de estilo en la web llega a la app sin tocarla. El modo oscuro usa la misma clave que la web. En `src/app/ui/movil.css` solo están los ajustes del teléfono: la barra de Ionic y los márgenes con la zona segura.

## Probar en el navegador

```bash
npm ci --prefix ../packages/contratos
npm ci
npm start                      # http://localhost:8100
```

La API local debe aceptar ese origen: en `backend/.env`, `ORIGENES_NATIVOS=http://localhost:8100`. La dirección de la API está en `src/entornos/entorno.ts`. En el navegador la sesión vive solo en memoria (el plugin de almacenamiento seguro usaría `localStorage` como respaldo), así que recargar la página pide entrar de nuevo. En el teléfono, el token de renovación va al Keychain (iOS) o al Keystore (Android).

## Compilar para Android o iOS

Hace falta Android Studio o Xcode, que no están en este repositorio.

```bash
npm run build                  # usa src/entornos/entorno.prod.ts: ponga ahí la URL real de la API
npx cap add android            # o ios; las carpetas generadas no se versionan
npm run cap:sync
npx cap open android
```

`CAP_HOSTNAME` (por defecto `localhost`) fija el origen del WebView: `https://<CAP_HOSTNAME>` en Android y `capacitor://<CAP_HOSTNAME>` en iOS. Ese origen va en `ORIGENES_NATIVOS` de la API, y el mismo nombre va en `TURNSTILE_HOSTNAMES_NATIVOS` y en el widget de Turnstile.

## Cómo funciona

- **Sesión (ION-01):** se entra por `/auth/nativo/login` y los datos se piden a `/api/v1`. No hay cookie: el token de renovación va al llavero. En cada renovación la app propone el secreto siguiente y lo guarda antes de enviarlo. Si se pierde la respuesta, repite la misma petición, aunque sea horas después, y la sesión sigue viva. Un token viejo presentado por otro, en cambio, cierra la sesión.
- **Sin conexión (ION-05):** cada registro tiene un identificador que viaja como `Idempotency-Key`, así que un reenvío no crea duplicados. La cola se detiene ante errores de red, 401, 429 o 5xx y lo intenta más tarde. Un 4xx de validación marca el registro como rechazado, y se puede descartar en «Pendientes». Solo se envían los registros del usuario que los hizo.
- **Versión (ION-07):** cada petición lleva `X-Cliente: movil/<versión>`. Si la API responde 426, la app pide actualizar.

## Limitaciones conocidas

- Probada en el navegador, con una API local y la red cortada a mano. No se ha probado aún en un teléfono real: falta comprobar el Keychain y el Keystore, Turnstile dentro del WebView y el modo avión de verdad.
- `entorno.prod.ts` tiene una URL de ejemplo (`api.camaronera.invalid`) que hay que reemplazar antes de publicar.
