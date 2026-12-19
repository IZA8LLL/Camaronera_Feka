import { Routes } from '@angular/router';
import { authGuard } from '../core/guards/auth.guard';
import { LoginComponent } from './pages/login/login.component';
import { DashboardComponent } from './pages/dashboard/dashboard.component';
import { PiscinasListComponent } from './pages/piscinas-list/piscinas-list.component';
import { FormAguaComponent } from './pages/form-agua/form-agua.component';
import { FormMuestreoComponent } from './pages/form-muestreo/form-muestreo.component';
import { FormAlimentacionComponent } from './pages/form-alimentacion/form-alimentacion.component';
import { ComprasComponent } from './pages/compras/compras.component';
import { ExtendedComponent } from './pages/extended/extended.component';
import { modules } from '../core/extended-modules';

export const routes: Routes = [
  { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
  { path: 'login', component: LoginComponent, title: 'Iniciar Sesión · By Fekas Corp.' },
  { path: 'dashboard', component: DashboardComponent, canActivate: [authGuard], title: 'Resumen Operativo · By Fekas Corp.' },
  { path: 'piscinas', component: PiscinasListComponent, canActivate: [authGuard], title: 'Piscinas y Estanques · By Fekas Corp.' },
  { path: 'mapa', loadComponent: () => import('./pages/mapa/mapa.component').then(m => m.MapaComponent), canActivate: [authGuard], title: 'Mapa de Piscinas · By Fekas Corp.' },
  { path: 'form-muestreo', component: FormMuestreoComponent, canActivate: [authGuard], title: 'Muestreo Biométrico · By Fekas Corp.' },
  { path: 'form-agua', component: FormAguaComponent, canActivate: [authGuard], title: 'Calidad del Agua · By Fekas Corp.' },
  { path: 'form-alimentacion', component: FormAlimentacionComponent, canActivate: [authGuard], title: 'Alimentación · By Fekas Corp.' },
  { path: 'compras', component: ComprasComponent, canActivate: [authGuard], title: 'Compras y Proveedores · By Fekas Corp.' },
  { path: 'usuarios', loadComponent: () => import('./pages/usuarios/usuarios.component').then(m => m.UsuariosComponent), canActivate: [authGuard], title: 'Usuarios y Accesos · By Fekas Corp.' },
  { path: 'cuenta', loadComponent: () => import('./pages/cuenta/cuenta.component').then(m => m.CuentaComponent), canActivate: [authGuard], title: 'Mi Cuenta · By Fekas Corp.' },
  ...modules.map(module => ({ path: module.key, component: ExtendedComponent,
    canActivate: [authGuard], data: { moduleKey: module.key }, title: `${module.title} · By Fekas Corp.` })),
  { path: '**', redirectTo: 'dashboard' }
];
