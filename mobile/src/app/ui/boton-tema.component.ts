import { Component, input } from '@angular/core';
import { IconoComponent } from './icono.component';
import { alternarTema, oscuro } from './tema';

@Component({
  selector: 'app-boton-tema',
  imports: [IconoComponent],
  template: `
    <button type="button" class="btn theme-toggle" [class.btn--icono]="!conEtiqueta()" aria-label="Modo oscuro"
      [attr.aria-pressed]="oscuro()" [title]="oscuro() ? 'Cambiar al tema claro' : 'Cambiar al tema oscuro'" (click)="alternar()">
      <app-icono [nombre]="oscuro() ? 'moon' : 'sun'" />
      @if (conEtiqueta()) { <span>Modo oscuro</span> }
    </button>
  `
})
export class BotonTemaComponent {
  readonly conEtiqueta = input(false);
  readonly oscuro = oscuro;
  readonly alternar = alternarTema;
}
