#!/usr/bin/env bash
# Respaldo de MongoDB (DB-06). Uso:  bash deploy/respaldar.sh
#   1. vuelca by_fekas_corp_db con mongodump, comprimido, en deploy/respaldos/ (solo el dueño puede leerlo);
#   2. comprueba que el archivo está completo antes de darlo por bueno;
#   3. borra los respaldos de más de RETENCION_DIAS días (14 por omisión);
#   4. si RESPALDO_COPIAR está definido en el entorno, lo ejecuta con la ruta del archivo para sacar
#      la copia del servidor, por ejemplo:  RESPALDO_COPIAR='rclone copy "$1" remoto:camaronera'
#      Un respaldo que solo vive en este servidor se pierde junto con él.
# Diario con cron, por ejemplo a las 02:30:
#   30 2 * * * cd /ruta/del/repo && bash deploy/respaldar.sh >> deploy/respaldos/registro.log 2>&1
# Las cuentas de MongoDB no van en el respaldo: las crea de nuevo mongo-init (deploy/mongo/iniciar.js).
set -euo pipefail
cd "$(dirname "$0")"
. mongo/comun.sh
RETENCION_DIAS="${RETENCION_DIAS:-14}"

umask 077
mkdir -p "$RESPALDOS"
chmod 700 "$RESPALDOS"
archivo="$(cd "$RESPALDOS" && pwd)/camaronera-$(date -u +%Y%m%dT%H%M%SZ).archive.gz"

# Se escribe con otro nombre y se renombra al final: un volcado cortado nunca parece un respaldo bueno.
# Si algo falla a medias, el archivo parcial se borra al salir.
trap 'rm -f "$archivo.parcial"' EXIT
mongo_herramienta mongodump --db by_fekas_corp_db --archive --gzip > "$archivo.parcial"
[ -s "$archivo.parcial" ] || { echo "El volcado salió vacío."; exit 1; }
# gzip -t recorre el archivo entero: un volcado cortado falla aquí (mongorestore --dryRun no lo detecta).
gzip -t "$archivo.parcial" 2>/dev/null || { echo "El volcado está incompleto; no se guardó."; exit 1; }
mv "$archivo.parcial" "$archivo"
echo "Respaldo: $archivo ($(du -h "$archivo" | cut -f1))"

# Solo archivos con el nombre de estos respaldos, dentro de su carpeta.
find "$RESPALDOS" -maxdepth 1 -type f -name 'camaronera-*.archive.gz' -mtime +"$RETENCION_DIAS" -print -delete |
  sed 's/^/Borrado por antigüedad: /'

if [ -n "${RESPALDO_COPIAR:-}" ]; then
  bash -c "$RESPALDO_COPIAR" copiar "$archivo"
  echo "Copia fuera del servidor: hecha."
else
  echo "Aviso: RESPALDO_COPIAR no está definido; el respaldo solo está en este servidor."
fi
