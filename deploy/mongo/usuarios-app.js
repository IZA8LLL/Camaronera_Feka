/* Rol y usuarios de MongoDB para producción (OPS-03, SEC-10). Repetible.
   Se ejecuta con una sesión de administrador ya autenticada:
     - lo carga deploy/mongo/iniciar.js en el entorno con Docker;
     - en un servidor propio: MONGO_APP_PASSWORD=… MONGO_MIGRADOR_PASSWORD=… \
         mongosh "mongodb://<host>/admin" -u <administrador> -p --file deploy/mongo/usuarios-app.js
   (En Atlas los roles personalizados se crean desde la consola con estos mismos privilegios.)

   camaronera_api       → la API. Lee y escribe datos, pero en logs_auditoria solo consulta e inserta:
                          no puede modificar ni borrar la auditoría. No crea índices ni cambia validadores.
   camaronera_migrador  → db:migrar, bootstrap y db:recifrar. readWrite y dbAdmin, solo en esta base. */
const BASE = 'by_fekas_corp_db';
const ROL = 'camaronera_api_rol';

// Todas las colecciones que usa el código, salvo la auditoría. Si se añade una, se vuelve a ejecutar esto.
const COLECCIONES = [
  'bodegas', 'ciclos_cultivo', 'clientes_empacadoras', 'consumo_alimento_diario', 'control_calidad_cosecha',
  'cosechas_pesca', 'cuentas_por_pagar_cobrar', 'facturas_venta', 'granjas_camaroneras', 'insumos_productos',
  'limites_peticiones', 'lotes_inventario', 'movimientos_kardex', 'muestreos_biometricos', 'nomina_empleados_campo',
  'operaciones_idempotentes', 'ordenes_compra', 'pagos_cuentas', 'parametros_agua', 'permisos', 'piscinas_estanques',
  'planes_alimentacion', 'proveedores', 'registro_mortalidad', 'roles', 'sesiones_activas', 'siembras_larvas', 'usuarios'
];

const privileges = [
  { resource: { db: BASE, collection: '' }, actions: ['listCollections'] },
  ...COLECCIONES.map(collection => ({
    resource: { db: BASE, collection },
    actions: ['find', 'insert', 'update', 'remove', 'listIndexes', 'createCollection']
  })),
  { resource: { db: BASE, collection: 'logs_auditoria' }, actions: ['find', 'insert', 'listIndexes', 'createCollection'] }
];

const admin = db.getSiblingDB('admin');
if (admin.getRole(ROL)) { admin.updateRole(ROL, { privileges, roles: [] }); print(`Rol ${ROL} actualizado.`); }
else { admin.createRole({ role: ROL, privileges, roles: [] }); print(`Rol ${ROL} creado.`); }

function guardarUsuario(usuario, pwd, roles) {
  if (!pwd || pwd.length < 20) throw new Error(`Falta la contraseña de ${usuario} (al menos 20 caracteres)`);
  if (admin.getUser(usuario)) { admin.updateUser(usuario, { pwd, roles }); print(`Usuario ${usuario} actualizado.`); }
  else { admin.createUser({ user: usuario, pwd, roles }); print(`Usuario ${usuario} creado.`); }
}
guardarUsuario('camaronera_api', process.env.MONGO_APP_PASSWORD, [{ role: ROL, db: 'admin' }]);
guardarUsuario('camaronera_migrador', process.env.MONGO_MIGRADOR_PASSWORD,
  [{ role: 'readWrite', db: BASE }, { role: 'dbAdmin', db: BASE }]);
