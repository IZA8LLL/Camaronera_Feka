import { fetchPiscinas } from '../../services/piscina.service';
import type { PiscinaRow } from '../../core/models/index';
import { formatMeasurementDate } from '../../core/measurement';
import { escapeHtml, pageHeader } from '../../shared/ui';

export function renderPiscinasList(): string {
  return `
    ${pageHeader('Piscinas y estanques', '', '<a class="btn btn--secondary" href="#/mapa">Ver en el mapa</a>')}
    <div id="piscinas-container">
      <div class="loading-overlay" role="status">
        <div class="spinner spinner--lg" aria-hidden="true"></div>
        <span>Cargando piscinas…</span>
      </div>
    </div>
  `;
}

export async function initPiscinasList() {
  const container = document.getElementById('piscinas-container')!;

  try {
    const pools = await fetchPiscinas();

    if (pools.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <p class="empty-state__title">Sin piscinas disponibles</p>
          <p class="empty-state__text">No hay piscinas asignadas a tu cuenta.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = `<div class="pool-grid">${pools.map(renderPoolCard).join('')}</div>`;
  } catch {
    container.innerHTML = `
      <div class="empty-state">
        <p class="empty-state__title">No se pudieron cargar las piscinas</p>
        <p class="empty-state__text">Verifica la conexión y actualiza la página.</p>
      </div>
    `;
  }
}

function getO2Color(val: string | null): string {
  if (!val) return '';
  const n = parseFloat(val);
  if (n < 4) return 'pool-metric__value--danger';
  if (n < 5) return 'pool-metric__value--warning';
  return 'pool-metric__value--success';
}

function getPhColor(val: string | null): string {
  if (!val) return '';
  const n = parseFloat(val);
  if (n < 7 || n > 9) return 'pool-metric__value--danger';
  if (n < 7.5 || n > 8.5) return 'pool-metric__value--warning';
  return 'pool-metric__value--success';
}

const ESTADO_PISCINA: Record<string, [string, string]> = {
  activa: ['success', 'Activa'],
  mantenimiento: ['warning', 'Mantenimiento']
};

function insignias(p: PiscinaRow): string {
  const [tono, texto] = ESTADO_PISCINA[p.estado] ?? ['neutral', 'Inactiva'];
  const lectura = p.alerta
    ? '<span class="badge badge--danger">Alerta</span>'
    : p.ultima_lectura_agua ? '' : '<span class="badge badge--neutral">Sin lectura</span>';
  return `<span class="badge badge--${tono}">${texto}</span>${lectura}`;
}

function metrica(etiqueta: string, valor: string | null | undefined, clase = '', fuente = ''): string {
  return `
        <div class="pool-metric">
          <div class="pool-metric__label">${etiqueta}</div>
          <div class="pool-metric__value ${clase}">${escapeHtml(valor ?? '—')}</div>
          ${fuente ? `<div class="pool-metric__source">${escapeHtml(fuente)}</div>` : ''}
        </div>`;
}

function renderPoolCard(p: PiscinaRow): string {
  const query = new URLSearchParams({ piscina: p.id, granja: p.granja_id, ciclo: p.ciclo_id || '', codigo: p.codigo });
  const actionLink = (path: string, label: string) => `<a class="btn btn--secondary btn--sm" href="#/${path}?${escapeHtml(query.toString())}">${label}</a>`;
  const biomasa = p.biomasa_kg ? parseFloat(p.biomasa_kg).toLocaleString('es-EC') : null;
  const fuenteBiomasa = p.biomasa_kg == null ? 'Sin estimación' : formatMeasurementDate(p.biomasa_actualizada_at, 'Fecha no disponible');
  const fuenteFca = p.fca == null ? 'Sin registro' : `Última alimentación · ${formatMeasurementDate(p.fecha_ultimo_consumo, 'Fecha no disponible')}`;
  const amonioAlto = p.amonio_mg_l && parseFloat(p.amonio_mg_l) > 1 ? 'pool-metric__value--danger' : '';

  return `
    <article class="pool-card ${p.alerta ? 'pool-card--alert' : ''} animate-card-enter">
      <div class="pool-card__header">
        <div>
          <h2 class="pool-card__code">${escapeHtml(p.codigo)}</h2>
          <div class="pool-card__cycle">
            ${escapeHtml(p.especie || 'Sin ciclo activo')} ${p.ciclo_codigo ? `· ${escapeHtml(p.ciclo_codigo)}` : ''}
          </div>
        </div>
        <div class="pool-card__badges">${insignias(p)}</div>
      </div>

      <p class="pool-card__source">Última lectura de agua: ${escapeHtml(formatMeasurementDate(p.ultima_lectura_agua))}</p>

      <div class="pool-card__metrics">
        ${metrica('O₂ (mg/L)', p.oxigeno_mg_l, getO2Color(p.oxigeno_mg_l))}
        ${metrica('pH', p.ph, getPhColor(p.ph))}
        ${metrica('Salinidad (ppt)', p.salinidad_ppt)}
        ${metrica('Temp. (°C)', p.temperatura_c)}
        ${metrica('Biomasa (kg)', biomasa, '', fuenteBiomasa)}
        ${metrica('FCA', p.fca, '', fuenteFca)}
        ${metrica('Área (ha)', p.area_ha)}
        ${metrica('Amonio (mg/L)', p.amonio_mg_l, amonioAlto)}
      </div>

      ${p.ciclo_id ? `
      <div class="pool-card__actions">
        ${actionLink('form-muestreo', 'Muestreo')}
        ${actionLink('form-agua', 'Agua')}
        ${actionLink('form-alimentacion', 'Alimento')}
      </div>` : ''}
    </article>`;
}
