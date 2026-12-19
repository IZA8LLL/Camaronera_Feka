'use strict';
/* Amplía las granjas de muestra con más piscinas y las traza en el mapa.
   Idempotente: no duplica piscinas ni cambia trazados existentes. */
const mongoose = require('mongoose');
const { trazarSinForma } = require('../src/controllers/mapa.controller');

const decimal = valor => mongoose.Types.Decimal128.fromString(valor.toFixed(2));
const POR_GRANJA = 8;
// Áreas y estados variados para que el plano se parezca a una camaronera real.
const AREAS = [3.2, 5.6, 4.1, 7.4, 2.5, 6.3, 4.8, 3.7];
const ESTADOS = ['activa', 'activa', 'activa', 'mantenimiento', 'activa', 'inactiva', 'activa', 'activa'];

async function sembrarPiscinasMapa(db) {
  const granjas = await db.collection('granjas_camaroneras').find({ codigo: /^GRA-/ }).sort({ codigo: 1 }).toArray();
  if (!granjas.length) throw new Error('No hay granjas de muestra; ejecute antes npm run seed');
  const ahora = new Date();
  let creadas = 0;

  for (const granja of granjas) {
    const prefijo = `PSC-G${Number(granja.codigo.match(/(\d+)$/)?.[1] || 0)}-`;
    const existentes = new Set((await db.collection('piscinas_estanques')
      .find({ granja_id: granja._id }, { projection: { codigo: 1 } }).toArray()).map(x => x.codigo));
    const nuevas = [];
    for (let i = 0; i < POR_GRANJA; i++) {
      const codigo = `${prefijo}${String(i + 1).padStart(2, '0')}`;
      if (existentes.has(codigo)) continue;
      const area = AREAS[(i + granjas.indexOf(granja) * 3) % AREAS.length];
      nuevas.push({
        _id: new mongoose.Types.ObjectId(), tenant_id: granja.tenant_id, granja_id: granja._id, codigo,
        area_ha: decimal(area), profundidad_m: decimal(1.4), capacidad_m3: decimal(area * 10_000 * 1.4),
        estado: ESTADOS[(i + granjas.indexOf(granja)) % ESTADOS.length], created_at: ahora, updated_at: ahora
      });
    }
    if (!nuevas.length) continue;
    await db.collection('piscinas_estanques').insertMany(nuevas);
    // Las ve quien ya trabaja con las piscinas de esa granja.
    await db.collection('usuarios').updateMany(
      { tenant_id: granja.tenant_id, granja_ids: granja._id, 'piscina_ids.0': { $exists: true } },
      { $addToSet: { piscina_ids: { $each: nuevas.map(x => x._id) } }, $set: { updated_at: ahora } }
    );
    creadas += nuevas.length;
  }

  let trazadas = 0;
  for (const tenantId of await db.collection('granjas_camaroneras').distinct('tenant_id', { codigo: /^GRA-/ })) {
    const filtro = { tenant_id: tenantId, granja_id: { $in: granjas.map(x => x._id) } };
    trazadas += (await trazarSinForma({ tenantId, filtro, usuarioId: granjas[0].responsable_id })).length;
  }
  console.log(`Mapa: ${creadas} piscinas añadidas y ${trazadas} trazadas.`);
  return { creadas, trazadas };
}

if (require.main === module) {
  const { connectDB } = require('../src/config/db');
  const { exigirBaseDeMuestra } = require('../src/config/helpers');
  Promise.resolve()
    .then(() => exigirBaseDeMuestra(require('../src/config/env').env.MONGO_URI))
    .then(connectDB)
    .then(() => sembrarPiscinasMapa(mongoose.connection.db))
    .catch(error => { console.error(error.message); process.exitCode = 1; })
    .finally(() => mongoose.disconnect());
}

module.exports = { sembrarPiscinasMapa };
