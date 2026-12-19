import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { apiFetch } from '../../../services/api.service';
import { getUser } from '../../../services/auth.service';
import { showToast } from '../../../core/toast';

const MINIMO = 14;

/** Cambio de la contraseña propia. Al guardar, el servidor cierra las sesiones de los demás dispositivos. */
@Component({
  selector: 'app-cuenta',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="extended-page account-page">
      <header class="page-header"><div>
        <h1 class="page-header__title">Mi cuenta</h1>
        <p class="page-header__subtitle">{{ nombre }}@if (email) { · {{ email }} }</p></div></header>

      <section class="surface-card account-card" aria-labelledby="titulo-contrasena">
        <h2 id="titulo-contrasena">Cambiar contraseña</h2>
        <p class="extended-hint">Al cambiarla se cierran las sesiones abiertas en otros dispositivos; esta sigue activa.</p>
        @if (error()) { <p class="data-error" role="alert">{{ error() }}</p> }
        <form (submit)="guardar($event)" novalidate>
          <label class="form-group"><span class="form-label">Contraseña actual</span>
            <input class="form-input" name="actual" type="password" autocomplete="current-password" required /></label>
          <div class="form-group"><label class="form-label" for="cuenta-nueva">Contraseña nueva</label>
            <input class="form-input" id="cuenta-nueva" name="nueva" type="password" autocomplete="new-password" required [attr.minlength]="minimo"
              aria-describedby="ayuda-nueva" (input)="largo.set($any($event.target).value.length)" />
            <span class="form-hint" id="ayuda-nueva">Al menos {{ minimo }} caracteres; una frase larga es más segura y fácil de recordar. ({{ largo() }}/{{ minimo }})</span></div>
          <label class="form-group"><span class="form-label">Repita la contraseña nueva</span>
            <input class="form-input" name="repetida" type="password" autocomplete="new-password" required /></label>
          <button class="btn btn--primary" type="submit" [disabled]="guardando()">{{ guardando() ? 'Guardando…' : 'Cambiar contraseña' }}</button>
        </form>
      </section>
    </section>
  `
})
export class CuentaComponent {
  readonly minimo = MINIMO;
  readonly nombre = getUser()?.nombre || 'Usuario';
  readonly email = getUser()?.email || '';
  readonly guardando = signal(false);
  readonly error = signal('');
  readonly largo = signal(0);

  async guardar(event: Event): Promise<void> {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    const datos = new FormData(form);
    const actual = String(datos.get('actual') || ''), nueva = String(datos.get('nueva') || '');
    if (!actual || !nueva) return this.error.set('Complete la contraseña actual y la nueva.');
    if (nueva.length < MINIMO) return this.error.set(`La contraseña nueva debe tener al menos ${MINIMO} caracteres.`);
    if (nueva !== datos.get('repetida')) return this.error.set('Las dos contraseñas nuevas no coinciden.');
    this.error.set('');
    this.guardando.set(true);
    try {
      const { sesiones_cerradas } = await apiFetch<{ sesiones_cerradas: number }>('/api/cuenta/contrasena', {
        method: 'POST', body: JSON.stringify({ actual, nueva })
      });
      form.reset();
      this.largo.set(0);
      showToast(sesiones_cerradas
        ? `Contraseña cambiada. Se cerraron ${sesiones_cerradas} ${sesiones_cerradas === 1 ? 'sesión' : 'sesiones'} en otros dispositivos.`
        : 'Contraseña cambiada.', 'success');
    } catch (error) {
      this.error.set(error && typeof error === 'object' && 'error' in error
        ? String((error as { error: unknown }).error) : 'No se pudo cambiar la contraseña.');
    } finally { this.guardando.set(false); }
  }
}
