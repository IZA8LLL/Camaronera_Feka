import { Component, OnInit, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { apiFetch } from '../../../services/api.service';
import { retryHeaders, RetryKey } from '../../../shared/form-helpers';
import { moduleByKey, type Choice, type ChoiceSets, type Field, type ModuleDefinition } from '../../../core/extended-modules';

type Row = Record<string, unknown> & { id: string };
type Action = { row: Row; path: string; label: string; fields: Field[]; values?: Record<string, unknown>; view?: 'pagos' };
type Payment = { id: string; fecha: string; monto: string; saldo_posterior: string; medio: string | null; referencia: string | null; responsable: string | null };

const PAYMENT_METHODS = [{ id: 'transferencia', label: 'Transferencia' }, { id: 'efectivo', label: 'Efectivo' },
  { id: 'cheque', label: 'Cheque' }, { id: 'otro', label: 'Otro' }];

@Component({
  selector: 'app-extended',
  standalone: true,
  template: `
    <section class="extended-page">
      <header class="page-header"><div>
        <h1 class="page-header__title">{{ module.title }}</h1><p class="page-header__subtitle">{{ module.description }}</p></div></header>

      @if (error()) { <p class="data-error" role="alert">{{ error() }}</p> }
      <div class="extended-layout">
        <section class="surface-card extended-list" aria-label="Registros">
          <div class="extended-heading"><h2>Registros</h2><span>{{ rows().length }} visibles</span></div>
          @if (loading()) { <p>Cargando registros…</p> }
          @else if (rows().length === 0) { <p class="empty-state">No hay registros visibles en este módulo.</p> }
          @else {
            <div class="extended-records">
              @for (row of rows(); track row.id) {
                <article class="extended-record">
                  <div class="extended-record__fields">
                    @for (column of module.columns; track column) {
                      <div><span class="extended-record__label">{{ columnLabel(column) }}</span><strong>{{ displayValue(row[column]) }}</strong></div>
                    }
                  </div>
                  <div class="extended-record__actions">
                    @for (action of availableActions(row); track action.label) {
                      <button type="button" class="btn btn--secondary btn--sm" (click)="openAction(action)">{{ action.label }}</button>
                    }
                  </div>
                </article>
              }
            </div>
          }
        </section>

        <section class="surface-card extended-form" aria-label="Nuevo registro">
          <h2>Nuevo registro</h2>
          <form (submit)="create($event)">
            @for (field of module.fields; track field.key) {
              @if (visible(field)) {
                <label class="form-group"><span class="form-label">{{ field.label }}</span>
                  @if (field.kind === 'select') {
                    <select class="form-input" [name]="field.key" [required]="!field.optional" (change)="selectionChanged(field.key, $event)">
                      <option value="">Seleccione…</option>
                      @for (option of choicesFor(field); track option.id) { <option [value]="option.id">{{ option.label }}</option> }
                    </select>
                  } @else {
                    <input class="form-input" [name]="field.key" [type]="field.kind === 'date' ? 'datetime-local' : field.kind"
                      [step]="field.step || null" [required]="!field.optional" [min]="field.kind === 'number' ? '0' : null" />
                  }
                </label>
              }
            }
            <button class="btn btn--primary" type="submit" [disabled]="saving()">{{ saving() ? 'Guardando…' : 'Guardar registro' }}</button>
          </form>
        </section>
      </div>

      @if (selectedAction(); as action) {
        <section class="surface-card extended-action" aria-label="Acción sobre registro">
          <h2>{{ action.label }}</h2><p>Registro {{ action.row.id }}</p>
          @if (action.view === 'pagos') {
            @if (payments() === null) { <p>Cargando abonos…</p> }
            @else if (payments()!.length === 0) { <p class="empty-state">Esta cuenta aún no tiene abonos.</p> }
            @else {
              <div class="table-wrapper" tabindex="0" role="region" aria-label="Abonos de la cuenta">
                <table class="table" aria-label="Abonos registrados">
                  <thead><tr><th>Fecha</th><th>Monto</th><th>Saldo después</th><th>Medio</th><th>Referencia</th><th>Registró</th></tr></thead>
                  <tbody>
                    @for (payment of payments(); track payment.id) {
                      <tr><td>{{ displayValue(payment.fecha) }}</td><td class="text-strong">{{ payment.monto }}</td><td>{{ payment.saldo_posterior }}</td>
                        <td>{{ methodLabel(payment.medio) }}</td><td>{{ payment.referencia || '—' }}</td><td>{{ payment.responsable || '—' }}</td></tr>
                    }
                  </tbody>
                </table>
              </div>
            }
            <div class="extended-record__actions"><button class="btn btn--ghost" type="button" (click)="selectedAction.set(null)">Cerrar</button></div>
          } @else {
            <form (submit)="applyAction($event)">
              @for (field of action.fields; track field.key) {
                <label class="form-group"><span class="form-label">{{ field.label }}</span>
                  @if (field.kind === 'select') {
                    <select class="form-input" [name]="field.key" [required]="!field.optional">
                      <option value="">{{ field.optional ? 'Sin indicar' : 'Seleccione…' }}</option>
                      @for (option of field.values || []; track option.id) { <option [value]="option.id">{{ option.label }}</option> }
                    </select>
                  } @else if (field.kind === 'text') {
                    <input class="form-input" [name]="field.key" type="text" maxlength="80" [required]="!field.optional" />
                  } @else {
                    <input class="form-input" [name]="field.key" type="number" [step]="field.step || '0.01'" min="0" [required]="!field.optional" />
                  }
                </label>
              }
              <div class="extended-record__actions">
                <button class="btn btn--primary" type="submit" [disabled]="saving()">Confirmar</button>
                <button class="btn btn--ghost" type="button" (click)="selectedAction.set(null)">Cancelar</button>
              </div>
            </form>
          }
        </section>
      }
    </section>
  `
})
export class ExtendedComponent implements OnInit {
  module: ModuleDefinition;
  group = '';
  readonly rows = signal<Row[]>([]);
  readonly choices = signal<ChoiceSets>({});
  readonly selectedFarm = signal('');
  readonly selectedPool = signal('');
  readonly selectedType = signal('');
  readonly selectedAction = signal<Action | null>(null);
  readonly payments = signal<Payment[] | null>(null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  private readonly createKey = new RetryKey();
  private readonly actionKey = new RetryKey();

  constructor(private route: ActivatedRoute) {
    this.module = moduleByKey[this.route.snapshot.data['moduleKey'] as string];
    this.group = ['clientes', 'facturas', 'cuentas'].includes(this.module.key) ? 'Comercial' : this.module.key === 'nomina' ? 'Personal' : 'Producción';
  }

  async ngOnInit(): Promise<void> { await this.reload(); }

  private async reload(): Promise<void> {
    this.loading.set(true);
    try {
      this.rows.set(await apiFetch<Row[]>(`/api/${this.module.key}`));
      try { this.choices.set(await apiFetch<ChoiceSets>(`/api/${this.module.key}/opciones`)); }
      catch { this.choices.set({}); }
      this.error.set('');
    } catch {
      this.error.set('No se pudieron consultar los registros. Revise sus permisos o la conexión.');
    } finally { this.loading.set(false); }
  }

  visible(field: Field): boolean { return !field.onlyType || field.onlyType === this.selectedType(); }

  selectionChanged(key: string, event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    if (key === 'granja_id') this.selectedFarm.set(value);
    if (key === 'piscina_id') this.selectedPool.set(value);
    if (key === 'tipo') this.selectedType.set(value);
  }

  choicesFor(field: Field): Choice[] {
    const options: Choice[] = field.values || this.choices()[field.choices || ''] || [];
    return options.filter(option =>
      (!this.selectedFarm() || !option.granja_id || option.granja_id === this.selectedFarm()) &&
      (!this.selectedPool() || !option.piscina_id || option.piscina_id === this.selectedPool()));
  }

  columnLabel(key: string): string {
    return this.module.fields.find(field => field.key === key)?.label || ({ peso_kg: 'Kilos', estado: 'Estado', aprobado: 'Aprobado', total: 'Total', saldo_pendiente: 'Saldo', sueldo_neto: 'Sueldo neto', peso_neto_kg: 'Peso neto (kg)', activo: 'Activo' } as Record<string, string>)[key] || key;
  }

  displayValue(value: unknown): string {
    if (value === null || value === undefined || value === '') return '—';
    if (typeof value === 'boolean') return value ? 'Sí' : 'No';
    const raw = String(value);
    if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) return new Date(raw).toLocaleString('es-EC', { dateStyle: 'medium', timeStyle: 'short' });
    // Cantidades con separador de miles; los códigos que empiezan por 0 (cédulas, teléfonos) quedan igual.
    if (/^-?[1-9]\d{3,11}(\.\d+)?$/.test(raw)) return Number(raw).toLocaleString('es-EC', { maximumFractionDigits: 2 });
    for (const set of Object.values(this.choices())) {
      const found = set.find(option => option.id === raw);
      if (found) return found.label;
    }
    return raw;
  }

  private payload(form: HTMLFormElement, fields: Field[]): Record<string, unknown> {
    const data = new FormData(form);
    const payload: Record<string, unknown> = {};
    for (const field of fields) {
      if (!this.visible(field)) continue;
      const raw = String(data.get(field.key) || '').trim();
      if (!raw && field.optional) continue;
      payload[field.key] = field.kind === 'number' ? Number(raw) : field.kind === 'date' ? new Date(raw).toISOString() : raw;
    }
    return payload;
  }

  async create(event: Event): Promise<void> {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    if (!form.reportValidity()) return;
    this.saving.set(true);
    try {
      const payload = this.payload(form, this.module.fields);
      await apiFetch(`/api/${this.module.key}`, { method: 'POST', headers: retryHeaders(this.createKey.for(payload)), body: JSON.stringify(payload) });
      this.createKey.reset();
      form.reset(); this.selectedFarm.set(''); this.selectedPool.set(''); this.selectedType.set('');
      await this.reload();
    } catch (error) { this.error.set(this.errorMessage(error)); }
    finally { this.saving.set(false); }
  }

  availableActions(row: Row): Action[] {
    const id = row.id, key = this.module.key, state = row['estado'];
    if (key === 'planes-alimentacion' && state === 'borrador') return [{ row, path: `/api/${key}/${id}/estado`, label: 'Aprobar plan', fields: [], values: { estado: 'aprobado' } }];
    if (key === 'planes-alimentacion' && state === 'aprobado') return [{ row, path: `/api/${key}/${id}/estado`, label: 'Cerrar plan', fields: [], values: { estado: 'cerrado' } }];
    if (key === 'cosechas' && state === 'programada') return [{ row, path: `/api/${key}/${id}/ejecutar`, label: 'Ejecutar cosecha', fields: [
      { key: 'peso_bruto_kg', label: 'Peso bruto (kg)', kind: 'number' }, { key: 'peso_neto_kg', label: 'Peso neto (kg)', kind: 'number' },
      { key: 'cantidad_estimada', label: 'Cantidad estimada', kind: 'number', step: '1' }] }];
    if (key === 'calidad-cosecha') return [
      { row, path: `/api/${key}/${id}/decision`, label: 'Aprobar calidad', fields: [], values: { aprobado: true } },
      { row, path: `/api/${key}/${id}/decision`, label: 'Rechazar calidad', fields: [], values: { aprobado: false } }
    ];
    if (key === 'cuentas') {
      const history: Action = { row, path: `/api/${key}/${id}/pagos`, label: 'Ver abonos', fields: [], view: 'pagos' };
      if (state === 'pagada') return [history];
      const payment: Action = { row, path: `/api/${key}/${id}/abonar`, label: 'Registrar abono', fields: [
        { key: 'monto', label: 'Monto', kind: 'number' },
        { key: 'medio', label: 'Medio de pago', kind: 'select', values: PAYMENT_METHODS, optional: true },
        { key: 'referencia', label: 'Referencia (transferencia, cheque…)', kind: 'text', optional: true }] };
      return state === 'pendiente' ? [payment] : [payment, history];
    }
    if (key === 'nomina' && state === 'borrador') return [{ row, path: `/api/${key}/${id}/estado`, label: 'Aprobar nómina', fields: [], values: { estado: 'aprobada' } }];
    if (key === 'nomina' && state === 'aprobada') return [{ row, path: `/api/${key}/${id}/estado`, label: 'Marcar pagada', fields: [], values: { estado: 'pagada' } }];
    return [];
  }

  async openAction(action: Action): Promise<void> {
    this.selectedAction.set(action);
    if (action.view !== 'pagos') return;
    this.payments.set(null);
    try { this.payments.set(await apiFetch<Payment[]>(action.path)); }
    catch (error) { this.selectedAction.set(null); this.error.set(this.errorMessage(error)); }
  }

  methodLabel(value: string | null): string {
    return PAYMENT_METHODS.find(method => method.id === value)?.label || '—';
  }

  async applyAction(event: Event): Promise<void> {
    event.preventDefault();
    const action = this.selectedAction();
    if (!action) return;
    const form = event.target as HTMLFormElement;
    if (!form.reportValidity()) return;
    this.saving.set(true);
    try {
      const payload = { ...action.values, ...this.payload(form, action.fields) };
      await apiFetch(action.path, { method: 'PATCH', headers: retryHeaders(this.actionKey.for([action.path, payload])), body: JSON.stringify(payload) });
      this.actionKey.reset();
      this.selectedAction.set(null);
      await this.reload();
    } catch (error) { this.error.set(this.errorMessage(error)); }
    finally { this.saving.set(false); }
  }

  private errorMessage(error: unknown): string {
    if (error && typeof error === 'object' && 'error' in error) return String((error as { error: unknown }).error);
    return 'No se pudo completar la operación.';
  }
}
