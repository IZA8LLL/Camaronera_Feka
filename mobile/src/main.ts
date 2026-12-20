import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter, withHashLocation } from '@angular/router';
import { provideZoneChangeDetection } from '@angular/core';
import { provideIonicAngular } from '@ionic/angular';
import { AppComponent } from './app/app.component';
import { rutas } from './app/rutas';
import { aplicarTemaGuardado } from './app/ui/tema';

aplicarTemaGuardado();

bootstrapApplication(AppComponent, {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideIonicAngular({ mode: 'md' }),
    provideRouter(rutas, withHashLocation())
  ]
}).catch(error => console.error(error));
