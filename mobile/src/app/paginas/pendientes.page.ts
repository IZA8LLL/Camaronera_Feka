import { Component, computed, signal } from '@angular/core';
import { IonContent, IonHeader, IonToolbar } from '@ionic/angular';
import type { Pendiente, Resumen } from '@camaronera/client-core';
import { cliente, cola, enviarPendientes } from '../plataforma';
import { BarraComponent } from '../ui/barra.component';
import { IconoComponent } from '../ui/icono.component';
import { fecha } from '../ui/fecha';

@Component({
  selector: 'app-pendientes',
  imports: [IonHeader, IonToolbar, IonContent, BarraComponent, IconoComponent],
  template: `
    <ion-header>
      <ion-toolbar><app-barra titulo="Pendientes" atras="/piscinas" /></ion-toolbar>
    </ion-header>
    <ion-content>
      <main class="pagina">
        <div class="page-header">
          <div>
            <h1 class="page-header__title">Registros pendientes</h1>
            <p class="page-header__subtitle">Lo que se guardó en este teléfono y aún no llega al servidor.</p>
          </div>
          <button type="button" class="btn btn--primary btn--block" (click)="enviar()" [disabled]="enviando() || !lista().length">
            @if (enviando()) { <span class="spinner" style="width: 18px; height: 18px"></span> Enviando… } @else { Enviar ahora }
          </button>
        </div>
        @if (antiguos()) {
          <p class="aviso-sin-red" role="status">{{ antiguos() }} registro(s) llevan más de 7 días sin enviarse. Conéctese a una red para enviarlos.</p>
        }
        @if (resumen(); as r) {
          <p class="data-status" style="margin-top: 0" role="status">{{ r.enviados }} enviados · {{ r.rechazados }} rechazados ·
            {{ r.pendientes }} en espera @if (r.detenida) { (sin conexión o sesión vencida) }</p>
        }
        <section class="card">
          @for (x of lista(); track x.id) {
            <div class="fila-pendiente">
              <app-icono [nombre]="x.ruta.endsWith('muestreos') ? 'sample' : 'water'" />
              <div class="fila-pendiente__texto">
                <p class="fila-pendiente__titulo">{{ x.ruta.endsWith('muestreos') ? 'Muestreo' : 'Agua' }}</p>
                <p class="fila-pendiente__detalle">{{ fecha(x.creado) }}</p>
                @if (x.estado === 'rechazado') { <p class="fila-pendiente__detalle form-error">Rechazado: {{ x.error }}</p> }
                @else if (x.autor && x.autor !== usuario()) { <p class="fila-pendiente__detalle">De otra persona: se envía cuando ella entre.</p> }
                @else { <p class="fila-pendiente__detalle">{{ x.intentos }} intento(s)</p> }
              </div>
              @if (x.estado === 'rechazado') {
                <button type="button" class="btn btn--sm" (click)="descartar(x)">Descartar</button>
              } @else {
                <span class="badge badge--warning">En espera</span>
              }
            </div>
          } @empty {
            <div class="empty-state">
              <app-icono nombre="check" />
              <p class="empty-state__title">Todo enviado</p>
              <p class="empty-state__text">No hay registros sin enviar.</p>
            </div>
          }
        </section>
      </main>
    </ion-content>
  `
})
export class PendientesPage {
  readonly lista = signal<Pendiente[]>([]);
  readonly resumen = signal<Resumen | null>(null);
  readonly enviando = signal(false);
  readonly fecha = fecha;
  readonly antiguos = computed(() => {
    const limite = Date.now() - 7 * 24 * 3600 * 1000;
    return this.lista().filter(x => x.estado === 'pendiente' && Date.parse(x.creado) < limite).length;
  });
  readonly usuario = () => cliente.usuario()?.id ?? null;

  async ionViewWillEnter() { this.lista.set(await cola.listar()); }

  async enviar() {
    this.enviando.set(true);
    try {
      this.resumen.set(await enviarPendientes());
      this.lista.set(await cola.listar());
    } finally {
      this.enviando.set(false);
    }
  }

  async descartar(x: Pendiente) {
    if (!confirm('El registro se borra del teléfono y no se envía. ¿Descartarlo?')) return;
    await cola.descartar(x.id);
    this.lista.set(await cola.listar());
  }
}
