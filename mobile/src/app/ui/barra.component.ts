import { Component, inject, input } from '@angular/core';
import { NavController } from '@ionic/angular';
import { BotonTemaComponent } from './boton-tema.component';
import { IconoComponent } from './icono.component';

/** Contenido de la barra superior, como la de la web en el teléfono: marca o volver, título y tema.
    Va dentro de <ion-toolbar> para que Ionic siga controlando el encabezado. */
@Component({
  selector: 'app-barra',
  imports: [BotonTemaComponent, IconoComponent],
  template: `
    <div class="barra">
      @if (atras(); as destino) {
        <button type="button" class="btn btn--ghost btn--icono atras" aria-label="Volver" (click)="volver(destino)">
          <app-icono nombre="arrow" />
        </button>
      } @else {
        <span class="brand-mark barra__marca" aria-hidden="true"><app-icono nombre="pools" /></span>
      }
      <span class="barra__titulo">{{ titulo() }}</span>
      <ng-content />
      <app-boton-tema />
    </div>
  `
})
export class BarraComponent {
  private readonly nav = inject(NavController);
  readonly titulo = input.required<string>();
  readonly atras = input<string | null>(null);

  volver(destino: string) { void this.nav.navigateBack(destino); }
}
