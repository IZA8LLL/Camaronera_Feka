#!/usr/bin/env bash
# Prepara el MongoDB instalado en este equipo para la aplicación, sin necesitar la contraseña actual:
#   1. arranca MongoDB un momento sin contraseña (solo escucha en 127.0.0.1);
#   2. lo convierte en un replica set de un nodo (las transacciones de pagos e inventario lo exigen);
#   3. crea o restablece un usuario administrador global (opcional) y el usuario camaronera_app;
#   4. vuelve a activar la contraseña, ahora con la llave interna que exige el replica set.
# Uso: sudo bash backend/scripts/mongo-replica-local.sh
# Repetible. Parte siempre de la copia original de /etc/mongod.conf y, si MongoDB no arranca, la restaura.
set -euo pipefail

CONF=/etc/mongod.conf
ORIGINAL="$CONF.antes-replica"
LLAVE=/etc/mongod.keyfile
REPLICA=rs0
BASE=by_fekas_corp_db
USUARIO_APP=camaronera_app
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CLAVE_APP="$DIR/.local/mongo-app.txt"

[ "$(id -u)" -eq 0 ] || { echo "Ejecútelo con sudo: sudo bash $0"; exit 1; }
[ -f "$CONF" ] || { echo "No existe $CONF"; exit 1; }
[ -s "$CLAVE_APP" ] || { echo "Falta $CLAVE_APP, con la contraseña del usuario de la aplicación"; exit 1; }
command -v mongosh >/dev/null || { echo "Falta mongosh"; exit 1; }
grep -qE '^[[:space:]]+bindIp:[[:space:]]*127\.0\.0\.1[[:space:]]*$' "${ORIGINAL}" 2>/dev/null || grep -qE '^[[:space:]]+bindIp:[[:space:]]*127\.0\.0\.1[[:space:]]*$' "$CONF" \
  || { echo "MongoDB no escucha solo en 127.0.0.1; no se apaga la contraseña ni un momento. Revise net.bindIp."; exit 1; }

# Datos que se piden antes de tocar nada
read -rp "Usuario administrador global a crear o restablecer (Enter para no tocar ninguno): " ADMIN
if [ -n "$ADMIN" ]; then
  read -rsp "Contraseña para $ADMIN: " ADMIN_PWD; echo
  read -rsp "Repítala: " ADMIN_PWD2; echo
  [ "$ADMIN_PWD" = "$ADMIN_PWD2" ] || { echo "Las contraseñas no coinciden; no se cambió nada."; exit 1; }
  [ "${#ADMIN_PWD}" -ge 8 ] || { echo "Use al menos 8 caracteres; no se cambió nada."; exit 1; }
fi

[ -f "$ORIGINAL" ] || cp -p "$CONF" "$ORIGINAL"
if [ ! -f "$LLAVE" ]; then
  openssl rand -base64 756 > "$LLAVE"
  chown mongodb:mongodb "$LLAVE"
  chmod 400 "$LLAVE"
fi

# La configuración original sin la sección security, más el replica set.
sin_seguridad() {
  awk '/^security:/ { fuera = 1; next } fuera && /^[^[:space:]#]/ { fuera = 0 } !fuera' "$ORIGINAL" \
    | awk '/^replication:/ { fuera = 1; next } fuera && /^[^[:space:]#]/ { fuera = 0 } !fuera'
  printf '\nreplication:\n  replSetName: %s\n' "$REPLICA"
}

