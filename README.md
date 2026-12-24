# By Fekas Corp. — ERP Camaronera

Proyecto académico para registrar y consultar operaciones de granjas camaroneras: piscinas, ciclos de cultivo, calidad de agua, muestreos, alimentación, inventario y compras.

## Estructura

- `backend/`: API Express, autenticación, autorización y persistencia en MongoDB.
- `frontend/`: aplicación Angular, páginas, servicios y estilos.
- `mobile/`: app de campo con Ionic y Capacitor; registra agua y muestreos aunque no haya señal (vea `mobile/README.md`).
- `packages/contratos/`: reglas de validación de cada petición. La API las aplica y la web y la app toman de ellas sus tipos.
- `packages/client-core/`: cliente HTTP, sesión y cola sin conexión, compartidos por la web y la app; no usa nada propio del navegador.
- `docs/MODELADO_BASE_DATOS.md`: modelo de datos.
- `specs/`: especificaciones funcionales del proyecto.

Los informes internos de auditoría y las evidencias locales se mantienen fuera del repositorio mediante `.gitignore`. El código de seguridad, las pruebas y la configuración de ejemplo sí se versionan.

## Desarrollo local

Requisitos: Node.js y una instancia de MongoDB compatible con las transacciones utilizadas por la API. Configure `backend/.env` a partir de `backend/.env.example`; no use los valores de ejemplo como credenciales reales.

En dos terminales:

```bash
npm ci --prefix packages/contratos   # una vez: la API y la web lo necesitan
cd backend
npm ci
npm run dev
```

```bash
cd frontend
npm ci
npm run dev
```

El frontend usa Angular CLI en `http://localhost:5173` y redirige `/auth`, `/api` y `/health` al backend local mediante `frontend/proxy.conf.json`. Los comandos de la raíz delegan en los paquetes: `npm run dev`, `npm run build`, `npm test` y `npm run test:e2e`.

## Probar sin tocar la base real

Para trabajar con el MongoDB instalado en el equipo (datos que se quedan):

1. `sudo bash backend/scripts/mongo-replica-local.sh` convierte el servicio en un replica set de un nodo (las transacciones lo exigen) y crea el usuario `camaronera_app`, con acceso solo a `by_fekas_corp_db`. Guarda una copia de `/etc/mongod.conf` y la restaura si MongoDB no arranca.
2. `MONGO_URI` en `backend/.env` apunta a `mongodb://camaronera_app:…@127.0.0.1:27017/by_fekas_corp_db?replicaSet=rs0&authSource=admin`.
3. `cd backend && npm run db:poblar` hace la instalación inicial, las migraciones y carga datos de prueba. Solo actúa sobre una base local sin usuarios; el acceso del administrador queda en `backend/.local/acceso.txt`.

`cd backend && npm run dev:local` levanta la API con una MongoDB temporal en esta máquina, datos de muestra y 40 piscinas trazadas. No usa la base de `.env` y todo se pierde al cerrar. El usuario y la contraseña de cada ejecución quedan en `backend/.local/acceso-temporal.txt` (así no se pisa el acceso de la base local persistente). La web se abre aparte con `cd frontend && npm run dev`.

## Mapa de piscinas

La pantalla `#/mapa` muestra cada piscina sobre imagen de satélite. Los contornos se guardan como polígonos GeoJSON (`[longitud, latitud]`) en `piscinas_estanques.geometria`, con índice `2dsphere`.

| Ruta | Uso | Permiso |
| --- | --- | --- |
| `GET /api/mapa` | Piscinas trazadas, granjas y pendientes de trazar | `piscinas:leer` |
| `GET /api/mapa/cercanas?lng=&lat=&radio_m=` | Piscinas cercanas a una posición; distancia 0 si está dentro | `piscinas:leer` |
| `PUT /api/piscinas/:id/trazado` | Guardar un contorno; rechaza cruces y superposiciones | `piscinas:editar` |
| `DELETE /api/piscinas/:id/trazado` | Quitar el contorno sin tocar la ficha | `piscinas:editar` |
| `POST /api/mapa/trazado-automatico` | Ubicar de forma aproximada las que faltan | `piscinas:editar` |

En una base que ya existe, `npm run mapa:preparar` (en `backend`) muestra lo que falta sin escribir nada; con `-- --aplicar` añade el índice, el permiso y, si la colección tiene un validador estricto, los campos nuevos.

Las imágenes de fondo vienen de Esri y OpenStreetMap y necesitan internet. Antes de publicar la aplicación hay que revisar las condiciones de uso de ambos servicios.

