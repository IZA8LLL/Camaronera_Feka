#!/usr/bin/env bash
# Despliegue (OPS-03). Uso:  bash deploy/desplegar.sh [versión]
#   1. construye las imágenes de API y web con la etiqueta de la versión (por omisión, el commit actual);
#   2. prepara MongoDB (certificados, replica set, rol y usuarios) si hace falta;
#   3. aplica las migraciones con la cuenta de migración (solo añaden: la versión anterior sigue funcionando);
#   4. reemplaza API y web y espera a que respondan sanas.
# Si algo falla, lo que estaba en marcha sigue en marcha. Para volver a la versión anterior: deploy/revertir.sh
set -euo pipefail
cd "$(dirname "$0")"
[ -f .env ] || { echo "Falta deploy/.env: copie deploy/.env.example y complete los valores."; exit 1; }
grep -q 'cambie-esto' .env && { echo "deploy/.env aún tiene valores de ejemplo (cambie-esto)."; exit 1; }

if [ -n "${1:-}" ]; then VERSION="$1"
else
  VERSION="$(git rev-parse --short HEAD)"
  git diff --quiet HEAD -- ../backend ../frontend ../deploy || VERSION="$VERSION-local-$(date +%Y%m%d%H%M%S)"
fi
export VERSION
ACTUAL="$(cat .version-actual 2>/dev/null || true)"
echo "Desplegando la versión $VERSION${ACTUAL:+ (en marcha: $ACTUAL)}"

docker compose build api web
docker compose up -d --wait mongo
docker compose up mongo-init --exit-code-from mongo-init
docker compose run --rm migrar
docker compose up -d --wait --no-build api web

if [ -n "$ACTUAL" ] && [ "$ACTUAL" != "$VERSION" ]; then echo "$ACTUAL" > .version-anterior; fi
echo "$VERSION" > .version-actual
echo "Versión $VERSION en marcha.${ACTUAL:+ Para volver a $ACTUAL: bash deploy/revertir.sh}"
