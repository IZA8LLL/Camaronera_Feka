# Funciones comunes de deploy/respaldar.sh y deploy/restaurar.sh. Se carga con «.», no se ejecuta.
# ARCHIVO_ENV (por omisión .env) y COMPOSE_PROJECT_NAME permiten probar los scripts contra otro entorno.
ARCHIVO_ENV="${ARCHIVO_ENV:-.env}"
[ -f "$ARCHIVO_ENV" ] || { echo "Falta deploy/.env: copie deploy/.env.example y complete los valores."; exit 1; }
RESPALDOS="${RESPALDOS:-respaldos}"
# Compose valida el archivo entero y exige VERSION aunque estas tareas solo usen mongo.
export VERSION="${VERSION:-$(cat .version-actual 2>/dev/null || echo sin-version)}"

dc() { docker compose --env-file "$ARCHIVO_ENV" "$@"; }

# Solo se leen las dos variables de la cuenta raíz, sin ejecutar el archivo .env.
leer_env() { grep -E "^$1=" "$ARCHIVO_ENV" | tail -n 1 | cut -d= -f2-; }
MONGO_ROOT_USER="$(leer_env MONGO_ROOT_USER)"
MONGO_ROOT_PASSWORD="$(leer_env MONGO_ROOT_PASSWORD)"
export MONGO_ROOT_USER MONGO_ROOT_PASSWORD
[ -n "$MONGO_ROOT_USER" ] && [ -n "$MONGO_ROOT_PASSWORD" ] || { echo "Faltan MONGO_ROOT_USER o MONGO_ROOT_PASSWORD en $ARCHIVO_ENV."; exit 1; }

# mongo_herramienta <mongodump|mongorestore> [argumentos...]
# Corre dentro del contenedor de mongo, con TLS (las Database Tools lo llaman --ssl) y la cuenta raíz. La contraseña pasa como variable
# de entorno (sin valor en la línea de órdenes) a un archivo temporal con permisos 600, así no aparece
# en la lista de procesos del servidor ni del contenedor.
mongo_herramienta() {
  dc exec -T -e MONGO_ROOT_USER -e MONGO_ROOT_PASSWORD mongo sh -c '
    umask 077; conf=$(mktemp); trap "rm -f \"$conf\"" EXIT
    printf "password: \"%s\"\n" "$MONGO_ROOT_PASSWORD" > "$conf"
    herramienta=$1; shift
    "$herramienta" --config "$conf" --username "$MONGO_ROOT_USER" --authenticationDatabase admin \
      --host localhost --ssl --sslCAFile /certs/ca.pem --quiet "$@"' sh "$@"
}
