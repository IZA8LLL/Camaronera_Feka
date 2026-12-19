/* Órdenes de compra: alta, aprobación por otra persona, cancelación y recepción.
   Recibir una orden crea un lote por línea y su entrada de Kardex: así se abastece la bodega. */
import type { OpcionesOrden, OrdenCompra } from '../../core/models/index';
import { showToast } from '../../core/toast';
import { cambiarEstadoOrden, crearOrdenCompra, fetchOpcionesOrden, fetchOrdenes, recibirOrden } from '../../services/compras.service';
import { RetryKey } from '../../shared/form-helpers';
import { escapeHtml, icon, replaceOptions } from '../../shared/ui';

const dinero = new Intl.NumberFormat('es-EC', { style: 'currency', currency: 'USD' });
const cantidad = new Intl.NumberFormat('es-EC', { maximumFractionDigits: 3 });
const ESTADOS: Record<OrdenCompra['estado'], { texto: string; tono: string }> = {
  borrador: { texto: 'Por aprobar', tono: 'warning' }, aprobada: { texto: 'Aprobada', tono: 'info' },
  recibida: { texto: 'Recibida', tono: 'success' }, cancelada: { texto: 'Cancelada', tono: 'neutral' }
};
const mensaje = (error: unknown, otro: string) =>
  error && typeof error === 'object' && 'error' in error ? String((error as { error: unknown }).error) : otro;

export function renderOrdenes(): string {
  return `
    <div class="card__header">
      <h2 class="card__title">Órdenes de compra</h2>
      <button class="btn btn--secondary btn--sm" id="btn-nueva-orden" aria-controls="panel-orden" aria-expanded="false">${icon('plus')} Nueva orden</button>
    </div>
    <form id="panel-orden" class="order-form" hidden aria-labelledby="orden-titulo">
      <h3 id="orden-titulo" class="order-form__title">Nueva orden</h3>
      <div class="form-row">
        <div class="form-group"><label class="form-label" for="oc-granja">Granja *</label><select class="form-input" id="oc-granja" required></select></div>
        <div class="form-group"><label class="form-label" for="oc-bodega">Bodega de destino *</label><select class="form-input" id="oc-bodega" required></select></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label class="form-label" for="oc-proveedor">Proveedor *</label><select class="form-input" id="oc-proveedor" required></select></div>
        <div class="form-group"><label class="form-label" for="oc-numero">Número de orden *</label><input class="form-input" id="oc-numero" required maxlength="40" placeholder="OC-2026-001" /></div>
      </div>
      <fieldset class="order-lines"><legend class="form-label">Líneas</legend><div id="oc-lineas"></div>
        <button type="button" class="btn btn--ghost btn--sm" id="oc-agregar">${icon('plus')} Agregar línea</button>
      </fieldset>
      <div class="order-form__footer">
        <p>Total: <strong id="oc-total">${dinero.format(0)}</strong></p>
        <p class="form-hint">Otra persona debe aprobarla antes de recibirla o pagarla.</p>
        <div class="form-actions"><button type="button" class="btn btn--ghost" id="oc-cerrar">Cancelar</button>
          <button type="submit" class="btn btn--primary" id="oc-guardar">Crear orden</button></div>
      </div>
    </form>
    <div id="container-ordenes">
      <div class="loading-overlay"><div class="spinner"></div><span>Cargando órdenes…</span></div>
    </div>`;
}

