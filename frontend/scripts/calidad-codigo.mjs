/* Prueba de calidad del código (backend/src, frontend/src, packages y mobile/src), sin dependencias nuevas: usa el
   compilador de TypeScript ya instalado. Falla si aparece algo que enreda o frena la aplicación:
   - dependencias circulares entre módulos;
   - funciones demasiado complejas, largas o anidadas;
   - recursividad no revisada (directa o entre funciones del mismo archivo);
   - consultas con await dentro de bucles (una ida y vuelta a la base por vuelta);
   - lecturas o escrituras síncronas de disco dentro de funciones del servidor;
   - escuchas o temporizadores globales que nunca se liberan;
   - bloques de código duplicados.
   Uso: npm run calidad            (falla si algo supera los límites)
        npm run calidad -- --todo  (lista también lo que está dentro de los límites)
        npm run test:calidad       (comprueba que el analizador detecta cada defecto) */
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

/* --raiz y --carpetas solo los usan las pruebas del propio analizador (calidad-codigo.test.mjs). */
const opcion = nombre => process.argv.find(a => a.startsWith(`--${nombre}=`))?.slice(nombre.length + 3);
const RAIZ = path.resolve(opcion('raiz') ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '../..'));
const CARPETAS = opcion('carpetas')?.split(',') ?? ['backend/src', 'frontend/src', 'packages/contratos', 'packages/client-core/src', 'mobile/src'];
const LIMITES = {
  complejidad: 15,   // caminos independientes por función
  lineas: 80,        // líneas propias por función (sin plantillas HTML ni funciones internas con nombre)
  anidamiento: 4,    // bloques de control uno dentro de otro
  lineasArchivo: 450,
  duplicadoTokens: 60,      // tamaño mínimo de un bloque repetido
  duplicadoPorcentaje: 3    // máximo de líneas repetidas sobre el total
};
/* Recursividad revisada a mano: cada una tiene un límite que garantiza que termina. */
const RECURSIVIDAD_REVISADA = {
  'backend/src/config/helpers.js:containsWhere': 'recorre un objeto de la petición; corta en tipos BSON y lleva un conjunto de visitados contra ciclos',
  'backend/src/controllers/extended.controller.js:serialize': 'recorre documentos leídos de MongoDB, que no tienen ciclos y anidan 100 niveles como mucho'
};
/* Funciones que reciben un callback para más tarde (eventos, temporizadores, promesas): lo que se llama
   dentro no se apila sobre quien lo registra, así que no cuenta como recursividad. */
const DIFERIDAS = new Set(['addEventListener', 'on', 'once', 'setTimeout', 'setInterval', 'then', 'catch', 'finally', 'subscribe', 'requestAnimationFrame', 'queueMicrotask']);
const esDiferida = n => {
  const p = n.parent;
  if (!p || !ts.isCallExpression(p) || !p.arguments.includes(n)) return false;
  const c = p.expression;
  const nombre = ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : '';
  return DIFERIDAS.has(nombre);
};
/* Bucles con await que deben ser secuenciales: se marcan con un comentario «secuencial:» en la línea
   del bucle o en la anterior, explicando por qué no pueden ir en paralelo. */
const MARCA_SECUENCIAL = /secuencial:/i;
/* Carpetas donde los bucles con await son secuenciales por diseño. */
const SECUENCIAL_POR_DISENO = {
  'backend/src/db/': 'migraciones: corren aparte de las peticiones y cada paso depende del anterior'
};

const todo = process.argv.includes('--todo');
const relativo = f => path.relative(RAIZ, f).split(path.sep).join('/');

function archivos(dir) {
  const salida = [];
  for (const nombre of readdirSync(dir)) {
    const ruta = path.join(dir, nombre);
    if (statSync(ruta).isDirectory()) { if (nombre !== 'node_modules') salida.push(...archivos(ruta)); continue; }
    if (/\.(js|ts)$/.test(nombre) && !/\.(spec|test|d)\.(js|ts)$/.test(nombre)) salida.push(ruta);
  }
  return salida;
}

const lista = CARPETAS.flatMap(c => archivos(path.join(RAIZ, c)));
const fuentes = new Map(lista.map(f => {
  const texto = readFileSync(f, 'utf8');
  const kind = f.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  return [f, ts.createSourceFile(f, texto, ts.ScriptTarget.Latest, true, kind)];
}));

const hallazgos = [];   // superan un límite: hacen fallar la prueba
const avisos = [];      // dentro de los límites, solo con --todo
const linea = (sf, pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
const donde = (sf, nodo) => `${relativo(sf.fileName)}:${linea(sf, nodo.getStart(sf))}`;

const esFuncion = n => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n)
  || ts.isMethodDeclaration(n) || ts.isConstructorDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n);
