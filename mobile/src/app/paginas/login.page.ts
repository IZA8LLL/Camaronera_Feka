import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonContent, NavController } from '@ionic/angular';
import { ServicioNoDisponible } from '@camaronera/client-core';
import { cliente } from '../plataforma';
import { verificarHumano } from '../turnstile';
import { BotonTemaComponent } from '../ui/boton-tema.component';
import { IconoComponent } from '../ui/icono.component';
import { mensajeDe } from './errores';

/* La tarjeta de inicio de sesión de la web (frontend/src/pages/login) en pantalla de teléfono. */
@Component({
  selector: 'app-login',
  imports: [FormsModule, IonContent, BotonTemaComponent, IconoComponent],
  template: `
    <ion-content>
      <div class="login-panel">
        <div class="login-theme-controls"><app-boton-tema [conEtiqueta]="true" /></div>
        <div class="login-card">
          <div class="login-card__brand">
            <div class="login-card__logo brand-mark"><app-icono nombre="pools" /></div>
            <h1 class="login-card__title">Iniciar sesión</h1>
          </div>
          <form (ngSubmit)="entrar()" novalidate>
            <div class="form-group">
              <label class="form-label" for="login-email">Correo electrónico</label>
              <input class="form-input" id="login-email" type="email" name="email" inputmode="email"
                autocomplete="username" placeholder="nombre@empresa.com" [(ngModel)]="email" required />
            </div>
            <div class="form-group">
              <label class="form-label" for="login-password">Contraseña</label>
              <input class="form-input" id="login-password" type="password" name="password"
                autocomplete="current-password" placeholder="••••••••••" [(ngModel)]="password" required />
            </div>
            @if (error()) { <p class="form-error" role="alert" style="margin-bottom: 16px">{{ error() }}</p> }
            <div #desafio aria-label="Verificación de acceso"></div>
            <button type="submit" class="btn btn--primary btn--lg btn--block" [disabled]="enviando()">
              @if (enviando()) { <span class="spinner" style="width: 18px; height: 18px"></span> Entrando… }
              @else { Iniciar Sesión }
            </button>
          </form>
          <p class="form-hint" style="margin-top: 16px">El primer ingreso necesita conexión. Después, los registros
            de agua y muestreos se guardan en el teléfono si no hay señal.</p>
          <p class="login-card__footer">Acceso para personal autorizado.<br>© 2026 By Fekas Corp.</p>
        </div>
      </div>
    </ion-content>
  `
})
export class LoginPage {
  private readonly nav = inject(NavController);
  private readonly desafio = viewChild.required<ElementRef<HTMLElement>>('desafio');
  email = '';
  password = '';
  readonly enviando = signal(false);
  readonly error = signal('');

  async entrar() {
    if (!this.email.trim() || !this.password) {
      this.error.set('Escriba su correo y su contraseña.');
      return;
    }
    this.enviando.set(true);
    this.error.set('');
    try {
      const turnstile = await verificarHumano(this.desafio().nativeElement).catch(error => {
        throw error instanceof TypeError ? new ServicioNoDisponible() : error;
      });
      await cliente.entrar({ email: this.email.trim(), password: this.password, ...(turnstile ? { turnstile_token: turnstile } : {}) });
      this.password = '';
      await this.nav.navigateRoot('/piscinas');
    } catch (error) {
      this.error.set(error instanceof ServicioNoDisponible
        ? 'Sin conexión: el primer ingreso necesita red.'
        : mensajeDe(error, 'No se pudo iniciar sesión'));
    } finally {
      this.enviando.set(false);
    }
  }
}
