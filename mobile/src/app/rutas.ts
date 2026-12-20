import type { CanActivateFn, Routes } from '@angular/router';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { ServicioNoDisponible } from '@camaronera/client-core';
import { cliente, haySesionGuardada } from './plataforma';

/* Sin red no se puede comprobar la sesión, pero si hay una guardada se entra: las piscinas se ven
   desde la última copia y los registros esperan en la cola. */
const conSesion: CanActivateFn = async () => {
  const router = inject(Router);
  await cliente.recuperarUsuario();
  try {
    return await cliente.restaurar() || router.parseUrl('/login');
  } catch (error) {
    if (error instanceof ServicioNoDisponible && await haySesionGuardada()) return true;
    return router.parseUrl('/login');
  }
};

export const rutas: Routes = [
  { path: 'login', loadComponent: () => import('./paginas/login.page').then(m => m.LoginPage) },
  { path: 'piscinas', canActivate: [conSesion], loadComponent: () => import('./paginas/piscinas.page').then(m => m.PiscinasPage) },
  { path: 'registro/:piscina', canActivate: [conSesion], loadComponent: () => import('./paginas/registro.page').then(m => m.RegistroPage) },
  { path: 'pendientes', canActivate: [conSesion], loadComponent: () => import('./paginas/pendientes.page').then(m => m.PendientesPage) },
  { path: '', pathMatch: 'full', redirectTo: 'piscinas' },
  { path: '**', redirectTo: 'piscinas' }
];