const esBucle = n => ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n);
const esControl = n => esBucle(n) || ts.isIfStatement(n) || ts.isSwitchStatement(n) || ts.isTryStatement(n);

function nombreDe(fn) {
  if (fn.name && ts.isIdentifier(fn.name)) return fn.name.text;
  if (ts.isConstructorDeclaration(fn)) return 'constructor';
  const p = fn.parent;
  if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  if (p && ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) return p.name.text;
  if (p && ts.isPropertyDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  return null;
}

/* Recorre el cuerpo de una función sin entrar en funciones anidadas (se miden aparte). */
function recorrerCuerpo(fn, visita) {
  const paso = (n, profundidad) => {
    if (n !== fn && esFuncion(n)) return;
    visita(n, profundidad);
    const siguiente = esControl(n) ? profundidad + 1 : profundidad;
    ts.forEachChild(n, h => paso(h, siguiente));
  };
  ts.forEachChild(fn, h => paso(h, 0));
}

/* Llamadas hechas por una función, incluidas las de sus callbacks sin nombre (`.some(v => f(v))` también
   es recursividad); las funciones anidadas con nombre son nodos propios del grafo. */
function llamadasDe(fn) {
  const llamadas = new Set();
  const paso = n => {
    if (n !== fn && esFuncion(n) && (nombreDe(n) || esDiferida(n))) return;
    if (ts.isCallExpression(n)) {
      const c = n.expression;
      if (ts.isIdentifier(c)) llamadas.add(c.text);
      else if (ts.isPropertyAccessExpression(c) && c.expression.kind === ts.SyntaxKind.ThisKeyword) llamadas.add(c.name.text);
    }
    ts.forEachChild(n, paso);
  };
  ts.forEachChild(fn, paso);
  return llamadas;
}

function medirFuncion(sf, fn) {
  let complejidad = 1;
  let anidamiento = 0;
  const llamadas = llamadasDe(fn);
  recorrerCuerpo(fn, (n, profundidad) => {
    if (esControl(n)) anidamiento = Math.max(anidamiento, profundidad + 1);
    if (ts.isIfStatement(n) || ts.isConditionalExpression(n) || ts.isCaseClause(n) || esBucle(n) || ts.isCatchClause(n)) complejidad++;
    if (ts.isBinaryExpression(n) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(n.operatorToken.kind)) complejidad++;
  });
  // Líneas propias: no cuentan las de plantillas de texto (HTML) ni las de funciones internas con
  // nombre, que se miden aparte. Los callbacks anónimos sí cuentan: ahí no se puede esconder lógica.
  const ajenas = new Set();
  const marcar = n => {
    const plantilla = ts.isTemplateExpression(n) || ts.isNoSubstitutionTemplateLiteral(n);
    const interna = n !== fn && esFuncion(n) && nombreDe(n);
    if (plantilla || interna) {
      const a = linea(sf, n.getStart(sf)), b = linea(sf, n.getEnd());
      for (let l = plantilla ? a + 1 : a; l <= b; l++) ajenas.add(l);
      if (interna) return;
    }
    ts.forEachChild(n, marcar);
  };
  ts.forEachChild(fn, marcar);
  const lineas = linea(sf, fn.getEnd()) - linea(sf, fn.getStart(sf)) + 1 - ajenas.size;
  return { complejidad, anidamiento, lineas, llamadas };
}

/* Componentes fuertemente conexos (Tarjan): cada uno con más de un nodo es un ciclo. */
function ciclos(grafo) {
  let indice = 0;
  const pila = [], enPila = new Set(), idx = new Map(), bajo = new Map(), salida = [];
  const visitar = v => {
    idx.set(v, indice); bajo.set(v, indice); indice++; pila.push(v); enPila.add(v);
    for (const w of grafo.get(v) || []) {
      if (!idx.has(w)) { visitar(w); bajo.set(v, Math.min(bajo.get(v), bajo.get(w))); }
      else if (enPila.has(w)) bajo.set(v, Math.min(bajo.get(v), idx.get(w)));
    }
    if (bajo.get(v) === idx.get(v)) {
      const comp = [];
      let w;
      do { w = pila.pop(); enPila.delete(w); comp.push(w); } while (w !== v);
      if (comp.length > 1 || (grafo.get(v) || new Set()).has(v)) salida.push(comp);
    }
  };
  for (const v of grafo.keys()) if (!idx.has(v)) visitar(v);
  return salida;
}

// 1. Dependencias entre módulos (solo importaciones estáticas: las dinámicas no fijan orden de carga).
function resolver(desde, especificador) {
  if (!especificador.startsWith('.')) return null;
  const base = path.resolve(path.dirname(desde), especificador);
  for (const c of [base, `${base}.js`, `${base}.ts`, path.join(base, 'index.js'), path.join(base, 'index.ts')]) {
    if (fuentes.has(c)) return c;
  }
  return null;
}
const modulos = new Map();
for (const [f, sf] of fuentes) {
  const deps = new Set();
  const mirar = n => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
      if (!(ts.isImportDeclaration(n) && n.importClause?.isTypeOnly)) { const r = resolver(f, n.moduleSpecifier.text); if (r) deps.add(r); }
    }
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'require' && n.arguments[0] && ts.isStringLiteral(n.arguments[0])) {
      const r = resolver(f, n.arguments[0].text); if (r) deps.add(r);
    }
    ts.forEachChild(n, mirar);
  };
  mirar(sf);
  modulos.set(f, deps);
}
for (const comp of ciclos(modulos)) hallazgos.push(`Dependencia circular: ${comp.map(relativo).join(' → ')}`);

