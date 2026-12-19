#!/usr/bin/env bash
# Reversión (OPS-03). Uso:  bash deploy/revertir.sh [versión]   (por omisión, la anterior a la actual)
# Vuelve a poner en marcha las imágenes ya construidas de esa versión, sin compilar nada.
# La base no se toca: las migraciones solo añaden índices y campos, así que el código anterior funciona
# con ella. Si una migración llegara a cambiar datos, su nota de versión dirá cómo deshacerla.
set -euo pipefail
cd "$(dirname "$0")"
[ -f .env ] || { echo "Falta deploy/.env"; exit 1; }
VERSION="${1:-$(cat .version-anterior 2>/dev/null || true)}"
[ -n "$VERSION" ] || { echo "No hay versión anterior registrada; indique una: bash deploy/revertir.sh <versión>"; exit 1; }
for imagen in camaronera-api camaronera-web; do
  docker image inspect "$imagen:$VERSION" >/dev/null 2>&1 || { echo "No existe la imagen $imagen:$VERSION en este servidor."; exit 1; }
done
export VERSION
ACTUAL="$(cat .version-actual 2>/dev/null || true)"
echo "Volviendo a la versión $VERSION${ACTUAL:+ (en marcha: $ACTUAL)}"
docker compose up -d --wait --no-build api web
[ -n "$ACTUAL" ] && echo "$ACTUAL" > .version-anterior
echo "$VERSION" > .version-actual
echo "Versión $VERSION en marcha."