esperar_mongo() {
  for _ in $(seq 1 40); do
    mongosh --quiet --eval 'db.runCommand({ ping: 1 }).ok' >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

reiniciar_o_restaurar() {
  systemctl restart mongod || true
  if ! esperar_mongo; then
    echo "MongoDB no arrancó ($1). Se restaura la configuración original."
    cp -p "$ORIGINAL" "$CONF"
    systemctl restart mongod || true
    echo "Revise: journalctl -u mongod -n 50   y   /var/log/mongodb/mongod.log"
    exit 1
  fi
}

# Si algo falla a partir de aquí, nunca se deja MongoDB sin contraseña.
restaurar_si_falla() {
  if [ "${FINALIZADO:-0}" != 1 ]; then
    echo "Hubo un error: se restaura la configuración original, con contraseña."
    cp -p "$ORIGINAL" "$CONF"
    systemctl restart mongod || true
  fi
}
trap restaurar_si_falla EXIT

echo "1/3 Arrancando MongoDB sin contraseña, solo en 127.0.0.1..."
sin_seguridad > "$CONF"
reiniciar_o_restaurar "sin contraseña"

echo "2/3 Replica set y usuarios..."
JS="$(mktemp)"
cat > "$JS" <<'FIN'
let estado = null;
try { estado = rs.status(); } catch (error) { if (error.codeName !== 'NotYetInitialized') throw error; }
if (estado) print('   El replica set ya estaba iniciado.');
else {
  rs.initiate({ _id: process.env.REPLICA, members: [{ _id: 0, host: '127.0.0.1:27017' }] });
  print('   Replica set iniciado.');
}
for (let i = 0; i < 30 && !db.hello().isWritablePrimary; i++) sleep(1000);
if (!db.hello().isWritablePrimary) throw new Error('El nodo no llegó a primario; revise rs.status()');

const admin = db.getSiblingDB('admin');
function guardar(usuario, pwd, roles, nota) {
  if (admin.getUser(usuario)) { admin.updateUser(usuario, { pwd, roles }); print(`   Usuario ${usuario} restablecido (${nota}).`); }
  else { admin.createUser({ user: usuario, pwd, roles }); print(`   Usuario ${usuario} creado (${nota}).`); }
}
if (process.env.ADMIN) guardar(process.env.ADMIN, process.env.ADMIN_PWD, [{ role: 'root', db: 'admin' }], 'administrador de todo el servidor');
const base = process.env.BASE;
guardar(process.env.USUARIO_APP, process.env.MONGO_APP_PWD,
  [{ role: 'readWrite', db: base }, { role: 'dbAdmin', db: base }], `solo ${base}`);
const colecciones = db.getSiblingDB(base).getCollectionNames().length;
print(colecciones ? `   Atención: ${base} ya tiene ${colecciones} colecciones; no se tocaron.` : `   La base ${base} está vacía y lista.`);
FIN
REPLICA="$REPLICA" BASE="$BASE" USUARIO_APP="$USUARIO_APP" MONGO_APP_PWD="$(cat "$CLAVE_APP")" \
  ADMIN="${ADMIN:-}" ADMIN_PWD="${ADMIN_PWD:-}" \
  mongosh --quiet "mongodb://127.0.0.1:27017/admin?directConnection=true" --file "$JS"
rm -f "$JS"

echo "3/3 Activando de nuevo la contraseña, con la llave del replica set..."
{
  sin_seguridad
  printf '\nsecurity:\n  authorization: enabled\n  keyFile: %s\n' "$LLAVE"
} > "$CONF"
reiniciar_o_restaurar "con contraseña"

# Comprobación: sin usuario no se puede leer; con el de la app, sí.
if mongosh --quiet "mongodb://127.0.0.1:27017/$BASE?directConnection=true" --eval 'db.getCollectionNames()' >/dev/null 2>&1; then
  echo "Advertencia: se pudo leer sin usuario; revise la sección security de $CONF."
fi
mongosh --quiet \
  "mongodb://127.0.0.1:27017/$BASE?replicaSet=$REPLICA&authSource=admin" -u "$USUARIO_APP" -p "$(cat "$CLAVE_APP")" \
  --eval 'db.runCommand({ ping: 1 }).ok' >/dev/null || { echo "El usuario de la app no pudo entrar."; exit 1; }

FINALIZADO=1
echo
echo "Listo: replica set $REPLICA activo, contraseña activada y camaronera_app comprobado."
echo "Vuelva a Claude para crear la base, migrarla y cargar los datos de prueba."