// 2-5. Funciones: tamaño, complejidad, recursividad, await en bucles, E/S síncrona.
const medidas = [];
for (const [f, sf] of fuentes) {
  const rel = relativo(f);
  const grafoLlamadas = new Map();
  const nombrados = new Map();
  const visitar = n => {
    if (esFuncion(n)) {
      const nombre = nombreDe(n);
      const m = medirFuncion(sf, n);
      medidas.push({ ...m, nombre: nombre || '(anónima)', donde: donde(sf, n) });
      if (nombre) {
        nombrados.set(nombre, donde(sf, n));
        grafoLlamadas.set(nombre, new Set([...(grafoLlamadas.get(nombre) || []), ...m.llamadas]));
      }
    }
    if (ts.isAwaitExpression(n) || (ts.isForOfStatement(n) && n.awaitModifier)) {
      let p = n.parent, bucle = null;
      while (p && !esFuncion(p)) { if (esBucle(p) && p.statement && n.pos >= p.statement.pos) { bucle = p; break; } p = p.parent; }
      if (bucle) {
        const lineaBucle = linea(sf, bucle.getStart(sf));
        const lineas = sf.text.split('\n');
        const marcado = MARCA_SECUENCIAL.test(lineas[lineaBucle - 1] || '') || MARCA_SECUENCIAL.test(lineas[lineaBucle - 2] || '')
          || Object.keys(SECUENCIAL_POR_DISENO).some(c => rel.startsWith(c));
        (marcado ? avisos : hallazgos).push(`await dentro de un bucle${marcado ? ' (marcado como secuencial)' : ''}: ${rel}:${linea(sf, n.getStart(sf))}`);
      }
    }
    if (rel.startsWith('backend/') && ts.isCallExpression(n)) {
      const c = n.expression;
      const nombre = ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : '';
      if (/Sync$/.test(nombre) && !/^(randomFillSync|pbkdf2Sync|scryptSync|timingSafeEqual)$/.test(nombre)) {
        let p = n.parent; while (p && !esFuncion(p)) p = p.parent;
        if (p) hallazgos.push(`E/S síncrona dentro de una función (bloquea a todas las peticiones): ${nombre} en ${rel}:${linea(sf, n.getStart(sf))}`);
      }
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);

  // Recursividad directa (se llama a sí misma) o mutua (ciclo de llamadas dentro del archivo).
  const soloLocales = new Map([...grafoLlamadas].map(([k, v]) => [k, new Set([...v].filter(x => grafoLlamadas.has(x)))]));
  for (const comp of ciclos(soloLocales)) {
    const clave = comp.length === 1 ? `${rel}:${comp[0]}` : null;
    const texto = comp.length === 1 ? `Recursividad en ${comp[0]} (${nombrados.get(comp[0])})` : `Recursividad mutua: ${comp.join(' ↔ ')} en ${rel}`;
    if (clave && RECURSIVIDAD_REVISADA[clave]) avisos.push(`${texto}: revisada, ${RECURSIVIDAD_REVISADA[clave]}`);
    else hallazgos.push(`${texto}: añádala a RECURSIVIDAD_REVISADA con el motivo por el que termina, o elimínela`);
  }

  // Escuchas globales y temporizadores que nunca se liberan.
  const texto = sf.text;
  const cuenta = re => (texto.match(re) || []).length;
  const altas = cuenta(/\b(window|document)\.addEventListener\(/g), bajas = cuenta(/\b(window|document)\.removeEventListener\(/g);
  const unaVez = cuenta(/\b(window|document)\.addEventListener\([^)]*\{\s*once:\s*true/g);
  // Un AbortController cuya señal se aborta libera de una vez todas las escuchas registradas con ella.
  const conSenal = /new AbortController\(\)/.test(texto) && /\.abort\(\)/.test(texto);
  if (!conSenal && altas - unaVez > bajas) hallazgos.push(`Escucha global sin liberar (${altas - unaVez} altas, ${bajas} bajas): ${rel}`);
  if (cuenta(/\bsetInterval\(/g) > cuenta(/\bclearInterval\(/g)) hallazgos.push(`setInterval sin clearInterval: ${rel}`);

  const total = linea(sf, sf.getEnd());
  if (total > LIMITES.lineasArchivo) hallazgos.push(`Archivo demasiado largo (${total} líneas > ${LIMITES.lineasArchivo}): ${rel}`);
}

for (const m of medidas) {
  const fuera = [];
  if (m.complejidad > LIMITES.complejidad) fuera.push(`complejidad ${m.complejidad}`);
  if (m.lineas > LIMITES.lineas) fuera.push(`${m.lineas} líneas`);
  if (m.anidamiento > LIMITES.anidamiento) fuera.push(`anidamiento ${m.anidamiento}`);
  if (fuera.length) hallazgos.push(`Función ${m.nombre} (${m.donde}): ${fuera.join(', ')}`);
}

// 6. Código duplicado: ventanas de tokens idénticas en dos sitios distintos.
const ventanas = new Map();
let lineasTotales = 0;
const lineasRepetidas = new Map();
for (const [f, sf] of fuentes) {
  lineasTotales += linea(sf, sf.getEnd());
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, sf.languageVariant, sf.text);
  const tokens = [];
  for (let k = scanner.scan(); k !== ts.SyntaxKind.EndOfFileToken; k = scanner.scan()) {
    tokens.push({ t: scanner.getTokenText(), pos: scanner.getTokenStart() });
  }
  for (let i = 0; i + LIMITES.duplicadoTokens <= tokens.length; i++) {
    const clave = tokens.slice(i, i + LIMITES.duplicadoTokens).map(x => x.t).join('\u0001');
    const inicio = linea(sf, tokens[i].pos), fin = linea(sf, tokens[i + LIMITES.duplicadoTokens - 1].pos);
    const previo = ventanas.get(clave);
    if (!previo) { ventanas.set(clave, { f, inicio, fin }); continue; }
    if (previo.f === f && previo.fin >= inicio) continue;
    for (const [archivo, a, b] of [[f, inicio, fin], [previo.f, previo.inicio, previo.fin]]) {
      const set = lineasRepetidas.get(archivo) || new Set();
      for (let l = a; l <= b; l++) set.add(l);
      lineasRepetidas.set(archivo, set);
    }
  }
}
const repetidas = [...lineasRepetidas.values()].reduce((s, x) => s + x.size, 0);
const porcentaje = lineasTotales ? (100 * repetidas / lineasTotales) : 0;
const detalle = [...lineasRepetidas].sort((a, b) => b[1].size - a[1].size).slice(0, 8).map(([f, s]) => `${relativo(f)} (${s.size})`).join(', ');
(porcentaje > LIMITES.duplicadoPorcentaje ? hallazgos : avisos).push(`Código duplicado: ${repetidas} de ${lineasTotales} líneas (${porcentaje.toFixed(1)} %, límite ${LIMITES.duplicadoPorcentaje} %)${detalle ? `. Más repetidos: ${detalle}` : ''}`);

// Informe.
const peores = [...medidas].sort((a, b) => b.complejidad - a.complejidad).slice(0, 5);
console.log(`Archivos: ${fuentes.size} · funciones: ${medidas.length} · módulos con dependencias: ${[...modulos.values()].filter(d => d.size).length}`);
console.log(`Más complejas: ${peores.map(m => `${m.nombre} ${m.complejidad}`).join(', ')}`);
if (todo && avisos.length) { console.log('\nDentro de los límites:'); for (const a of avisos) console.log(`  · ${a}`); }
if (hallazgos.length) {
  console.log(`\n${hallazgos.length} problema(s):`);
  for (const h of hallazgos) console.log(`  ✗ ${h}`);
  process.exitCode = 1;
} else {
  console.log('\nSin problemas: ningún límite superado.');
}
