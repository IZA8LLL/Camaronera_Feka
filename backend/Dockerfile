# Imagen de la API (OPS-03). La construye deploy/desplegar.sh; también sirve para las migraciones.
FROM node:24-slim AS dependencias
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=dependencias /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY scripts ./scripts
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