## Compras, pagos y accesos

Reglas que aplica el servidor (la web solo las refleja):

- **Quien registra no aprueba.** Una orden de compra, un plan, un análisis de calidad o una nómina los aprueba otra persona, también si quien los creó es administrador. Nadie aprueba ni paga su propia nómina.
- **Compras.** Una orden pasa de `borrador` a `aprobada` y luego a `recibida`. Al recibirla se crea un lote por línea, con su código y vencimiento, y su entrada en el kardex. La recepción es completa; no hay recepciones parciales. Una cuenta por pagar exige una orden aprobada o recibida, y cada orden o factura admite una sola cuenta.
- **Pagos.** Cada abono queda en `pagos_cuentas` con monto, saldo anterior y posterior, medio y referencia, y se consulta en «Ver abonos».
- **Ventas.** Una cosecha se puede vender por partes indicando los kilos; sin kilos, la factura cubre la cosecha entera. No se vende más de lo cosechado.
- **Alimentación.** Solo se consumen lotes vigentes de la granja de la piscina cuyo producto sea de categoría `balanceado`.
- **Sesiones.** Reutilizar un token de renovación ya usado, pasados 30 segundos, cierra la sesión. Ninguna sesión dura más de 30 días. Cambiar la contraseña (en `#/cuenta`, mínimo 14 caracteres) cierra las demás sesiones.
- **Usuarios.** `#/usuarios` (permiso `usuarios:gestionar`) da de alta, asigna roles, granjas y piscinas, desactiva y fija contraseñas temporales. Nadie cambia su propio acceso; solo un administrador concede el rol de administrador o modifica a otro administrador. Desactivar a alguien cierra sus sesiones.

En una base que ya existe, `npm run reglas:preparar` (en `backend`) informa sin escribir nada: los índices únicos que faltan, los duplicados que impedirían crearlos, los permisos `compras:aprobar`, `compras:recibir` y `usuarios:gestionar`, y los campos que pide un validador estricto. Con `-- --aplicar` hace los cambios; un índice cuyos datos tienen duplicados queda marcado como bloqueado y no se crea hasta corregirlos.

## Base de datos y despliegue

Los índices del modelo (`docs/MODELADO_BASE_DATOS.md`), los del mapa y los de las reglas de compras y pagos están versionados en `backend/src/db`. Un solo comando los revisa todos, junto con los permisos nuevos y los validadores que haya que ampliar:

```bash
cd backend && npm run db:migrar
cd backend && npm run db:migrar -- --aplicar
```

El primero solo informa. El segundo aplica lo pendiente; es repetible y solo añade, así que puede formar parte de cada despliegue. Termina con código 2 si algún índice único queda bloqueado por datos repetidos o porque ya existe con otra definición: esos casos los revisa una persona. `mapa:preparar` y `reglas:preparar` siguen disponibles para aplicar solo su parte.

- **Arranque.** La API comprueba que los índices estén. En desarrollo avisa; en producción no arranca sin ellos.
- **Instalación inicial.** `npm run bootstrap` aplica las migraciones y crea permisos, rol y usuario en una sola transacción: si algo falla, no deja nada a medias.
- **Esquema real.** `npm run db:exportar-esquema` guarda en `backend/.local/` los índices y validadores de la base configurada, sin copiar documentos, para compararlos con el código.
- **Datos de muestra.** `npm run seed` y `npm run seed:mapa` solo escriben en una base de esta máquina. Para una base remota de pruebas hace falta `SEED_PERMITIR_REMOTO=si`; en producción nunca.
- **Salud.** `GET /health` dice si el proceso está vivo. `GET /health/ready` responde 503 si la base no contesta: es el que debe consultar el balanceador. Con la base caída la API responde 503 en lugar de 401, y la web conserva la sesión.
- **Correo único.** Un correo identifica a una sola persona en todo el sistema. Si una base antigua tiene el mismo correo en dos empresas, `db:migrar` marca ese índice como bloqueado hasta que se corrija.
- **Datos cifrados.** RUC, cuentas bancarias y cédulas se cifran con la clave `ENCRYPTION_KEY_BASE64`, y cada valor guarda qué clave usó. Para cambiarla, ponga la nueva en `ENCRYPTION_KEY_BASE64` y la anterior en `ENCRYPTION_KEYS_ANTERIORES`; después ejecute `npm run db:recifrar -- --aplicar` (sin `--aplicar` solo cuenta) y retire la anterior cuando diga que no queda nada. Ver un dato cifrado (`GET /api/datos-protegidos/:recurso/:id`) exige el permiso `<recurso>:revelar` y queda en la auditoría.
- **Auditoría.** Quedan registrados los inicios de sesión (correctos y fallidos), los cierres de sesión, cada respuesta 403 y cada consulta de un dato cifrado.
- **Registros.** La API escribe una línea JSON por evento, con el identificador de la petición (`X-Request-Id`, que también recibe el cliente y aparece en los errores 500), la ruta sin identificadores, el estado y la duración. No registra correos, contraseñas, tokens ni cuerpos.
- **Cierre ordenado.** Ante `SIGTERM` o `SIGINT` la API deja de aceptar conexiones, `/health/ready` pasa a 503, termina lo que está en curso (hasta 25 s) y cierra MongoDB.
- **Límites.** El login admite 5 intentos por IP y correo, 20 fallidos por IP y 10 fallidos por correo cada 15 minutos. En producción los contadores se guardan en MongoDB, así que valen para todas las instancias (`LIMITES_COMPARTIDOS`, `LIMITE_IP_POR_MINUTO`).

