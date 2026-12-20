import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router } from '@angular/router';
import { IonContent, IonHeader, IonRefresher, IonRefresherContent, IonToolbar, NavController, type RefresherCustomEvent } from '@ionic/angular';
import { ServicioNoDisponible } from '@camaronera/client-core';
import { API, cliente, cola, enviarPendientes, piscinasGuardadas } from '../plataforma';
import { BarraComponent } from '../ui/barra.component';
import { IconoComponent } from '../ui/icono.component';
import { fecha } from '../ui/fecha';
import { mensajeDe } from './errores';

/** Lo que la app usa de GET /api/v1/piscinas (la misma fila que muestra la web). */
export interface Piscina {
  id: string;
  codigo: string;
  granja_id: string;
  granja_nombre?: string;
  estado?: string;
  especie?: string | null;
  ciclo_id: string | null;
  ciclo_codigo: string | null;
  oxigeno_mg_l: string | null;
  ph: string | null;
  salinidad_ppt?: string | null;
  temperatura_c?: string | null;
  amonio_mg_l?: string | null;
  alerta: boolean;
  ultima_lectura_agua: string | null;
}

type Tono = '' | 'success' | 'warning' | 'danger';

/* Los mismos umbrales de color que la tarjeta de la web (piscinas-list.page.ts). */
function tonoO2(valor: string | null): Tono {
  if (!valor) return '';
  const n = parseFloat(valor);
  return n < 4 ? 'danger' : n < 5 ? 'warning' : 'success';
}

function tonoPh(valor: string | null): Tono {
  if (!valor) return '';
  const n = parseFloat(valor);
  if (n < 7 || n > 9) return 'danger';
  return n < 7.5 || n > 8.5 ? 'warning' : 'success';
}

const ESTADO: Record<string, [string, string]> = { activa: ['success', 'Activa'], mantenimiento: ['warning', 'Mantenimiento'] };

/** Todo lo que la tarjeta muestra, calculado una vez por carga y no en cada revisión de la pantalla. */
function vista(p: Piscina) {
  const [tonoEstado, estado] = ESTADO[p.estado ?? ''] ?? ['neutral', 'Inactiva'];
  const amonioAlto: Tono = p.amonio_mg_l && parseFloat(p.amonio_mg_l) > 1 ? 'danger' : '';
  const metrica = (etiqueta: string, valor: string | null | undefined, tono: Tono = '') =>
    ({ etiqueta, valor: valor ?? '—', clase: tono ? `pool-metric__value pool-metric__value--${tono}` : 'pool-metric__value' });
  return {
    p, estado, claseEstado: `badge badge--${tonoEstado}`,
    origen: `${p.granja_nombre ?? ''} · Última lectura de agua: ${fecha(p.ultima_lectura_agua)}`,
    metricas: [
      metrica('O₂ (mg/L)', p.oxigeno_mg_l, tonoO2(p.oxigeno_mg_l)),
      metrica('pH', p.ph, tonoPh(p.ph)),
      metrica('Salinidad (ppt)', p.salinidad_ppt),
      metrica('Temp. (°C)', p.temperatura_c),
      metrica('Amonio (mg/L)', p.amonio_mg_l, amonioAlto)
    ]
  };
}

