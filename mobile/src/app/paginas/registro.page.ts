import { Component, inject, signal } from '@angular/core';
import { FormsModule, type NgForm } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { IonContent, IonHeader, IonToolbar } from '@ionic/angular';
import type { AguaEntrada, MuestreoEntrada } from '@camaronera/contratos';
import { ColaLlena } from '@camaronera/client-core';
import { API, cola, enviarPendientes, piscinasGuardadas } from '../plataforma';
import { avisar } from '../ui/avisos.component';
import { BarraComponent } from '../ui/barra.component';
import type { Piscina } from './piscinas.page';

type Tipo = 'agua' | 'muestreo';
type Campos = Record<string, number | null>;

/* Agua y muestreos son registros que solo se añaden: pueden esperar en el teléfono sin red (ION-05).
   Los tipos salen del contrato del backend (ION-06): si la API cambia un campo, esta pantalla no compila. */
const CAMPOS: Record<Tipo, Array<{ clave: string; etiqueta: string; paso: string }>> = {
  agua: [
    { clave: 'oxigeno_mg_l', etiqueta: 'Oxígeno disuelto (mg/L)', paso: '0.1' },
    { clave: 'temperatura_c', etiqueta: 'Temperatura (°C)', paso: '0.1' },
    { clave: 'ph', etiqueta: 'pH', paso: '0.1' },
    { clave: 'salinidad_ppt', etiqueta: 'Salinidad (ppt)', paso: '0.1' },
    { clave: 'amonio_mg_l', etiqueta: 'Amonio (mg/L)', paso: '0.01' }
  ],
  muestreo: [
    { clave: 'peso_promedio_g', etiqueta: 'Peso promedio (g)', paso: '0.01' },
    { clave: 'talla_promedio_cm', etiqueta: 'Talla promedio (cm)', paso: '0.1' },
    { clave: 'muestra_individuos', etiqueta: 'Individuos medidos', paso: '1' },
    { clave: 'biomasa_estimada_kg', etiqueta: 'Biomasa estimada (kg)', paso: '1' }
  ]
};
const TITULO: Record<Tipo, string> = { agua: 'Calidad del agua', muestreo: 'Muestreo' };

@Component({
  selector: 'app-registro',
  imports: [FormsModule, IonHeader, IonToolbar, IonContent, BarraComponent],
  template: `
    <ion-header>
      <ion-toolbar><app-barra [titulo]="titulo[tipo()]" atras="/piscinas" /></ion-toolbar>
    </ion-header>
    <ion-content>
      <main class="pagina">
        @if (piscina(); as p) {
          <div class="page-header">
            <div>
              <h1 class="page-header__title">{{ titulo[tipo()] }} — {{ p.codigo }}</h1>
              <p class="page-header__subtitle">{{ p.granja_nombre }} · ciclo {{ p.ciclo_codigo }}</p>
            </div>
          </div>
          <div class="selector" role="group" aria-label="Tipo de registro">
            <button type="button" class="btn" [attr.aria-pressed]="tipo() === 'agua'" (click)="cambiar('agua')">Agua</button>
            <button type="button" class="btn" [attr.aria-pressed]="tipo() === 'muestreo'" (click)="cambiar('muestreo')">Muestreo</button>
          </div>
          <form class="card form-card" #formulario="ngForm" (ngSubmit)="guardar(p, formulario)" novalidate>
            <h2 class="form-section-heading">Parámetros</h2>
            <p class="form-note">Se guarda con la hora actual. Sin señal, queda en el teléfono y se envía después.</p>
            @for (campo of campos(); track campo.clave) {
              <div class="form-group">
                <label class="form-label" [for]="campo.clave">{{ campo.etiqueta }} *</label>
                <input class="form-input" type="number" inputmode="decimal" [id]="campo.clave" [name]="campo.clave"
                  [step]="campo.paso" min="0" [(ngModel)]="valores[campo.clave]" required />
              </div>
            }
            @if (error()) { <p class="form-error" role="alert" style="margin-bottom: 16px">{{ error() }}</p> }
            <div class="form-actions">
              <button type="submit" class="btn btn--primary" [disabled]="guardando()">
                @if (guardando()) { <span class="spinner" style="width: 18px; height: 18px"></span> Guardando… }
                @else { Guardar registro }
              </button>
            </div>
          </form>
        } @else {
          <div class="card empty-state">
            <p class="empty-state__title">Piscina no disponible</p>
            <p class="empty-state__text">No está en la última lista guardada o no tiene un ciclo activo. Vuelva a la lista con conexión.</p>
          </div>
        }
      </main>
    </ion-content>
  `
})
export class RegistroPage {
  private readonly ruta = inject(ActivatedRoute);
  readonly titulo = TITULO;
  readonly piscina = signal<Piscina | null>(null);
  readonly tipo = signal<Tipo>('agua');
  readonly campos = signal(CAMPOS.agua);
  readonly guardando = signal(false);
  readonly error = signal('');
  valores: Campos = {};