## Despliegue con Docker

En `deploy/` está todo lo necesario para un servidor con Docker y Docker Compose: MongoDB con replica set, TLS y contraseña; la API; y Caddy, que sirve la web, pone HTTPS y reenvía la API.

1. Copie `deploy/.env.example` como `deploy/.env` y complete los valores (el archivo explica cómo generarlos). `DOMINIO=localhost` con `TLS_CADDY=internal` sirve para un ensayo en el propio equipo; Turnstile necesita un widget creado para ese dominio.
2. Despliegue: `bash deploy/desplegar.sh`. Construye las imágenes con la etiqueta del commit, prepara MongoDB (rol y usuarios incluidos), aplica las migraciones con su propia cuenta y reemplaza la API y la web cuando están sanas.
3. Instalación inicial, una sola vez: con `BOOTSTRAP_EMAIL` y `BOOTSTRAP_PASSWORD` en `deploy/.env`, `docker compose -f deploy/compose.yml run --rm migrar node src/server.js bootstrap` (con `VERSION` igual a la de `deploy/.version-actual`).
4. Reversión: `bash deploy/revertir.sh` vuelve a la versión anterior con sus imágenes ya construidas. La base no se toca: las migraciones solo añaden, así que el código anterior funciona con ella.
5. Respaldos: `bash deploy/respaldar.sh` guarda la base comprimida en `deploy/respaldos/` (fuera de Git), comprueba que el archivo está completo y borra los de más de `RETENCION_DIAS` días (14). Prográmelo a diario con cron (el script trae el ejemplo) y defina `RESPALDO_COPIAR` para sacar cada copia del servidor: un respaldo que solo vive en él se pierde con él. Con respaldo diario se pierde como mucho un día de registros.
6. Restauración: `bash deploy/restaurar.sh deploy/respaldos/<archivo>` pide escribir RESTAURAR, respalda lo que hay, detiene la API, deja la base igual al respaldo, aplica las migraciones y vuelve a arrancar la API. Pruébela de vez en cuando en un servidor de ensayo: un respaldo que nunca se restauró no está comprobado.

Recursos: cada servicio tiene tope de memoria (API 512 MB, MongoDB 1 GB, web 256 MB; se cambian en `deploy/.env`) y sus registros rotan a 5 archivos de 10 MB. La web envía una política de seguridad de contenido (CSP) que solo admite scripts propios y los de Turnstile; la integración continua rechaza una compilación con scripts en línea.

Cuentas de MongoDB (`deploy/mongo/usuarios-app.js`): `camaronera_api` puede leer y escribir los datos, pero en `logs_auditoria` solo consulta e inserta, y no crea índices; `camaronera_migrador` aplica migraciones, bootstrap y recifrado. En producción la API se niega a arrancar si faltan índices. En Atlas, cree el mismo rol desde la consola con los privilegios de ese archivo.

## Verificación

```bash
cd backend && npm test
cd packages/client-core && npm test   # sesión nativa y cola sin conexión
cd frontend && npm run calidad         # código enredado, recursividad, duplicados (incluye packages y mobile)
cd frontend && npm run build
cd mobile && npm run build
cd frontend && npm run test:e2e        # interfaz con la API simulada
cd frontend && npm run test:e2e:real   # recorridos reales: web, API y MongoDB temporal
```

Las pruebas de autorización del backend crean una base temporal con datos sintéticos. Las pruebas de interfaz simulan la API. Consulte `backend/README.md` y `frontend/README.md` para detalles de cada aplicación.
