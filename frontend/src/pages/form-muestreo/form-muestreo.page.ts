import { crearMuestreo } from '../../services/operacion.service';
import { showToast } from '../../core/toast';
import { escapeHtml, formIntro } from '../../shared/ui';
import { alEnviar, bindBackButtons, goBack, RetryKey, valor } from '../../shared/form-helpers';
import { iniciarSeleccionCiclo } from '../../shared/seleccion-ciclo';

export function renderFormMuestreo(): string {
  const codigo = new URLSearchParams(window.location.hash.split('?')[1] || '').get('codigo');
  const titleExtra = codigo ? ` — Piscina ${escapeHtml(codigo)}` : '';

  return `
    <div class="page-header">
      <div>
        <h1 class="page-header__title" id="m-title">Muestreo biométrico${titleExtra}</h1>
      </div>
      <button type="button" class="btn btn--ghost btn--sm" data-back>← Volver</button>
    </div>

    <div class="card form-card">
      <form id="muestreo-form">
        ${formIntro('Piscina y ciclo')}
        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="m-granja">Granja *</label>
            <select class="form-input" id="m-granja" required>
              <option value="" disabled selected>Cargando granjas…</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="m-piscina">Piscina / Estanque *</label>
            <select class="form-input" id="m-piscina" required>
              <option value="" disabled selected>Cargando piscinas…</option>
            </select>
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="m-ciclo">Ciclo de Cultivo *</label>
            <select class="form-input" id="m-ciclo" required>
              <option value="" disabled selected>Calculando ciclo…</option>
            </select>
            <span class="form-hint" id="m-ciclo-hint">Siguiente en secuencia según registros del año</span>
            <button class="btn btn--ghost btn--sm" id="m-crear-ciclo" type="button" hidden>Crear ciclo activo</button>
          </div>
          <div class="form-group">
            <label class="form-label" for="m-fecha">Fecha y hora *</label>
            <input class="form-input" type="datetime-local" id="m-fecha" required />
          </div>
        </div>

        ${formIntro('Muestra')}
        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="m-peso">Peso promedio (g) *</label>
            <input class="form-input" type="number" id="m-peso" step="0.01" min="0.01" max="100" required placeholder="ej: 18.5" />
            <span class="form-hint">Rango: 0.01 – 100 g</span>
          </div>
          <div class="form-group">
            <label class="form-label" for="m-talla">Talla promedio (cm) *</label>
            <input class="form-input" type="number" id="m-talla" step="0.1" min="0.1" max="50" required placeholder="ej: 12.3" />
            <span class="form-hint">Rango: 0.1 – 50 cm</span>
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="m-individuos">Individuos muestreados *</label>
            <input class="form-input" type="number" id="m-individuos" min="1" max="10000" required placeholder="ej: 50" />
          </div>
          <div class="form-group">
            <label class="form-label" for="m-biomasa">Biomasa estimada (kg) *</label>
            <input class="form-input" type="number" id="m-biomasa" step="0.01" min="0" required placeholder="ej: 4500" />
          </div>
        </div>

        <div class="form-group">
          <label class="form-label" for="m-obs">Observación (opcional)</label>
          <textarea class="form-input" id="m-obs" maxlength="1000" rows="3" placeholder="Notas del muestreo…"></textarea>
        </div>

        <div class="form-actions">
          <button type="button" class="btn btn--secondary" data-back>Cancelar</button>
          <button type="submit" class="btn btn--primary" id="m-submit">
            <span id="m-btn-text">Registrar Muestreo</span>
            <div id="m-spinner" class="spinner" style="display:none; width:16px; height:16px; border-width:2px;"></div>
          </button>
        </div>
      </form>
    </div>
  `;
}

export async function initFormMuestreo() {
  bindBackButtons();
  const retry = new RetryKey();
  const seleccion = await iniciarSeleccionCiclo({ prefijo: 'm', titulo: 'Muestreo biométrico' });

  const form = document.getElementById('muestreo-form') as HTMLFormElement;
  alEnviar(form, 'm', 'Error al registrar muestreo', async () => {
    const destino = seleccion.destino();
    if (!destino) { showToast('Seleccione granja, piscina y ciclo', 'warning'); return; }
    const payload = {
      ...destino,
      peso_promedio_g: parseFloat(valor('m-peso')),
      talla_promedio_cm: parseFloat(valor('m-talla')),
      muestra_individuos: parseInt(valor('m-individuos')),
      biomasa_estimada_kg: parseFloat(valor('m-biomasa')),
      observacion: valor('m-obs').trim() || undefined
    };
    await crearMuestreo(payload, retry.for(payload));
    showToast('Muestreo registrado', 'success');
    setTimeout(() => { if (form.isConnected) goBack(); }, 1000);
  });
}
