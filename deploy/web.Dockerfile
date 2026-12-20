# Imagen de la web (OPS-03): compila Angular y la sirve con Caddy, que además hace de proxy TLS.
# Contexto de construcción: la raíz del repositorio (el .dockerignore de la raíz deja fuera secretos
# y node_modules). Funciona también sin buildx.
FROM node:24-slim AS compilacion
# Los tipos de las peticiones salen de packages/contratos (ION-06): ng build los comprueba.
WORKDIR /app
COPY packages/contratos/package.json packages/contratos/package-lock.json ./packages/contratos/
RUN npm ci --prefix packages/contratos
COPY packages/contratos/ ./packages/contratos/
# El cliente HTTP compartido con la app (ION-03): sin dependencias propias.
COPY packages/client-core/src/ ./packages/client-core/src/
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ .
RUN npx ng build --configuration production

FROM caddy:2-alpine
COPY --from=compilacion /app/frontend/dist/camaronera-frontend/browser /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile
