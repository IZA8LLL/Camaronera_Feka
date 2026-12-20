# Imagen de la API (OPS-03). La construye deploy/desplegar.sh; también sirve para las migraciones.
# Contexto de construcción: la raíz del repositorio, porque la API valida con packages/contratos
# (ION-06). El .dockerignore de la raíz deja fuera secretos, pruebas y node_modules.
FROM node:24-slim AS dependencias
WORKDIR /app
COPY packages/contratos/package.json packages/contratos/package-lock.json ./packages/contratos/
RUN npm ci --omit=dev --prefix packages/contratos
COPY backend/package.json backend/package-lock.json ./backend/
RUN npm ci --omit=dev --prefix backend && npm cache clean --force

FROM node:24-slim
ENV NODE_ENV=production
# Misma estructura que el repositorio: backend/src requiere ../../../packages/contratos.
WORKDIR /app/backend
COPY --from=dependencias /app/packages/contratos/node_modules /app/packages/contratos/node_modules
COPY packages/contratos/package.json packages/contratos/index.js /app/packages/contratos/
COPY --from=dependencias /app/backend/node_modules ./node_modules
COPY backend/package.json ./
COPY backend/src ./src
COPY backend/scripts ./scripts
# Los adjuntos van fuera del código, en un volumen.
RUN mkdir -p /datos/adjuntos && chown node:node /datos/adjuntos
ENV PRIVATE_UPLOAD_DIR=/datos/adjuntos
USER node
EXPOSE 3000
# /health/ready responde 503 si la base no contesta o si el proceso está cerrando.
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# Node recibe SIGTERM directamente (sin npm de por medio) para cerrar de forma ordenada.
CMD ["node", "src/server.js"]
