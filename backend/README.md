# By Fekas Corp. — Backend API (ERP Camaronera)

API REST desarrollada en Node.js, Express y Mongoose para piscinas, parámetros de agua, muestreos, alimentación con Kardex y compras.

---

## Controles de seguridad implementados

1. **Aislamiento por tenant (AsyncLocalStorage):**
   - Los modelos operativos con `tenantScope` filtran por tenant y asignaciones. Las consultas directas a colecciones requieren filtros explícitos.
2. **Autenticación:**
   - Hashing de contraseñas con **Argon2id** (memoria 64MB, 3 iteraciones, paralelismo 1).
   - Tokens JWT: Access Token de corta duración (15 minutos) en memoria del navegador y Refresh Token rotativo en cookie `HttpOnly`, `Secure` en producción y `SameSite=Strict`.
3. **Cifrado en Reposo de Datos Sensibles:**
   - Cifrado simétrico autenticado **AES-256-GCM** para RUCs de proveedores y cuentas bancarias.
4. **Validación de entradas:**
   - DTOs validados con Zod, sanitización de claves MongoDB y bloqueo de `$where` en operaciones Mongoose.
5. **Control de acceso y tasa:**
   - Permisos RBAC por ruta, comprobación de granja/piscina/ciclo y límites de peticiones. El frontend obtiene la clave pública de Turnstile en `/auth/config` y el backend valida el desafío en producción.
6. **Integridad de Transacciones ACID:**
   - Descuento automático de inventario Kardex y registro de consumo de alimento mediante sesiones de transacción en MongoDB.

---

## Requisitos previos

- Node.js 22
- Base de datos en MongoDB Atlas (o réplica local) denominada `by_fekas_corp_db`

---

## Configuración (.env)

Cree `backend/.env` a partir de `backend/.env.example` y sustituya todos los valores de ejemplo por valores propios. La clave JWT debe tener al menos 32 caracteres aleatorios y la clave AES debe contener 32 bytes codificados en Base64. El archivo `.env` está excluido de Git.

Defina `NODE_ENV` explícitamente. En producción configure `APP_ORIGIN` con la URL HTTPS canónica, `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET` y `TURNSTILE_HOSTNAME` para ese dominio. `TRUST_PROXY_HOPS` debe coincidir con el número real de proxies confiables entre el cliente y Express; el proxy debe sobrescribir los encabezados `X-Forwarded-*` y bloquear el acceso directo al proceso Node. La redirección HTTPS usa `APP_ORIGIN`, no el encabezado `Host` recibido. Verifique esta topología en el entorno de despliegue.

---

## Instalación y ejecución

```bash
# 1. Instalar dependencias
npm install

# 2. Inicializar base de datos con usuario administrador (Bootstrap)
npm run bootstrap

# 3. Iniciar servidor en modo desarrollo
npm run dev

# 4. Iniciar en producción
npm start
```

---

## Endpoints de la API

### Autenticación (`/auth`)
- `POST /auth/login`: Autenticación con tenant, email, password y token de Turnstile. Retorna access_token y cookie de refresh.
- `POST /auth/refresh`: Renovación transparente del access_token mediante cookie de refresh.
- `POST /auth/nativo/login` y `POST /auth/nativo/refresh`: lo mismo para la app móvil, sin cookie. Exigen `X-Cliente: movil/x.y.z`. El refresh se devuelve en el cuerpo (`Cache-Control: no-store`), y en cada renovación la app envía `siguiente`, el secreto que quiere usar después (43 caracteres base64url). Si repite la misma petición porque perdió la respuesta, la sesión no se cierra. Un token de la web no sirve en estas rutas, ni uno de la app en las de la web.

### Versiones y clientes
- `/api/v1/...` es la ruta estable para clientes instalados; `/api/...` sigue funcionando para la web.
- `X-Cliente: movil/x.y.z` es opcional en la web. Si el valor es inválido se responde 400; si la versión es menor que `VERSION_MINIMA_MOVIL`, 426 con `version_minima`.
- CORS: `APP_ORIGIN` usa cookies; los orígenes de `ORIGENES_NATIVOS` no las usan. Cualquier otro origen no recibe cabeceras CORS.

### Rutas Protegidas (`/api`)
- `GET /api/me`: Información del usuario en sesión, permisos RBAC y asignación de granjas.
- `POST /api/logout`: Cierre de sesión e invalidación de tokens.
- `GET /api/granjas`: Granjas asignadas al usuario (`granjas:leer`).
- `GET /api/piscinas`: Lectura de estanques y últimas mediciones disponibles.
- `GET /api/ciclos/siguiente`: Consulta del siguiente código sin crear documentos (`piscinas:leer`).
- `POST /api/ciclos`: Creación explícita de un ciclo activo (`ciclos:crear`).
- `POST /api/muestreos`: Registro de biometría (peso, talla, cálculo de biomasa).
- `POST /api/parametros-agua`: Registro fisicoquímico (oxígeno, pH, salinidad, amonio) con detección de alertas.
- `POST /api/alimentacion`: Consumo de alimento diario y descuento atómico de inventario en Kardex.
- `GET /api/proveedores`: Listado de proveedores autorizados.
- `POST /api/proveedores`: Registro de proveedor con cifrado automático AES-256-GCM.
- `GET /api/ordenes`: Consulta de órdenes de compra con cálculo de IVA y totales.
- `POST /api/ordenes`: Emisión de nueva orden de compra.

---

## Estado del servicio
- `GET /health`: el proceso está vivo (no consulta la base).
- `GET /health/ready`: 200 si la base contesta, 503 si no. Es el control para el balanceador.

## Verificación

`npm test` ejecuta las pruebas de validación, autorización y rotación de sesión con MongoDB temporal. La CI comprueba sintaxis JavaScript, pruebas y auditoría de dependencias. En el backend bloquea alertas moderadas o superiores; en el frontend bloquea alertas altas o críticas. La CI del frontend compila Angular y ejecuta Playwright en Chromium.
