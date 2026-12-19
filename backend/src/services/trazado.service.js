'use strict';
/* Trazado automático: coloca las piscinas que aún no tienen forma en la zona de su
   camaronera, con el área de su ficha. Es una posición de partida, no un levantamiento. */
const { createHash } = require('node:crypto');
const { planoLocal, areaConSigno, areaHa, centroide, solape, normalizar, METROS_POR_GRADO } = require('./geometria.service');

// Zonas camaroneras de El Oro y alrededores, [longitud, latitud], situadas sobre imagen de satélite.
const ZONAS = [
  { clave: /jambel[ií]|pongal/, centro: [-80.0525, -3.3080] },
  { clave: /pitahaya/, centro: [-80.1000, -3.4350] },
  { clave: /puerto bol[ií]var|salitral/, centro: [-79.9845, -3.3470] },
  { clave: /santa rosa|retiro|jel[ií]/, centro: [-80.0265, -3.4265] },
  { clave: /arenillas/, centro: [-80.0850, -3.4450] },
  { clave: /huaquillas|hualtaco/, centro: [-80.2020, -3.4540] },
  { clave: /machala/, centro: [-79.9780, -3.3580] },
  { clave: /balao/, centro: [-79.8385, -2.9400] },
  { clave: /guabo|bajo alto|tendales/, centro: [-79.8430, -3.1040] }
];
const ZONA_GENERAL = [-80.0265, -3.4265];

const AREA_POR_DEFECTO_HA = 2;
const PROPORCION = 1.7;       // Largo entre ancho habitual de una piscina de engorde.
const SEPARACION = 1.14;      // Muro y canal entre piscinas.
const SOLAPE_MAXIMO = 0.02;

/** Secuencia reproducible en [0, 1): la misma piscina obtiene siempre la misma forma. */
function azar(semilla) {
  const bytes = createHash('sha256').update(String(semilla)).digest();
  let i = 0;
  return () => bytes[i++ % bytes.length] / 256;
}

function centroDeZona(granja) {
  const texto = `${granja?.ubicacion || ''} ${granja?.nombre || ''}`.toLowerCase();
  return (ZONAS.find(zona => zona.clave.test(texto)) || {}).centro || ZONA_GENERAL;
}

function centroDeGranja(granja, trazadas) {
  if (!trazadas.length) return centroDeZona(granja);
  const centros = trazadas.map(centroide);
  return [0, 1].map(eje => centros.reduce((suma, c) => suma + c[eje], 0) / centros.length);
}

/** Cuadrilátero irregular con el área exacta pedida. */
function forma(plano, [x, y], ha, angulo, semilla) {
  const r = azar(semilla), variar = () => 1 + (r() - 0.5) * 0.12;
  const alto = Math.sqrt(ha * 10_000 / PROPORCION), ancho = alto * PROPORCION;
  let puntos = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
    .map(([sx, sy]) => [sx * ancho / 2 * variar(), sy * alto / 2 * variar()]);
  const escala = Math.sqrt(ha * 10_000 / areaConSigno(puntos));
  const cos = Math.cos(angulo), sin = Math.sin(angulo);
  puntos = puntos.map(([px, py]) => [px * escala, py * escala])
    .map(([px, py]) => plano.aGrados([x + px * cos - py * sin, y + px * sin + py * cos]));
  return normalizar({ type: 'Polygon', coordinates: [[...puntos, puntos[0]]] });
}

/** Celdas de una cuadrícula ordenadas desde el centro hacia fuera. */
function celdas(cantidad) {
  const radio = Math.ceil(Math.sqrt(cantidad)) + 4, lista = [];
  for (let fila = -radio; fila <= radio; fila++) {
    for (let col = -radio; col <= radio; col++) lista.push([col, fila]);
  }
  return lista.sort((a, b) => (Math.hypot(a[0] * PROPORCION, a[1]) - Math.hypot(b[0] * PROPORCION, b[1])) ||
    a[1] - b[1] || a[0] - b[0]);
}

const cerca = (a, b, metros) => Math.hypot(a[0] - b[0], a[1] - b[1]) * METROS_POR_GRADO < metros;

/**
 * @param {object} granja
 * @param {object[]} pendientes piscinas de la granja sin geometría
 * @param {object[]} ocupadas geometrías ya existentes en la empresa, de cualquier granja
 * @param {object[]} propias geometrías ya existentes en esta granja
 * @returns {{ piscina: object, geometria: object }[]}
 */
function distribuir(granja, pendientes, ocupadas, propias) {
  if (!pendientes.length) return [];
  const centro = centroDeGranja(granja, propias);
  const plano = planoLocal(centro);
  const ha = piscina => Number(piscina.area_ha) || AREA_POR_DEFECTO_HA;
  const mayor = Math.max(...pendientes.map(ha), ...propias.map(areaHa));
  const alto = Math.sqrt(mayor * 10_000 / PROPORCION) * SEPARACION, ancho = alto * PROPORCION;
  const angulo = (azar(granja?.codigo || granja?._id)() - 0.5) * 0.9;
  const cos = Math.cos(angulo), sin = Math.sin(angulo);
  const vecinas = ocupadas.filter(g => cerca(centroide(g), centro, 20_000));
  const libres = celdas(pendientes.length + propias.length);

  return [...pendientes].sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), 'es', { numeric: true }))
    .map(piscina => {
      for (let i = 0; i < libres.length; i++) {
        const [col, fila] = libres[i];
        const x = col * ancho, y = fila * alto;
        const geometria = forma(plano, [x * cos - y * sin, x * sin + y * cos], ha(piscina), angulo, piscina._id);
        if (vecinas.some(otra => solape(geometria, otra) > 0)) continue;
        libres.splice(i, 1);
        vecinas.push(geometria);
        return { piscina, geometria };
      }
      return null;
    }).filter(Boolean);
}

module.exports = { distribuir, centroDeGranja, SOLAPE_MAXIMO };
