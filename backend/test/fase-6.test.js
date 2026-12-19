'use strict';
/* Fase 6: operación en producción (OPS-02 registro y cierre ordenado, SEC-12 límites). */
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const http = require('node:http');

// Una conexión TCP nueva por petición: así se distingue «rechazada al conectar» de «cortada a medias».
const pedir = url => new Promise(resolve => {
  http.get(url, { agent: false }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); res.on('error', e => resolve(e.code)); })
    .on('error', e => resolve(e.code));
});
const { crearEscenario } = require('../test-support/escenario');

const puertoLibre = () => new Promise(resolve => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

test('fase 6: registro, límites compartidos y cierre ordenado', async t => {
  const { db, base } = await crearEscenario(t);
  const express = require('express');

  await t.test('OPS-02: cada respuesta lleva un identificador de petición', async () => {
    const propia = await fetch(`${base}/health`, { headers: { 'x-request-id': 'proxy-abc-12345' } });
    assert.equal(propia.headers.get('x-request-id'), 'proxy-abc-12345');
    const invalida = await fetch(`${base}/health`, { headers: { 'x-request-id': 'no válido <script>' } });
    assert.match(invalida.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);
    const { rutaGenerica } = require('../src/config/registro');
    assert.equal(rutaGenerica('/api/datos-protegidos/proveedores/6b26af9a3fa96a2b902740d3?x=1'), '/api/datos-protegidos/proveedores/:id');
  });

  await t.test('SEC-12: probar muchos correos desde una IP se bloquea', async () => {
    const estados = [];
    for (let i = 0; i < 22; i++) {
      const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: `rociado${i}@ensayo.invalid`, password: 'contrasena-cualquiera' }) });
      estados.push(r.status);
      if (r.status === 429) assert.match((await r.json()).error, /espere 15 minutos/);
    }
    assert.deepEqual(estados.slice(0, 20), Array(20).fill(401));
    assert.deepEqual(estados.slice(20), [429, 429]);
  });

  await t.test('SEC-12: dos instancias comparten los contadores en MongoDB', async () => {
    const { rateLimit } = require('express-rate-limit');
    const { AlmacenMongo } = require('../src/services/limites.service');
    // Dos «instancias» de la API: cada una con su propio almacén, apuntando a la misma base.
    const instancia = () => {
      const app = express();
      app.use(rateLimit({ windowMs: 60_000, limit: 3, store: new AlmacenMongo('ensayo-compartido'), keyGenerator: () => 'cliente' }));
      app.get('/', (req, res) => res.json({ ok: true }));
      return new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    };
    const [a, b] = await Promise.all([instancia(), instancia()]);
    t.after(() => { a.close(); b.close(); });
    const url = s => `http://127.0.0.1:${s.address().port}/`;
    const estados = [];
    for (const s of [a, b, a, b]) estados.push((await fetch(url(s))).status);
    assert.deepEqual(estados, [200, 200, 200, 429]);
    const guardado = await db.collection('limites_peticiones').find({}).toArray();
    assert.ok(guardado.every(d => /^[0-9a-f]{64}$/.test(d._id)), 'las claves se guardan resumidas');

    const corto = new AlmacenMongo('ensayo-ventana');
    corto.init({ windowMs: 60 });
    assert.equal((await corto.increment('x')).totalHits, 1);
    assert.equal((await corto.increment('x')).totalHits, 2);
    await new Promise(r => setTimeout(r, 90));
    assert.equal((await corto.increment('x')).totalHits, 1, 'al vencer la ventana empieza de nuevo');
    const indices = await db.collection('limites_peticiones').indexes();
    assert.ok(indices.some(i => i.name === 'caduca_limite' && i.expireAfterSeconds === 0));
  });

  await t.test('OPS-02: SIGTERM termina las peticiones en curso, cierra y sale con código 0', async () => {
    const puerto = await puertoLibre();
    const hijo = spawn(process.execPath, [path.join(__dirname, '../src/server.js')], {
      env: { ...process.env, PORT: String(puerto), REGISTRO_EN_PRUEBAS: 'si' }, stdio: ['ignore', 'pipe', 'pipe']
    });
    let salida = '';
    hijo.stdout.on('data', x => { salida += x; });
    hijo.stderr.on('data', x => { salida += x; });
    const terminado = new Promise(resolve => hijo.on('exit', resolve));
    for (let i = 0; i < 100 && !salida.includes('"evento":"arranque"'); i++) await new Promise(r => setTimeout(r, 100));
    assert.match(salida, /"evento":"arranque"/);

    assert.equal((await fetch(`http://127.0.0.1:${puerto}/auth/config`)).status, 200);
    // Una ráfaga con la señal en medio: unas entran antes del cierre y otras llegan después.
    const resultados = await Promise.all(Array.from({ length: 30 }, (_, i) => {
      if (i === 10) setTimeout(() => hijo.kill('SIGTERM'), 5);
      return pedir(`http://127.0.0.1:${puerto}/auth/config`);
    }));
    assert.equal(await terminado, 0, salida);
    // Lo que entró se respondió; lo que llegó después se rechazó al conectar, sin cortes a medias.
    assert.ok(resultados.every(r => r === 200 || r === 'ECONNREFUSED'), JSON.stringify(resultados));
    const lineas = salida.trim().split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l));
    assert.ok(lineas.some(l => l.evento === 'apagado' && l.motivo === 'SIGTERM'));
    assert.ok(lineas.some(l => l.evento === 'apagado_completo'));
    const peticion = lineas.find(l => l.evento === 'peticion');
    assert.ok(peticion?.id && peticion.ms >= 0 && peticion.ruta === '/auth/config');
    assert.ok(!salida.includes('@'), 'el registro no contiene correos');
  });

  await t.test('OPS-02: el cierre espera a una petición lenta y marca la API como no disponible', async () => {
    const { app, cerrarOrdenadamente } = require('../src/server');
    const mongoose = require('mongoose');
    app.get('/lenta-de-ensayo', (req, res) => setTimeout(() => res.json({ ok: true }), 400));
    const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    const url = `http://127.0.0.1:${server.address().port}`;
    const lenta = fetch(`${url}/lenta-de-ensayo`).then(r => r.status);
    await new Promise(r => setTimeout(r, 50));
    const cierre = cerrarOrdenadamente(server, { motivo: 'prueba', plazoMs: 5000 });
    assert.equal(cerrarOrdenadamente(server), cierre, 'una segunda señal espera el mismo cierre');
    assert.equal(await lenta, 200);
    await cierre;
    assert.equal(mongoose.connection.readyState, 0);
    await assert.rejects(fetch(`${url}/health`));
  });
});
