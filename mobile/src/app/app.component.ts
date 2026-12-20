import { Component, inject, type OnDestroy, type OnInit } from '@angular/core';
import { IonApp, IonRouterOutlet, NavController } from '@ionic/angular';
import type { PluginListenerHandle } from '@capacitor/core';
import { alCambiarRed, alCerrarSesion, enviarPendientes } from './plataforma';
import { AvisosComponent } from './ui/avisos.component';

@Component({
  selector: 'app-root',
  imports: [IonApp, IonRouterOutlet, AvisosComponent],
  template: '<ion-app><ion-router-outlet /><app-avisos /></ion-app>'
})
export class AppComponent implements OnInit, OnDestroy {
  private readonly nav = inject(NavController);
  private escucha: PluginListenerHandle | null = null;

  async ngOnInit() {
    // Como raíz: las pantallas de la sesión anterior (con sus datos) se destruyen, no quedan ocultas detrás.
    alCerrarSesion(() => void this.nav.navigateRoot('/login'));
    // Lo que quedó pendiente de la última vez sale en cuanto hay red.
    this.escucha = await alCambiarRed(enLinea => { if (enLinea) void enviarPendientes(); });
    void enviarPendientes();
  }

  ngOnDestroy() {
    void this.escucha?.remove();
  }
}
