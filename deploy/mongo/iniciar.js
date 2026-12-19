/* Prepara el MongoDB del entorno con Docker (lo ejecuta el servicio mongo-init). Repetible.
   La primera vez no hay usuarios: la «excepción de localhost» permite iniciar el replica set y crear
   el administrador. Las siguientes, entra con ese administrador. */
const admin = db.getSiblingDB('admin');
const { MONGO_ROOT_USER: raiz, MONGO_ROOT_PASSWORD: claveRaiz } = process.env;
if (!raiz || !claveRaiz || claveRaiz.length < 20) throw new Error('Defina MONGO_ROOT_USER y MONGO_ROOT_PASSWORD (20 caracteres o más)');

let autenticado = false;
try { autenticado = admin.auth(raiz, claveRaiz).ok === 1; } catch { /* primera vez: aún no hay usuarios */ }

if (!autenticado) {
  try {
    rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: 'mongo:27017' }] });
    print('Replica set iniciado.');
  } catch (error) {
    if (error.codeName !== 'AlreadyInitialized') throw error;
  }
}
for (let i = 0; i < 60 && !db.hello().isWritablePrimary; i++) sleep(1000);
if (!db.hello().isWritablePrimary) throw new Error('El nodo no llegó a primario');

if (!autenticado) {
  admin.createUser({ user: raiz, pwd: claveRaiz, roles: [{ role: 'root', db: 'admin' }] });
  admin.auth(raiz, claveRaiz);
  print(`Administrador ${raiz} creado.`);
}

load('/scripts/usuarios-app.js');
