'use strict';
/* Piscinas visibles para el usuario con su trazado y su estado actual, en una sola consulta. */
const mongoose = require('mongoose');

const texto = valor => valor?.toString() ?? null;

const filtroPiscinas = auth => ({
  tenant_id: auth.tenantId,
  ...(auth.isAdmin ? {} : { granja_id: { $in: auth.granjaIds }, _id: { $in: auth.piscinaIds } })
});

/**
 * @param {object} auth contexto de la petición
 * @param {object[]} [inicio] primeras etapas; deben aplicar ya `filtroPiscinas`
 */
async function piscinasDelMapa(auth, inicio = [{ $match: filtroPiscinas(auth) }, { $sort: { codigo: 1 } }]) {
  const tenant = { tenant_id: auth.tenantId };
  const filas = await mongoose.connection.db.collection('piscinas_estanques').aggregate([
    ...inicio,
    { $lookup: { from: 'parametros_agua', localField: '_id', foreignField: 'piscina_id', pipeline: [
      { $match: tenant }, { $sort: { fecha: -1 } }, { $limit: 1 }, { $project: { oxigeno_mg_l: 1, ph: 1, alerta: 1, fecha: 1 } }
    ], as: 'agua' } },
    { $lookup: { from: 'ciclos_cultivo', localField: '_id', foreignField: 'piscina_id', pipeline: [
      { $match: { ...tenant, estado: 'activo' } }, { $limit: 1 }, { $project: { codigo: 1, especie: 1, biomasa_estimada_kg: 1 } }
    ], as: 'ciclo' } },
    { $lookup: { from: 'granjas_camaroneras', localField: 'granja_id', foreignField: '_id', pipeline: [
      { $match: tenant }, { $project: { nombre: 1 } }
    ], as: 'granja' } }
  ]).toArray();

  return filas.map(documento => {
    const { agua: [agua], ciclo: [ciclo], granja: [granja] } = documento;
    return {
      documento,
      resumen: {
        id: String(documento._id),
        codigo: documento.codigo,
        granja_id: String(documento.granja_id),
        granja_nombre: granja?.nombre ?? null,
        estado: documento.estado ?? null,
        area_ha: texto(documento.area_ha),
        ciclo_id: ciclo ? String(ciclo._id) : null,
        ciclo_codigo: ciclo?.codigo ?? null,
        especie: ciclo?.especie ?? null,
        biomasa_kg: texto(ciclo?.biomasa_estimada_kg),
        oxigeno_mg_l: texto(agua?.oxigeno_mg_l),
        ph: texto(agua?.ph),
        alerta: agua?.alerta ?? false,
        ultima_lectura_agua: agua?.fecha ?? null
      }
    };
  });
}

module.exports = { piscinasDelMapa, filtroPiscinas };
