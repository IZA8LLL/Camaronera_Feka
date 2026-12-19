/* Pruebas del analizador de calidad: cada caso es un proyecto mínimo con un solo defecto, y el
   analizador debe detectarlo y fallar. Un proyecto limpio debe pasar.
   Uso: npm run test:calidad */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ANALIZADOR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'calidad-codigo.mjs');
const base = mkdtempSync(path.join(tmpdir(), 'calidad-'));
after(() => rmSync(base, { recursive: true, force: true }));

let n = 0;
/** Escribe los archivos en una raíz nueva y analiza las carpetas que los contienen. */
function analizar(archivos) {
  const raiz = path.join(base, String(n++));
  for (const [ruta, contenido] of Object.entries(archivos)) {
    mkdirSync(path.dirname(path.join(raiz, ruta)), { recursive: true });
    writeFileSync(path.join(raiz, ruta), contenido);
  }
  const carpetas = [...new Set(Object.keys(archivos).map(r => r.split('/').slice(0, 2).join('/')))];
  const r = spawnSync(process.execPath, [ANALIZADOR, `--raiz=${raiz}`, `--carpetas=${carpetas.join(',')}`], { encoding: 'utf8' });
  return { codigo: r.status, salida: r.stdout + r.stderr };
}

const lineas = (cantidad, fila) => Array.from({ length: cantidad }, (_, i) => fila(i)).join('\n');

function detecta(nombre, archivos, esperado) {
  test(`detecta ${nombre}`, () => {
    const { codigo, salida } = analizar(archivos);
    assert.equal(codigo, 1, `debía fallar:\n${salida}`);
    assert.match(salida, esperado);
  });
}

test('un proyecto limpio pasa, incluido un bucle con await marcado como secuencial', () => {
  const { codigo, salida } = analizar({
    'backend/src/servicio.js': `'use strict';
const { sumar } = require('./util');
async function guardarEnOrden(db, filas) {
  // secuencial: cada fila depende de la anterior.
  for (const fila of filas) await db.insert(fila);
  return sumar(filas.length, 1);
}
module.exports = { guardarEnOrden };
`,
    'backend/src/util.js': `'use strict';\nmodule.exports = { sumar: (a, b) => a + b };\n`,
    'frontend/src/vista.ts': `export function iniciar(): () => void {
  const control = new AbortController();
  window.addEventListener('resize', () => {}, { signal: control.signal });
  const reloj = setInterval(() => {}, 1000);
  return () => { control.abort(); clearInterval(reloj); };
}
`
  });
  assert.equal(codigo, 0, salida);
  assert.match(salida, /Sin problemas/);
});

detecta('dependencias circulares', {
  'backend/src/a.js': `const b = require('./b');\nmodule.exports = () => b;\n`,
  'backend/src/b.js': `const a = require('./a');\nmodule.exports = () => a;\n`
}, /Dependencia circular: backend\/src\/(a|b)\.js → backend\/src\/(a|b)\.js/);

detecta('recursividad directa', {
  'backend/src/r.js': `function factorial(n) { return n <= 1 ? 1 : n * factorial(n - 1); }\nmodule.exports = { factorial };\n`
}, /Recursividad en factorial/);

detecta('recursividad mutua', {
  'frontend/src/r.ts': `export function par(n: number): boolean { return n === 0 || impar(n - 1); }
function impar(n: number): boolean { return n !== 0 && par(n - 1); }
`
}, /Recursividad mutua: (par|impar) ↔ (par|impar)/);

detecta('recursividad escondida en un callback que se ejecuta al momento', {
  'frontend/src/r.ts': `export function aplanar(x: unknown[]): unknown[] { return x.flatMap(v => Array.isArray(v) ? aplanar(v) : [v]); }\n`
}, /Recursividad en aplanar/);

detecta('await dentro de un bucle sin justificar', {
  'backend/src/b.js': `async function guardar(db, filas) {\n  for (const f of filas) { await db.insert(f); }\n}\nmodule.exports = { guardar };\n`
}, /await dentro de un bucle: backend\/src\/b\.js:2/);

detecta('E/S síncrona dentro de una función del servidor', {
  'backend/src/s.js': `const fs = require('fs');\nfunction leer(ruta) { return fs.readFileSync(ruta, 'utf8'); }\nmodule.exports = { leer };\n`
}, /E\/S síncrona dentro de una función .*readFileSync/);

detecta('escucha global sin liberar', {
  'frontend/src/e.ts': `export function iniciar(): void { window.addEventListener('resize', () => {}); }\n`
}, /Escucha global sin liberar/);

detecta('setInterval sin clearInterval', {
  'frontend/src/t.ts': `export function iniciar(): void { setInterval(() => {}, 1000); }\n`
}, /setInterval sin clearInterval/);

detecta('función demasiado compleja', {
  'frontend/src/c.ts': `export function clasificar(x: number): number {\n${lineas(20, i => `  if (x === ${i}) return ${i * 3};`)}\n  return -1;\n}\n`
}, /Función clasificar .*complejidad 21/);

detecta('función demasiado larga', {
  'frontend/src/l.ts': `export function larga(): number {\n  let t = 0;\n${lineas(90, i => `  t += ${i} * Math.random();`)}\n  return t;\n}\n`
}, /Función larga .*\d+ líneas/);

detecta('anidamiento excesivo', {
  'frontend/src/a.ts': `export function hondo(a: number): number {
  if (a > 0) { if (a > 1) { if (a > 2) { if (a > 3) { if (a > 4) { return 5; } } } } }
  return 0;
}
`
}, /Función hondo .*anidamiento 5/);

detecta('archivo demasiado largo', {
  'frontend/src/f.ts': `${lineas(460, i => `export const valor${i} = ${i};`)}\n`
}, /Archivo demasiado largo \(\d+ líneas > 450\)/);

const bloque = `export function informe(datos: { nombre: string; total: number; fecha: Date }[]): string {
  const filas = datos.filter(d => d.total > 0).map(d => \`\${d.nombre}: \${d.total.toFixed(2)} (\${d.fecha.toISOString()})\`);
  const suma = datos.reduce((acumulado, d) => acumulado + d.total, 0);
  const mayor = datos.reduce((m, d) => (d.total > m.total ? d : m), datos[0]);
  return [...filas, \`Total: \${suma.toFixed(2)}\`, \`Mayor: \${mayor?.nombre ?? '-'}\`].join('\\n');
}
`;
detecta('código duplicado', {
  'frontend/src/uno.ts': bloque,
  'frontend/src/dos.ts': bloque.replace('informe', 'resumen')
}, /Código duplicado: \d+ de \d+ líneas/);