export async function initOrdenes(): Promise<void> {
  const contenedor = document.getElementById('container-ordenes')!;
  const panel = document.getElementById('panel-orden') as HTMLFormElement;
  const abrir = document.getElementById('btn-nueva-orden') as HTMLButtonElement;
  const lineas = document.getElementById('oc-lineas')!;
  const selGranja = document.getElementById('oc-granja') as HTMLSelectElement;
  const selBodega = document.getElementById('oc-bodega') as HTMLSelectElement;
  const selProveedor = document.getElementById('oc-proveedor') as HTMLSelectElement;
  const total = document.getElementById('oc-total')!;
  const claveAlta = new RetryKey(), claveAccion = new RetryKey();
  let opciones: OpcionesOrden | null = null;
  let ordenes: OrdenCompra[] = [];

  function setPanel(visible: boolean) {
    panel.hidden = !visible;
    abrir.setAttribute('aria-expanded', String(visible));
    if (visible) selGranja.focus(); else abrir.focus();
  }

  function filtrarBodegas() {
    const bodegas = opciones?.bodegas.filter(b => b.granja_id === selGranja.value) ?? [];
    replaceOptions(selBodega, bodegas.length
      ? bodegas.map(b => ({ value: b.id, label: b.nombre }))
      : [{ value: '', label: 'Esta granja no tiene bodegas', disabled: true }]);
  }

  function agregarLinea() {
    const fila = document.createElement('div');
    fila.className = 'order-line';
    const n = lineas.children.length + 1;
    fila.innerHTML = `
      <label class="form-group"><span class="form-label">Producto ${n}</span><select class="form-input" data-campo="producto_id" required></select></label>
      <label class="form-group"><span class="form-label">Cantidad</span><input class="form-input" data-campo="cantidad" type="number" min="0.001" step="0.001" required /></label>
      <label class="form-group"><span class="form-label">Precio unitario</span><input class="form-input" data-campo="precio_unitario" type="number" min="0" step="0.01" required /></label>
      <button type="button" class="btn btn--ghost btn--sm" data-quitar aria-label="Quitar la línea ${n}">${icon('close')}</button>`;
    replaceOptions(fila.querySelector('select')!, (opciones?.productos ?? []).map(p => ({
      value: p.id, label: [p.nombre, p.categoria].filter(Boolean).join(' · ')
    })));
    lineas.append(fila);
    recalcular();
  }

  function leerLineas() {
    return [...lineas.querySelectorAll<HTMLElement>('.order-line')].map(fila => ({
      producto_id: fila.querySelector<HTMLSelectElement>('[data-campo="producto_id"]')!.value,
      cantidad: Number(fila.querySelector<HTMLInputElement>('[data-campo="cantidad"]')!.value),
      precio_unitario: Number(fila.querySelector<HTMLInputElement>('[data-campo="precio_unitario"]')!.value)
    }));
  }

  function recalcular() {
    total.textContent = dinero.format(leerLineas().reduce((suma, l) => suma + (l.cantidad || 0) * (l.precio_unitario || 0), 0));
    lineas.querySelectorAll<HTMLButtonElement>('[data-quitar]').forEach(b => { b.disabled = lineas.children.length === 1; });
  }

  async function alAbrir() {
    if (!panel.hidden) return setPanel(false);
    try {
      opciones ??= await fetchOpcionesOrden();
    } catch (error) {
      return showToast(mensaje(error, 'No tiene permiso para crear órdenes'), 'error');
    }
    replaceOptions(selGranja, opciones.granjas.map(g => ({ value: g.id, label: g.nombre })));
    replaceOptions(selProveedor, opciones.proveedores.length
      ? opciones.proveedores.map(p => ({ value: p.id, label: p.nombre }))
      : [{ value: '', label: 'Registre primero un proveedor', disabled: true }]);
    filtrarBodegas();
    if (!lineas.children.length) agregarLinea();
    setPanel(true);
  }

  async function alGuardar(event: SubmitEvent) {
    event.preventDefault();
    if (!panel.reportValidity()) return;
    const guardar = document.getElementById('oc-guardar') as HTMLButtonElement;
    guardar.disabled = true;
    try {
      const datos = { granja_id: selGranja.value, bodega_id: selBodega.value, proveedor_id: selProveedor.value,
        numero: (document.getElementById('oc-numero') as HTMLInputElement).value.trim(), lineas: leerLineas() };
      await crearOrdenCompra(datos, claveAlta.for(datos));
      claveAlta.reset();
      showToast(`Orden ${datos.numero} creada; queda por aprobar`, 'success');
      panel.reset(); lineas.replaceChildren(); setPanel(false);
      await cargar();
    } catch (error) {
      showToast(mensaje(error, 'No se pudo crear la orden'), 'error');
    } finally { guardar.disabled = false; }
  }

  function acciones(o: OrdenCompra): string {
    const id = escapeHtml(o.id);
    const aprobar = o.propia
      ? '<span class="order-note">Debe aprobarla otra persona</span>'
      : `<button class="btn btn--secondary btn--sm" data-accion="aprobar" data-id="${id}">Aprobar</button>`;
    const cancelar = `<button class="btn btn--ghost btn--sm" data-accion="cancelar" data-id="${id}">Cancelar</button>`;
    if (o.estado === 'borrador') return aprobar + cancelar;
    if (o.estado === 'aprobada') return `<button class="btn btn--primary btn--sm" data-accion="recibir" data-id="${id}">Recibir</button>${cancelar}`;
    return '';
  }

  function recepcion(o: OrdenCompra): string {
    return `<tr class="order-reception"><td colspan="6">
      <form data-recepcion="${escapeHtml(o.id)}" aria-label="Recepción de la orden ${escapeHtml(o.numero_orden)}">
        <p class="order-note">Se creará un lote por línea con su entrada en el Kardex.</p>
        ${(o.lineas || []).map((l, i) => `<div class="order-reception__line">
          <p><strong>${escapeHtml(l.producto || 'Producto')}</strong><br>${cantidad.format(l.cantidad)} a ${dinero.format(l.precio_unitario)}</p>
          <label class="form-group"><span class="form-label">Código de lote *</span>
            <input class="form-input" name="codigo_lote" required maxlength="60" value="${escapeHtml(`${o.numero_orden}-${i + 1}`)}" /></label>
          <label class="form-group"><span class="form-label">Vence</span><input class="form-input" name="vence_at" type="date" /></label>
        </div>`).join('')}
        <div class="form-actions"><button type="button" class="btn btn--ghost btn--sm" data-accion="cerrar-recepcion">Cerrar</button>
          <button type="submit" class="btn btn--primary btn--sm">Confirmar recepción</button></div>
      </form></td></tr>`;
  }

  function pintar(abierta?: string) {
    if (!ordenes.length) {
      contenedor.innerHTML = '<div class="empty-state"><p class="empty-state__text">No hay órdenes de compra registradas</p></div>';
      return;
    }
    contenedor.innerHTML = `
      <div class="table-wrapper" tabindex="0" role="region" aria-label="Desplazar tabla de órdenes de compra">
        <table class="table" aria-label="Órdenes de compra">
          <thead><tr><th>N° orden</th><th>Proveedor</th><th>Fecha</th><th>Estado</th><th>Total</th><th>Acciones</th></tr></thead>
          <tbody>${ordenes.map(o => `
            <tr>
              <td class="text-strong">${escapeHtml(o.numero_orden)}</td>
              <td>${escapeHtml(o.proveedor || '—')}</td>
              <td>${new Date(o.fecha).toLocaleDateString('es-EC')}</td>
              <td><span class="badge badge--${ESTADOS[o.estado]?.tono || 'neutral'}">${escapeHtml(ESTADOS[o.estado]?.texto || o.estado)}</span></td>
              <td class="text-strong">${dinero.format(o.total || 0)}</td>
              <td><div class="order-actions">${acciones(o)}</div></td>
            </tr>${abierta && o.id === abierta ? recepcion(o) : ''}`).join('')}
          </tbody>
        </table>
      </div>`;
  }

  async function cargar(abierta?: string) {
    try {
      ordenes = await fetchOrdenes();
      pintar(abierta);
    } catch {
      contenedor.innerHTML = '<p class="data-error" role="alert">No se pudieron cargar las órdenes.</p>';
    }
  }

  async function alPulsarAccion(event: MouseEvent) {
    const boton = (event.target as Element).closest<HTMLButtonElement>('[data-accion]');
    if (!boton) return;
    const id = boton.dataset['id']!;
    if (boton.dataset['accion'] === 'recibir') {
      pintar(id);
      contenedor.querySelector<HTMLInputElement>(`[data-recepcion="${CSS.escape(id)}"] input`)?.focus();
      return;
    }
    if (boton.dataset['accion'] === 'cerrar-recepcion') return pintar();
    const estado = boton.dataset['accion'] === 'aprobar' ? 'aprobada' : 'cancelada';
    boton.disabled = true;
    try {
      await cambiarEstadoOrden(id, estado, claveAccion.for([id, estado]));
      claveAccion.reset();
      showToast(estado === 'aprobada' ? 'Orden aprobada' : 'Orden cancelada', 'success');
      await cargar();
    } catch (error) {
      boton.disabled = false;
      showToast(mensaje(error, 'No se pudo cambiar el estado'), 'error');
    }
  }

  async function alRecibir(event: SubmitEvent) {
    const form = (event.target as Element).closest<HTMLFormElement>('[data-recepcion]');
    if (!form) return;
    event.preventDefault();
    if (!form.reportValidity()) return;
    const id = form.dataset['recepcion']!;
    const codigos = [...form.querySelectorAll<HTMLInputElement>('[name="codigo_lote"]')];
    const vencimientos = [...form.querySelectorAll<HTMLInputElement>('[name="vence_at"]')];
    // Fin del día local, para que un lote que vence hoy siga vigente durante la jornada.
    const lotes = codigos.map((input, i) => ({ codigo_lote: input.value.trim(),
      ...(vencimientos[i].value ? { vence_at: new Date(`${vencimientos[i].value}T23:59:59`).toISOString() } : {}) }));
    const enviar = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
    enviar.disabled = true;
    try {
      await recibirOrden(id, lotes, claveAccion.for([id, lotes]));
      claveAccion.reset();
      showToast(`Orden recibida: ${lotes.length} ${lotes.length === 1 ? 'lote' : 'lotes'} en bodega`, 'success');
      await cargar();
    } catch (error) {
      enviar.disabled = false;
      showToast(mensaje(error, 'No se pudo recibir la orden'), 'error');
    }
  }

  function quitarLinea(event: MouseEvent) {
    const boton = (event.target as Element).closest('[data-quitar]');
    if (boton && lineas.children.length > 1) { boton.closest('.order-line')!.remove(); recalcular(); }
  }

  abrir.addEventListener('click', alAbrir);
  document.getElementById('oc-cerrar')!.addEventListener('click', () => setPanel(false));
  document.getElementById('oc-agregar')!.addEventListener('click', agregarLinea);
  selGranja.addEventListener('change', filtrarBodegas);
  lineas.addEventListener('input', recalcular);
  lineas.addEventListener('click', quitarLinea);
  panel.addEventListener('submit', alGuardar);
  contenedor.addEventListener('click', alPulsarAccion);
  contenedor.addEventListener('submit', alRecibir);

  await cargar();
}
