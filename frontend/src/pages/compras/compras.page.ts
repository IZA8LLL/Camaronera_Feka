import { fetchProveedores, crearProveedor } from '../../services/compras.service';
import { initOrdenes, renderOrdenes } from './ordenes';
import { showToast } from '../../core/toast';
import { escapeHtml, icon, pageHeader } from '../../shared/ui';
import { RetryKey } from '../../shared/form-helpers';

export function renderCompras(): string {
  return `
    ${pageHeader('Compras y proveedores', '', `<button class="btn btn--primary" id="btn-toggle-modal-prov" aria-controls="modal-prov" aria-expanded="false">${icon('plus')} Nuevo proveedor</button>`)}

    <section id="modal-prov" class="card provider-panel animate-card-enter" aria-labelledby="provider-title" style="display:none;">
      <div class="card__header">
        <h2 class="card__title" id="provider-title">Registrar proveedor</h2>
        <button class="btn btn--ghost btn--sm" id="btn-close-modal-prov">Cerrar</button>
      </div>
      <form id="form-nuevo-prov">
        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="prov-codigo">Código *</label>
            <input class="form-input" id="prov-codigo" required maxlength="40" placeholder="PROV-001" />
          </div>
          <div class="form-group">
            <label class="form-label" for="prov-nombre">Razón Social / Nombre *</label>
            <input class="form-input" id="prov-nombre" required placeholder="Ej: Balanceados del Pacífico S.A." />
          </div>
          <div class="form-group">
            <label class="form-label" for="prov-ruc">RUC *</label>
            <input class="form-input" id="prov-ruc" required placeholder="0992345678001" pattern="\\d{10,13}" inputmode="numeric" />
          </div>
        <div class="form-row">
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="prov-contacto">Contacto (persona o correo)</label>
            <input class="form-input" id="prov-contacto" maxlength="160" placeholder="Ing. Carlos Mendoza · ventas@proveedor.com" />
          </div>
          <div class="form-group">
            <label class="form-label" for="prov-cuenta">Cuenta bancaria *</label>
            <input class="form-input" id="prov-cuenta" required minlength="8" maxlength="40" placeholder="Cta Cte Banco Pichincha ..." />
          </div>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn--primary" id="btn-submit-prov">Guardar proveedor</button>
        </div>
      </form>
    </section>

    <div class="purchases-grid">
      <div class="card animate-card-enter delay-1">
        <div class="card__header">
          <h2 class="card__title">Proveedores</h2>
        </div>
        <div id="container-proveedores">
          <div class="loading-overlay">
            <div class="spinner"></div>
            <span>Cargando proveedores…</span>
          </div>
        </div>
      </div>

      <div class="card animate-card-enter delay-2">
        ${renderOrdenes()}
      </div>
    </div>
  `;
}

export async function initCompras() {
  const containerProv = document.getElementById('container-proveedores')!;
  const modalProv = document.getElementById('modal-prov')!;
  const btnToggle = document.getElementById('btn-toggle-modal-prov')!;
  const btnClose = document.getElementById('btn-close-modal-prov')!;
  const formProv = document.getElementById('form-nuevo-prov') as HTMLFormElement;

  const retry = new RetryKey();

  function setProviderPanel(open: boolean) {
    modalProv.style.display = open ? 'block' : 'none';
    btnToggle.setAttribute('aria-expanded', String(open));
    if (open) document.getElementById('prov-codigo')?.focus();
    else btnToggle.focus();
  }
  btnToggle.addEventListener('click', () => setProviderPanel(modalProv.style.display === 'none'));

  btnClose.addEventListener('click', () => {
    setProviderPanel(false);
  });

  formProv.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btn-submit-prov') as HTMLButtonElement;
    btn.disabled = true;
    try {
      const valor = (id: string) => (document.getElementById(id) as HTMLInputElement).value.trim();
      const contacto = valor('prov-contacto');
      const payload = {
        codigo: valor('prov-codigo'), nombre: valor('prov-nombre'), ruc: valor('prov-ruc'),
        cuenta_bancaria: valor('prov-cuenta'), ...(contacto ? { contacto } : {})
      };
      await crearProveedor(payload, retry.for(payload));
      retry.reset();
      showToast('Proveedor registrado con datos cifrados', 'success');
      formProv.reset();
      setProviderPanel(false);
      cargarProveedores();
    } catch (err: unknown) {
      const msg = (err && typeof err === 'object' && 'error' in err)
        ? (err as { error: string }).error : 'Error al registrar proveedor';
      showToast(msg, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  async function cargarProveedores() {
    try {
      const proveedores = await fetchProveedores();
      if (!proveedores || proveedores.length === 0) {
        containerProv.innerHTML = `
          <div class="empty-state">
            <p class="empty-state__text">No hay proveedores registrados aún</p>
          </div>
        `;
        return;
      }
      containerProv.innerHTML = `
        <div class="table-wrapper" tabindex="0" role="region" aria-label="Desplazar tabla de proveedores">
          <table class="table" aria-label="Directorio de proveedores">
            <thead>
              <tr>
                <th>Código</th>
                <th>Razón social</th>
                <th>Contacto</th>
              </tr>
            </thead>
            <tbody>
              ${proveedores.map(p => `
                <tr>
                  <td>${escapeHtml(p.codigo || '—')}</td>
                  <td class="text-strong">${escapeHtml(p.nombre)}</td>
                  <td>${escapeHtml(p.email_contacto || '—')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    } catch {
      containerProv.innerHTML = '<p style="color:var(--text-muted); padding:16px;">Error cargando proveedores.</p>';
    }
  }

  cargarProveedores();
  initOrdenes();
}
