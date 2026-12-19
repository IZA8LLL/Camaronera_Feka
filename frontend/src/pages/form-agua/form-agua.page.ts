import { crearParametrosAgua } from '../../services/operacion.service';
import { showToast } from '../../core/toast';
import { escapeHtml, formIntro } from '../../shared/ui';
import { alEnviar, bindBackButtons, goBack, RetryKey, valor } from '../../shared/form-helpers';
import { iniciarSeleccionCiclo } from '../../shared/seleccion-ciclo';

export function renderFormAgua(): string {
  const codigo = new URLSearchParams(window.location.hash.split('?')[1] || '').get('codigo');
  const titleExtra = codigo ? ` — Piscina ${escapeHtml(codigo)}` : '';

  return `
    <div class="page-header">
      <div>
        <h1 class="page-header__title" id="a-title">Calidad del agua${titleExtra}</h1>
      </div>
      <button type="button" class="btn btn--ghost btn--sm" data-back>← Volver</button>
    </div>

    <div class="card form-card">
      <form id="agua-form">
        ${formIntro('Piscina y ciclo')}
        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="a-granja">Granja *</label>
            <select class="form-input" id="a-granja" required>
              <option value="" disabled selected>Cargando granjas…</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="a-piscina">Piscina / Estanque *</label>
            <select class="form-input" id="a-piscina" required>
              <option value="" disabled selected>Cargando piscinas…</option>
            </select>
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="a-ciclo">Ciclo de Cultivo *</label>
            <select class="form-input" id="a-ciclo" required>
              <option value="" disabled selected>Calculando ciclo…</option>
            </select>
            <span class="form-hint" id="a-ciclo-hint">Siguiente en secuencia según registros del año</span>
            <button class="btn btn--ghost btn--sm" id="a-crear-ciclo" type="button" hidden>Crear ciclo activo</button>
          </div>
          <div class="form-group">
            <label class="form-label" for="a-fecha">Fecha y hora *</label>
            <input class="form-input" type="datetime-local" id="a-fecha" required />
          </div>
        </div>

        <div class="form-section">
          ${formIntro('Parámetros')}

          <div class="form-row">
            <div class="form-group">
              <label class="form-label" for="a-oxigeno">Oxígeno disuelto (mg/L) *</label>
              <input class="form-input" type="number" id="a-oxigeno" step="any" min="0.000001" max="30" required placeholder="ej: 6.5" />
              <span class="form-hint">Alerta si &lt; 4 mg/L</span>
            </div>
            <div class="form-group">
              <label class="form-label" for="a-salinidad">Salinidad (ppt) *</label>
              <input class="form-input" type="number" id="a-salinidad" step="0.1" min="0" max="60" required placeholder="ej: 25" />
            </div>
          </div>

          <div class="form-row">
            <div class="form-group">
              <label class="form-label" for="a-ph">pH *</label>
              <input class="form-input" type="number" id="a-ph" step="0.01" min="0" max="14" required placeholder="ej: 7.8" />
              <span class="form-hint">Alerta si &lt; 7 o &gt; 9</span>
            </div>
            <div class="form-group">
              <label class="form-label" for="a-temp">Temperatura (°C) *</label>
              <input class="form-input" type="number" id="a-temp" step="0.1" min="0" max="45" required placeholder="ej: 28" />
            </div>
          </div>

          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label" for="a-amonio">Amonio (mg/L) *</label>
            <input class="form-input" type="number" id="a-amonio" step="0.01" min="0" max="50" required placeholder="ej: 0.5" />
            <span class="form-hint">Alerta si &gt; 1 mg/L</span>
          </div>
        </div>

        <div id="a-preview" role="status" aria-live="polite" style="display:none; margin-bottom:16px;"></div>

        <div class="form-actions">
          <button type="button" class="btn btn--secondary" data-back>Cancelar</button>
          <button type="submit" class="btn btn--primary" id="a-submit">
            <span id="a-btn-text">Registrar Parámetros</span>
            <div id="a-spinner" class="spinner" style="display:none; width:16px; height:16px; border-width:2px;"></div>
          </button>
        </div>
      </form>
    </div>
  `;
}

export async function initFormAgua() {
  bindBackButtons();
  const retry = new RetryKey();
  const seleccion = await iniciarSeleccionCiclo({ prefijo: 'a', titulo: 'Calidad del agua' });

  // Vista previa local de alertas mientras se completa el formulario.
  ['a-oxigeno', 'a-ph', 'a-amonio'].forEach(id => document.getElementById(id)?.addEventListener('input', updatePreview));

  const form = document.getElementById('agua-form') as HTMLFormElement;
  alEnviar(form, 'a', 'Error al registrar parámetros', async () => {
    const destino = seleccion.destino();
    if (!destino) { showToast('Seleccione granja, piscina y ciclo', 'warning'); return; }
    const payload = {
      ...destino,
      oxigeno_mg_l: parseFloat(valor('a-oxigeno')),
      salinidad_ppt: parseFloat(valor('a-salinidad')),
      ph: parseFloat(valor('a-ph')),
      temperatura_c: parseFloat(valor('a-temp')),
      amonio_mg_l: parseFloat(valor('a-amonio'))
    };
    const result = await crearParametrosAgua(payload, retry.for(payload));
    if ((result as { alerta?: boolean })?.alerta) showToast('Parámetros de agua registrados con alerta: hay valores fuera de rango', 'warning');
    else showToast('Parámetros de agua registrados', 'success');
    setTimeout(() => { if (form.isConnected) goBack(); }, 1200);
  });
}

function updatePreview() {
  const preview = document.getElementById('a-preview')!;
  const o2 = parseFloat((document.getElementById('a-oxigeno') as HTMLInputElement).value);
  const ph = parseFloat((document.getElementById('a-ph') as HTMLInputElement).value);
  const amonio = parseFloat((document.getElementById('a-amonio') as HTMLInputElement).value);

  const alerts: string[] = [];
  if (!isNaN(o2) && o2 < 4) alerts.push(`O₂ bajo: ${o2} mg/L (mínimo recomendado: 4 mg/L)`);
  if (!isNaN(ph) && (ph < 7 || ph > 9)) alerts.push(`pH fuera de rango óptimo: ${ph} (rango: 7 – 9)`);
  if (!isNaN(amonio) && amonio > 1) alerts.push(`Amonio alto: ${amonio} mg/L (máximo recomendado: 1 mg/L)`);

  if (alerts.length > 0) {
    preview.style.display = 'block';
    preview.innerHTML = `
      <div style="background:var(--danger-dim); border:1px solid rgba(239,68,68,0.3); border-radius:var(--radius-sm); padding:10px 14px;">
        <div style="font-size:var(--font-xs); font-weight:700; color:var(--danger); margin-bottom:4px;">Valores generarán alerta:</div>
        ${alerts.map(a => `<div style="font-size:var(--font-xs); color:var(--danger); margin-left:8px;">• ${a}</div>`).join('')}
      </div>
    `;
  } else {
    preview.style.display = 'none';
  }
}
