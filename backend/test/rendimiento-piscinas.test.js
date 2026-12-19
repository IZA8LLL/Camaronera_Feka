'use strict';
/* PERF-01: el listado de piscinas hace el mismo número de comandos con 10 que con 100 piscinas. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearEscenario } = require('../test-support/escenario');

test('listado de piscinas sin consultas por piscina', async t => {
  const { db, ids, api } = await crearEscenario(t);
  const { dec } = require('../src/config/helpers');
  const mongoose = require('mongoose');
  const tenant_id = ids.tenant;
  const dia = n => new Date(Date.UTC(2026, 9, n, 12));
  let creadas = 0;

  async function sembrar(cantidad) {
    const piscinas = Array.from({ length: cantidad }, () => ({
      _id: new mongoose.Types.ObjectId(), tenant_id, granja_id: ids.granja, codigo: `Q-${String(++creadas).padStart(3, '0')}`, estado: 'activa'
    }));
    await db.collection('piscinas_estanques').insertMany(piscinas);
    await db.collection('parametros_agua').insertMany(piscinas.flatMap(p => [1, 2].map(n =>
      ({ tenant_id, granja_id: ids.granja, piscina_id: p._id, fecha: dia(n), oxigeno_mg_l: dec(5), alerta: false }))));
    await db.collection('consumo_alimento_diario').insertMany(piscinas.flatMap(p => [1, 2].map(n =>
      ({ tenant_id, granja_id: ids.granja, piscina_id: p._id, fecha: dia(n), cantidad_kg: dec(10 * n) }))));
  }

  async function comandos() {
    await db.command({ profile: 2 });
    const desde = new Date();
    const { status, data } = await api('admin', 'GET', '/api/piscinas');
    await db.command({ profile: 0 });
    assert.equal(status, 200);
    // Un getMore por cada 101 filas es el cursor entregando lotes, no una consulta por piscina.
    const n = await db.collection('system.profile')
      .countDocuments({ ts: { $gte: desde }, ns: { $not: /system\.profile$/ }, op: { $ne: 'getmore' } });
    return { n, filas: data.length };
  }

  await t.test('devuelve la última lectura y el último consumo de la empresa, no los de otra', async () => {
    await db.collection('parametros_agua').insertMany([
      { tenant_id, granja_id: ids.granja, piscina_id: ids.piscina, fecha: dia(3), oxigeno_mg_l: dec('4.1'), alerta: false },
      { tenant_id, granja_id: ids.granja, piscina_id: ids.piscina, fecha: dia(5), oxigeno_mg_l: dec('6.2'), alerta: true },
      // Un registro de otra empresa con el mismo id de piscina no debe colarse aunque sea más reciente.
      { tenant_id: ids.otroTenant, granja_id: ids.granja, piscina_id: ids.piscina, fecha: dia(9), oxigeno_mg_l: dec('1.0'), alerta: true }
    ]);
    await db.collection('consumo_alimento_diario').insertMany([
      { tenant_id, granja_id: ids.granja, piscina_id: ids.piscina, fecha: dia(4), cantidad_kg: dec(40), fca: dec('1.2') },
      { tenant_id: ids.otroTenant, granja_id: ids.granja, piscina_id: ids.piscina, fecha: dia(9), cantidad_kg: dec(99) }
    ]);
    const { status, data } = await api('admin', 'GET', '/api/piscinas');
    assert.equal(status, 200);
    const fila = data.find(x => x.id === String(ids.piscina));
    assert.equal(fila.oxigeno_mg_l, '6.2');
    assert.equal(fila.alerta, true);
    assert.equal(fila.ultimo_consumo_kg, '40');
    assert.equal(fila.fca, '1.2');
    assert.equal(fila.ciclo_codigo, 'CIC-2026-P01');
    assert.equal(fila.granja_nombre, 'Granja uno');
    assert.deepEqual(data.map(x => x.codigo), [...data.map(x => x.codigo)].sort(), 'ordenado por código');
    const sinDatos = data.find(x => x.id === String(ids.piscinaB));
    assert.equal(sinDatos.oxigeno_mg_l, null);
    assert.equal(sinDatos.ciclo_id, null);
  });

  await t.test('el número de comandos no depende de cuántas piscinas haya', async () => {
    await sembrar(10);
    const con10 = await comandos();
    await sembrar(90);
    const con100 = await comandos();
    assert.equal(con100.filas - con10.filas, 90);
    assert.equal(con100.n, con10.n, `con 10 piscinas: ${con10.n} comandos; con 100: ${con100.n}`);
  });
});
