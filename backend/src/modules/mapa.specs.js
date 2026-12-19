'use strict';
const { z } = require('zod');
const { oid } = require('../config/helpers');
const { areaHa, seCruza } = require('../services/geometria.service');

// Ecuador continental e insular. Detecta también el error habitual de invertir latitud y longitud.
const LIMITES = { oeste: -92.5, este: -75, sur: -5.2, norte: 1.8 };
const AREA_MINIMA_HA = 0.01, AREA_MAXIMA_HA = 500;

const posicion = z.tuple([
  z.number().min(LIMITES.oeste, 'Longitud fuera de Ecuador').max(LIMITES.este, 'Longitud fuera de Ecuador'),
  z.number().min(LIMITES.sur, 'Latitud fuera de Ecuador').max(LIMITES.norte, 'Latitud fuera de Ecuador')
]);
const iguales = (a, b) => a[0] === b[0] && a[1] === b[1];

const anillo = z.array(posicion).min(4, 'El trazado necesita al menos tres vértices').max(201, 'Máximo 200 vértices')
  .superRefine((puntos, ctx) => {
    const error = message => ctx.addIssue({ code: 'custom', message });
    if (!iguales(puntos[0], puntos.at(-1))) return error('El trazado debe cerrar en su primer punto');
    if (puntos.some((p, i) => i > 0 && iguales(p, puntos[i - 1]))) return error('Hay vértices repetidos');
    if (seCruza(puntos)) return error('Los lados del trazado se cruzan');
    const ha = areaHa({ coordinates: [puntos] });
    if (ha < AREA_MINIMA_HA || ha > AREA_MAXIMA_HA) {
      error(`El área trazada debe estar entre ${AREA_MINIMA_HA} y ${AREA_MAXIMA_HA} ha`);
    }
  });

const trazadoDto = z.object({
  geometria: z.object({ type: z.literal('Polygon'), coordinates: z.tuple([anillo]) }).strict()
}).strict();

const trazadoAutomaticoDto = z.object({ granja_id: oid().optional() }).strict();

const cercanasDto = z.object({
  lng: z.coerce.number().min(LIMITES.oeste).max(LIMITES.este),
  lat: z.coerce.number().min(LIMITES.sur).max(LIMITES.norte),
  radio_m: z.coerce.number().min(10).max(50_000).default(1000)
}).strict();

module.exports = { trazadoDto, trazadoAutomaticoDto, cercanasDto };