@Component({
  selector: 'app-piscinas',
  imports: [DatePipe, IonHeader, IonToolbar, IonContent, IonRefresher, IonRefresherContent, BarraComponent, IconoComponent],
  template: `
    <ion-header>
      <ion-toolbar>
        <app-barra titulo="Piscinas">
          <button type="button" class="btn btn--sm" (click)="verPendientes()" aria-label="Registros pendientes">
            Pendientes @if (pendientes()) { <span class="contador">{{ pendientes() }}</span> }
          </button>
          <button type="button" class="btn btn--ghost btn--icono" aria-label="Cerrar sesión" title="Cerrar sesión" (click)="salir()">
            <app-icono nombre="logout" />
          </button>
        </app-barra>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="actualizar($event)"><ion-refresher-content /></ion-refresher>
      <main class="pagina">
        <div class="page-header">
          <div>
            <h1 class="page-header__title">Piscinas y estanques</h1>
            <p class="page-header__subtitle">Registre agua y muestreos; sin señal se guardan en el teléfono.</p>
          </div>
        </div>
        @if (copiaDel()) {
          <p class="aviso-sin-red" role="status">Sin conexión. Datos del {{ copiaDel() | date: 'd/M HH:mm' }}.</p>
        }
        @if (error()) { <p class="data-error card" role="alert">{{ error() }}</p> }
        @if (cargando() && !piscinas().length) {
          <div class="loading-overlay"><span class="spinner"></span> Cargando piscinas…</div>
        }
        <div class="pool-grid">
          @for (t of tarjetas(); track t.p.id) {
            @let p = t.p;
            <article class="pool-card" [class.pool-card--alert]="p.alerta">
              <div class="pool-card__header">
                <div>
                  <h2 class="pool-card__code">{{ p.codigo }}</h2>
                  <div class="pool-card__cycle">{{ p.especie || 'Sin ciclo activo' }}@if (p.ciclo_codigo) { · {{ p.ciclo_codigo }} }</div>
                </div>
                <div class="pool-card__badges">
                  <span [class]="t.claseEstado">{{ t.estado }}</span>
                  @if (p.alerta) { <span class="badge badge--danger">Alerta</span> }
                  @else if (!p.ultima_lectura_agua) { <span class="badge">Sin lectura</span> }
                </div>
              </div>
              <p class="pool-card__source">{{ t.origen }}</p>
              <div class="pool-card__metrics">
                @for (m of t.metricas; track m.etiqueta) {
                  <div class="pool-metric">
                    <div class="pool-metric__label">{{ m.etiqueta }}</div>
                    <div [class]="m.clase">{{ m.valor }}</div>
                  </div>
                }
              </div>
              @if (p.ciclo_id) {
                <div class="pool-card__actions">
                  <button type="button" class="btn btn--secondary btn--sm" (click)="abrir(p, 'muestreo')">Muestreo</button>
                  <button type="button" class="btn btn--secondary btn--sm" (click)="abrir(p, 'agua')">Agua</button>
                </div>
              }
            </article>
          } @empty {
            @if (!cargando()) {
              <div class="card empty-state">
                <p class="empty-state__title">Sin piscinas</p>
                <p class="empty-state__text">No hay piscinas asignadas a su usuario.</p>
              </div>
            }
          }
        </div>
      </main>
    </ion-content>
  `
})
export class PiscinasPage {
  private readonly router = inject(Router);
  private readonly nav = inject(NavController);
  readonly piscinas = signal<Piscina[]>([]);
  readonly tarjetas = computed(() => this.piscinas().map(vista));
  readonly copiaDel = signal<string | null>(null);
  readonly pendientes = signal(0);
  readonly cargando = signal(true);
  readonly error = signal('');

  ionViewWillEnter() { void this.cargar(); }

  async actualizar(evento: RefresherCustomEvent) {
    await this.cargar();
    await evento.target.complete();
  }

  /* Primero la copia guardada (se ve al instante y sin red); luego la del servidor si contesta. */
  async cargar() {
    this.error.set('');
    const guardada = await piscinasGuardadas.leer<Piscina>();
    if (guardada && !this.piscinas().length) this.piscinas.set(guardada.filas);
    try {
      const filas = await cliente.pedir<Piscina[]>(`${API}/piscinas`);
      this.piscinas.set(filas);
      this.copiaDel.set(null);
      await piscinasGuardadas.guardar(filas);
      // En segundo plano: si falla, la cola lo reintenta sola; no debe quedar una promesa rechazada sin atender.
      // Si salió algo, se vuelve a pedir la lista una vez para que la tarjeta muestre la lectura recién enviada.
      void enviarPendientes().then(r => r.enviados ? this.cargar() : this.contarPendientes(), () => undefined);
    } catch (error) {
      if (error instanceof ServicioNoDisponible) this.copiaDel.set(guardada?.fecha ?? new Date().toISOString());
      else this.error.set(mensajeDe(error, 'No se pudieron cargar las piscinas'));
    } finally {
      this.cargando.set(false);
      await this.contarPendientes();
    }
  }

  async contarPendientes() {
    this.pendientes.set((await cola.listar()).length);
  }

  abrir(piscina: Piscina, tipo: 'agua' | 'muestreo') {
    void this.router.navigate(['/registro', piscina.id], { queryParams: { tipo } });
  }

  verPendientes() { void this.nav.navigateForward('/pendientes'); }

  async salir() {
    if ((await cola.listar()).some(x => x.estado === 'pendiente') &&
        !confirm('Hay registros sin enviar en este teléfono. Si sale, se quedan aquí hasta que vuelva a entrar. ¿Salir?')) return;
    await cliente.salir();
  }
}