  async ionViewWillEnter() {
    const id = this.ruta.snapshot.paramMap.get('piscina');
    this.cambiar(this.ruta.snapshot.queryParamMap.get('tipo') === 'muestreo' ? 'muestreo' : 'agua');
    const guardada = await piscinasGuardadas.leer<Piscina>();
    this.piscina.set(guardada?.filas.find(p => p.id === id && p.ciclo_id) ?? null);
  }

  cambiar(tipo: Tipo) {
    this.tipo.set(tipo);
    this.campos.set(CAMPOS[tipo]);
    this.valores = {};
    this.error.set('');
  }

  private cuerpo(p: Piscina): { ruta: string; datos: AguaEntrada | MuestreoEntrada } | null {
    const v = this.valores;
    const faltan = this.campos().filter(c => typeof v[c.clave] !== 'number' || Number.isNaN(v[c.clave]));
    if (faltan.length) {
      this.error.set(`Complete: ${faltan.map(c => c.etiqueta).join(', ')}`);
      return null;
    }
    const n = (clave: string) => v[clave] as number;
    // La hora es la del registro en el campo, no la del envío, que puede ser horas después.
    const comun = { granja_id: p.granja_id, piscina_id: p.id, ciclo_id: p.ciclo_id as string, fecha: new Date().toISOString() };
    if (this.tipo() === 'agua') {
      const datos: AguaEntrada = { ...comun, oxigeno_mg_l: n('oxigeno_mg_l'), temperatura_c: n('temperatura_c'),
        ph: n('ph'), salinidad_ppt: n('salinidad_ppt'), amonio_mg_l: n('amonio_mg_l') };
      return { ruta: `${API}/parametros-agua`, datos };
    }
    const datos: MuestreoEntrada = { ...comun, peso_promedio_g: n('peso_promedio_g'), talla_promedio_cm: n('talla_promedio_cm'),
      muestra_individuos: Math.round(n('muestra_individuos')), biomasa_estimada_kg: n('biomasa_estimada_kg') };
    return { ruta: `${API}/muestreos`, datos };
  }

  async guardar(p: Piscina, formulario: NgForm) {
    this.error.set('');
    const envio = this.cuerpo(p);
    if (!envio) return;
    this.guardando.set(true);
    try {
      const registro = await cola.agregar(envio.ruta, envio.datos);
      // resetForm y no solo vaciar: los campos vuelven a «sin tocar» y no se marcan como inválidos.
      formulario.resetForm();
      this.valores = {};
      await enviarPendientes();
      const quedo = (await cola.listar()).find(x => x.id === registro.id);
      if (!quedo) avisar('Registro enviado.', 'success');
      else if (quedo.estado === 'rechazado') avisar(`El servidor no lo aceptó: ${quedo.error}. Revíselo en Pendientes.`, 'error', 6000);
      else avisar('Guardado en el teléfono. Se enviará cuando vuelva la señal.', 'warning');
    } catch (error) {
      // Cola llena: los datos siguen en el formulario para no perderlos.
      if (!(error instanceof ColaLlena)) throw error;
      this.error.set(error.message);
    } finally {
      this.guardando.set(false);
    }
  }
}
