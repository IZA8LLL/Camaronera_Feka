import { Component, input } from '@angular/core';

/** Los iconos de la web (frontend/public/icons.svg), que angular.json copia a la app. */
export type Icono = 'sun' | 'moon' | 'pools' | 'arrow' | 'logout' | 'water' | 'sample' | 'alert' | 'check';

@Component({
  selector: 'app-icono',
  host: { style: 'display: contents' },
  template: `<svg class="icon" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use [attr.href]="'icons.svg#' + nombre()" /></svg>`
})
export class IconoComponent {
  readonly nombre = input.required<Icono>();
}
