'use strict';
/* Geometría de piscinas en GeoJSON (WGS84, [longitud, latitud]).
   Las piscinas miden cientos de metros: basta proyectar a un plano local en metros. */

const RADIO_TIERRA_M = 6_371_008.8;
const METROS_POR_GRADO = (Math.PI / 180) * RADIO_TIERRA_M;
const rad = grados => grados * Math.PI / 180;

/** Conversor entre [lng, lat] y metros [x, y] respecto a un origen. */
function planoLocal([lng0, lat0]) {
  const k = METROS_POR_GRADO * Math.cos(rad(lat0));
  return {
    aMetros: ([lng, lat]) => [(lng - lng0) * k, (lat - lat0) * METROS_POR_GRADO],
    aGrados: ([x, y]) => [lng0 + x / k, lat0 + y / METROS_POR_GRADO]
  };
}

const abierto = anillo => anillo.slice(0, -1);

function areaConSigno(puntos) {
  let suma = 0;
  for (let i = 0; i < puntos.length; i++) {
    const [x1, y1] = puntos[i], [x2, y2] = puntos[(i + 1) % puntos.length];
    suma += x1 * y2 - x2 * y1;
  }
  return suma / 2;
}

function areaHa(poligono) {
  const anillo = poligono.coordinates[0];
  return Math.abs(areaConSigno(abierto(anillo).map(planoLocal(anillo[0]).aMetros))) / 10_000;
}

function centroide(poligono) {
  const anillo = poligono.coordinates[0];
  const plano = planoLocal(anillo[0]);
  const puntos = abierto(anillo).map(plano.aMetros);
  const area = areaConSigno(puntos);
  let cx = 0, cy = 0;
  for (let i = 0; i < puntos.length; i++) {
    const [x1, y1] = puntos[i], [x2, y2] = puntos[(i + 1) % puntos.length];
    const cruz = x1 * y2 - x2 * y1;
    cx += (x1 + x2) * cruz;
    cy += (y1 + y2) * cruz;
  }
  return plano.aGrados([cx / (6 * area), cy / (6 * area)]);
}

const giro = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const enCaja = (a, b, p) => Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) &&
  Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);

const opuestos = (x, y) => Math.sign(x) * Math.sign(y) < 0;

function segmentosSeTocan(a, b, c, d) {
  const g1 = giro(a, b, c), g2 = giro(a, b, d), g3 = giro(c, d, a), g4 = giro(c, d, b);
  // Se cruzan si cada segmento deja los extremos del otro a lados opuestos...
  if (opuestos(g1, g2) && opuestos(g3, g4)) return true;
  // ...o se tocan si un extremo cae sobre el otro segmento.
  return (g1 === 0 && enCaja(a, b, c)) || (g2 === 0 && enCaja(a, b, d)) ||
    (g3 === 0 && enCaja(c, d, a)) || (g4 === 0 && enCaja(c, d, b));
}

/** Verdadero si dos lados no contiguos se cruzan o se tocan. */
function seCruza(anillo) {
  const puntos = abierto(anillo), n = puntos.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      if (segmentosSeTocan(puntos[i], puntos[(i + 1) % n], puntos[j], puntos[(j + 1) % n])) return true;
    }
  }
  return false;
}

function contiene(puntos, [x, y]) {
  let dentro = false;
  for (let i = 0, j = puntos.length - 1; i < puntos.length; j = i++) {
    const [xi, yi] = puntos[i], [xj, yj] = puntos[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

const caja = puntos => [
  Math.min(...puntos.map(p => p[0])), Math.min(...puntos.map(p => p[1])),
  Math.max(...puntos.map(p => p[0])), Math.max(...puntos.map(p => p[1]))
];

/**
 * Fracción de la piscina menor cubierta por la otra (0 a 1), por muestreo en malla.
 * Permite que dos piscinas compartan muro sin considerarlo una superposición.
 */
function solape(a, b) {
  const plano = planoLocal(a.coordinates[0][0]);
  const pa = abierto(a.coordinates[0]).map(plano.aMetros), pb = abierto(b.coordinates[0]).map(plano.aMetros);
  const ca = caja(pa), cb = caja(pb);
  const x0 = Math.max(ca[0], cb[0]), y0 = Math.max(ca[1], cb[1]);
  const x1 = Math.min(ca[2], cb[2]), y1 = Math.min(ca[3], cb[3]);
  if (x1 <= x0 || y1 <= y0) return 0;
  const n = 48, dx = (x1 - x0) / n, dy = (y1 - y0) / n;
  let comunes = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const p = [x0 + (i + 0.5) * dx, y0 + (j + 0.5) * dy];
      if (contiene(pa, p) && contiene(pb, p)) comunes++;
    }
  }
  return comunes * dx * dy / Math.min(Math.abs(areaConSigno(pa)), Math.abs(areaConSigno(pb)));
}

/** Siete decimales (≈1 cm), anillo cerrado y sentido antihorario, como pide RFC 7946. */
function normalizar(poligono) {
  const puntos = abierto(poligono.coordinates[0]).map(p => p.map(v => Math.round(v * 1e7) / 1e7));
  if (areaConSigno(puntos) < 0) puntos.reverse();
  return { type: 'Polygon', coordinates: [[...puntos, [...puntos[0]]]] };
}

module.exports = { planoLocal, areaConSigno, areaHa, centroide, seCruza, solape, normalizar, METROS_POR_GRADO };
