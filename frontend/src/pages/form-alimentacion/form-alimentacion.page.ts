import { crearAlimentacion, fetchLotes, type LoteRow } from '../../services/operacion.service';
import { showToast } from '../../core/toast';
import { escapeHtml, formIntro, replaceOptions } from '../../shared/ui';
import { alEnviar, bindBackButtons, goBack, RetryKey, valor } from '../../shared/form-helpers';
import { iniciarSeleccionCiclo } from '../../shared/seleccion-ciclo';

export function renderFormAlimentacion(): string {
  const codigo = new URLSearchParams(window.location.hash.split('?')[1] || '').get('codigo');
  const titleExtra = codigo ? ` — Piscina ${escapeHtml(codigo)}` : '';

  return `
    <div class="page-header">
      <div>
        <h1 class="page-header__title" id="al-title">Alimentación${titleExtra}</h1>
      </div>
      <button type="button" class="btn btn--ghost btn--sm" data-back>← Volver</button>
    </div>

    <div class="card form-card">
      <form id="alimentacion-form">
        ${formIntro('Piscina, ciclo y lote')}
        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="al-granja">Granja *</label>
            <select class="form-input" id="al-granja" required>
              <option value="" disabled selected>Cargando granjas…</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="al-piscina">Piscina / Estanque *</label>
            <select class="form-input" id="al-piscina" required>
              <option value="" disabled selected>Cargando piscinas…</option>
            </select>
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="al-ciclo">Ciclo de Cultivo *</label>
            <select class="form-input" id="al-ciclo" required>
              <option value="" disabled selected>Calculando ciclo…</option>
            </select>
            <span class="form-hint" id="al-ciclo-hint">Siguiente en secuencia según registros del año</span>
            <button class="btn btn--ghost btn--sm" id="al-crear-ciclo" type="button" hidden>Crear ciclo activo</button>
          </div>
          <div class="form-group">
            <label class="form-label" for="al-lote">Lote de Alimento (Inventario) *</label>
            <select class="form-input" id="al-lote" required>
              <option value="" disabled selected>Cargando lotes disponibles…</option>
            </select>
            <span class="form-hint" id="al-lote-hint">Al guardar se descuenta de este lote</span>
          </div>
        </div>

        ${formIntro('Consumo')}
        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="al-fecha">Fecha y hora *</label>
            <input class="form-input" type="datetime-local" id="al-fecha" required />
          </div>
          <div class="form-group">
            <label class="form-label" for="al-cantidad">Cantidad (kg) *</label>
            <input class="form-input" type="number" id="al-cantidad" step="0.01" min="0.01" max="100000" required placeholder="ej: 125.5" />
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="al-fca">FCA (opcional)</label>
            <input class="form-input" type="number" id="al-fca" step="0.01" min="0" max="20" placeholder="Factor de conversión alimenticia" />
            <span class="form-hint">Rango: 0 – 20</span>
          </div>
          <div class="form-group">
            <label class="form-label" for="al-biomasa">Biomasa actual (kg, opcional)</label>
            <input class="form-input" type="number" id="al-biomasa" step="0.01" min="0" placeholder="Biomasa estimada actual" />
          </div>
        </div>

        <div class="form-group">
          <label class="form-label" for="al-obs">Observación (opcional)</label>
          <textarea class="form-input" id="al-obs" maxlength="1000" rows="3" placeholder="Notas de la alimentación…"></textarea>
        </div>

        <div class="form-actions">
          <button type="button" class="btn btn--secondary" data-back>Cancelar</button>
          <button type="submit" class="btn btn--primary" id="al-submit">
            <span id="al-btn-text">Registrar Alimentación</span>
            <div id="al-spinner" class="spinner" style="display:none; width:16px; height:16px; border-width:2px;"></div>
          </button>
        </div>
      </form>
    </div>
  `;
}

export async function initFormAlimentacion() {
  bindBackButtons();
  const retry = new RetryKey();
  const selectLote = document.getElementById('al-lote') as HTMLSelectElement;
  const hintLote = document.getElementById('al-lote-hint')!;
  let lotes: LoteRow[] = [];

  function filtrarLotesPorGranja(granjaId?: string) {
    if (!Array.isArray(lotes) || lotes.length === 0) {
      selectLote.innerHTML = '<option value="" disabled>No hay lotes de alimento vigentes con saldo</option>';
      return;
    }

    // Un lote de otra granja sería rechazado por el servidor: no se ofrece.
    const opciones = (granjaId && granjaId !== 'all') ? lotes.filter(l => l.granja_id === granjaId) : lotes;
    if (opciones.length === 0) {
      replaceOptions(selectLote, [{ value: '', label: 'Esta granja no tiene lotes de alimento vigentes', disabled: true }]);
      hintLote.textContent = 'Reciba una orden de compra para abastecer la bodega';
      return;
    }

    replaceOptions(selectLote, opciones.map(l => ({
      value: l.id || l._id,
      label: [l.codigo_lote, l.producto, `saldo ${l.cantidad_actual} kg`,
        l.vence_at ? `vence ${new Date(l.vence_at).toLocaleDateString('es-EC')}` : ''].filter(Boolean).join(' · ')
    })));

    const seleccionado = opciones.find(l => (l.id || l._id) === selectLote.value) || opciones[0];
    if (seleccionado) {
      hintLote.textContent = `Stock disponible: ${seleccionado.cantidad_actual} kg en bodega`;
    }
  }

  const seleccion = await iniciarSeleccionCiclo({
    prefijo: 'al',
    titulo: 'Alimentación',
    errorCarga: 'Error al cargar piscinas e inventario',
    cargar: async () => {
      const datos = await fetchLotes().catch(() => [] as LoteRow[]);
      lotes = Array.isArray(datos) ? datos : [];
    },
    alCambiarGranja: filtrarLotesPorGranja
  });

  selectLote.addEventListener('change', () => {
    const loteSel = lotes.find(l => l.id === selectLote.value);
    if (loteSel) hintLote.textContent = `Stock disponible: ${loteSel.cantidad_actual} kg en bodega`;
  });

  const form = document.getElementById('alimentacion-form') as HTMLFormElement;
  alEnviar(form, 'al', 'Error al registrar alimentación', async () => {
    const destino = seleccion.destino();
    if (!destino || !selectLote.value) { showToast('Seleccione granja, piscina, ciclo y lote', 'warning'); return; }
    const fca = valor('al-fca'), biomasa = valor('al-biomasa');
    const payload = {
      ...destino,
      lote_id: selectLote.value.trim(),
      cantidad_kg: parseFloat(valor('al-cantidad')),
      fca: fca ? parseFloat(fca) : undefined,
      biomasa_kg: biomasa ? parseFloat(biomasa) : undefined,
      observacion: valor('al-obs').trim() || undefined
    };
    await crearAlimentacion(payload, retry.for(payload));
    showToast('Alimentación registrada e inventario actualizado', 'success');
    setTimeout(() => { if (form.isConnected) goBack(); }, 1000);
  });
}
