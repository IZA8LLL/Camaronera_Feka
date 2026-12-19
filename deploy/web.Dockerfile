# Imagen de la web (OPS-03): compila Angular y la sirve con Caddy, que además hace de proxy TLS.
# Contexto de construcción: la raíz del repositorio (el .dockerignore de la raíz solo deja pasar
# frontend/ y deploy/Caddyfile). Funciona también sin buildx.
FROM node:24-slim AS compilacion
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ .
RUN npx ng build --configuration production

FROM caddy:2-alpine
COPY --from=compilacion /app/dist/camaronera-frontend/browser /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile
