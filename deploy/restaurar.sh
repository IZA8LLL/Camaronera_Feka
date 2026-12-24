#!/usr/bin/env bash
# Restauración de MongoDB (DB-06). Uso:  bash deploy/restaurar.sh deploy/respaldos/<archivo>.archive.gz
# Reemplaza by_fekas_corp_db por el contenido del respaldo (colecciones, índices y validadores).
# Antes hace un respaldo de lo que hay, para poder deshacerla, y detiene la API mientras restaura.
# Después aplica las migraciones, por si el respaldo es de una versión anterior.
# Pide escribir RESTAURAR; sin terminal, CONFIRMAR=RESTAURAR en el entorno.
set -euo pipefail
[ -n "${1:-}" ] || { echo "Uso: bash deploy/restaurar.sh <archivo de respaldo>"; exit 1; }
origen="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
[ -s "$origen" ] || { echo "No existe o está vacío: $1"; exit 1; }
gzip -t "$origen" 2>/dev/null || { echo "El respaldo está dañado o incompleto: $1"; exit 1; }
cd "$(dirname "$0")"
. mongo/comun.sh

echo "Se reemplazarán TODOS los datos de by_fekas_corp_db por los de $(basename "$origen")."
confirmacion="${CONFIRMAR:-}"
[ -n "$confirmacion" ] || read -r -p "Escriba RESTAURAR para continuar: " confirmacion
[ "$confirmacion" = "RESTAURAR" ] || { echo "Cancelado: no se tocó nada."; exit 1; }

echo "1/4 Respaldo de lo actual, por si hay que deshacer:"
bash respaldar.sh

api_en_marcha="$(dc ps -q api 2>/dev/null || true)"
if [ -n "$api_en_marcha" ]; then echo "2/4 Deteniendo la API"; dc stop api; else echo "2/4 La API no estaba en marcha"; fi

echo "3/4 Restaurando"
# Se vacía la base primero: --drop solo reemplaza las colecciones que trae el respaldo y dejaría las
# creadas después. La clave llega por el entorno y se lee dentro del script, no en la línea de órdenes.
dc exec -T -e MONGO_ROOT_USER -e MONGO_ROOT_PASSWORD mongo mongosh --quiet \
  'mongodb://localhost/admin?tls=true&tlsCAFile=/certs/ca.pem' --eval '
    db.auth(process.env.MONGO_ROOT_USER, process.env.MONGO_ROOT_PASSWORD);
    db.getSiblingDB("by_fekas_corp_db").dropDatabase();' >/dev/null
mongo_herramienta mongorestore --archive --gzip --nsInclude 'by_fekas_corp_db.*' < "$origen"

# Un respaldo anterior a la última migración no tiene sus índices y la API se negaría a arrancar.
# Las migraciones solo añaden y se pueden repetir: se aplican siempre.
echo "4/4 Aplicando migraciones"
dc run --rm migrar
if [ -n "$api_en_marcha" ]; then echo "Arrancando la API"; dc up -d --wait --no-build api; else echo "La API sigue detenida."; fi
echo "Restauración terminada."
