'use strict';
/* Variables opcionales que deploy/.env.example deja vacías: Compose las pasa como "" y deben contar como
   ausentes, o la tarea de migración de deploy/desplegar.sh no arranca. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

test('BOOTSTRAP_EMAIL y BOOTSTRAP_PASSWORD vacíos cuentan como no definidos', () => {
  const programa = `const { env } = require(${JSON.stringify(path.join(__dirname, '../src/config/env'))});
    console.log(JSON.stringify([env.BOOTSTRAP_EMAIL ?? null, env.BOOTSTRAP_PASSWORD ?? null]));`;
  const r = spawnSync(process.execPath, ['-e', programa], {
    env: { ...process.env, BOOTSTRAP_EMAIL: '', BOOTSTRAP_PASSWORD: '' }, encoding: 'utf8'
  });
  assert.equal(r.status, 0, r.stderr.split('\n').find(l => l.includes('path') || l.includes('Error')));
  assert.deepEqual(JSON.parse(r.stdout.trim().split('\n').pop()), [null, null]);
});
