import { Component, signal } from '@angular/core';

/* Avisos como los de la web (.toast de components.css): abajo, con el color del estado;
   un toque los cierra. */
export type Tono = 'success' | 'warning' | 'error' | 'info';
interface Aviso { id: number; mensaje: string; tono: Tono }

const lista = signal<Aviso[]>([]);
let siguiente = 0;

function cerrar(id: number) { lista.update(avisos => avisos.filter(a => a.id !== id)); }

export function avisar(mensaje: string, tono: Tono = 'info', duracionMs = 4000): void {
  const id = ++siguiente;
  lista.update(avisos => [...avisos, { id, mensaje, tono }]);
  setTimeout(() => cerrar(id), duracionMs);
}

@Component({
  selector: 'app-avisos',
  template: `
    <div class="toast-container" role="status" aria-live="polite">
      @for (a of avisos(); track a.id) {
        <div class="toast toast--{{ a.tono }}" (click)="cerrar(a.id)">{{ a.mensaje }}</div>
      }
    </div>
  `
})
export class AvisosComponent {
  readonly avisos = lista;
  readonly cerrar = cerrar;
}
