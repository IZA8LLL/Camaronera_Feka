import { Component, OnInit, OnDestroy, AfterViewInit, ElementRef, signal } from '@angular/core';
import { Router, NavigationEnd, RouterOutlet } from '@angular/router';
import { filter, Subscription } from 'rxjs';
import { getUser, logout } from '../services/auth.service';
import { initNavigation, sections } from '../shared/navigation';
import { initThemeToggle } from '../shared/theme';
import { modules } from '../core/extended-modules';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet],
  template: `
    @if (isLoginRoute()) {
      <main id="router-outlet">
        <router-outlet></router-outlet>
      </main>
    } @else {
      <a class="skip-link" href="#router-outlet" id="skip-content" (click)="onSkipClick($event)">Ir al contenido</a>
      <div class="layout">
        <aside class="layout__sidebar" id="app-sidebar" aria-label="Navegación principal">
          <a class="sidebar-brand" href="#/dashboard" aria-label="By Fekas Corp., inicio">
            <span class="brand-mark"><svg class="icon" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="/icons.svg#pools" /></svg></span>
            <span class="sidebar-brand__text"><strong>by fekas<span class="brand-dot">.</span></strong><small>GESTIÓN ACUÍCOLA</small></span>
          </a>
          <button class="btn btn--ghost mobile-menu-close" id="btn-close-menu" aria-label="Cerrar menú"><svg class="icon" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="/icons.svg#close" /></svg></button>
          <div class="workspace-label"><span class="workspace-monogram">BF</span><div><strong>By Fekas Corp.</strong><small>Espacio de trabajo</small></div></div>
          <nav class="sidebar-nav" aria-label="Módulos del ERP">
            @for (section of navSections; track section.label) {
              <div class="sidebar-section"><p class="sidebar-section__title">{{ section.label }}</p>
                @for (item of section.items; track item.path) {
                  <a [href]="'#' + item.path" class="nav-item" [class.active]="item.path === currentPath()" [attr.aria-current]="item.path === currentPath() ? 'page' : null">
                    <svg class="icon" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use [attr.href]="'/icons.svg#' + item.icon" /></svg><span>{{ item.label }}</span>
                  </a>
                }
              </div>
            }
          </nav>
          <div class="sidebar-footer"><span><svg class="icon" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="/icons.svg#water" /></svg></span><div><strong>Del campo a la gestión.</strong><span>Una operación, una visión.</span></div></div>
        </aside>
        <button id="menu-backdrop" class="menu-backdrop" hidden tabindex="-1" aria-label="Cerrar menú"></button>
        <div class="layout__content">
          <header class="layout__topbar">
            <div class="topbar__context">
              <button id="btn-toggle-menu" class="btn btn--ghost mobile-menu-toggle" aria-label="Abrir menú" aria-controls="app-sidebar" aria-expanded="false"><svg class="icon" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="/icons.svg#menu" /></svg></button>
              <span class="topbar__workspace">Espacio de trabajo</span><span class="topbar__divider" aria-hidden="true">/</span><span class="topbar__title">{{ currentTitle() }}</span>
            </div>
            <div class="topbar__actions">
              <span><button type="button" class="btn theme-toggle" data-theme-toggle aria-label="Modo oscuro" [attr.aria-pressed]="isDarkTheme()" [title]="isDarkTheme() ? 'Cambiar al tema claro' : 'Cambiar al tema oscuro'"><svg class="icon" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use [attr.href]="isDarkTheme() ? '/icons.svg#moon' : '/icons.svg#sun'" /></svg><span class="theme-toggle__label">Modo oscuro</span></button></span>
              <div class="topbar__user">
                <div class="topbar__avatar" aria-hidden="true">{{ userInitial() }}</div>
                <div class="topbar__identity">
                  <span class="topbar__name">{{ userName() }}</span>
                  <span class="topbar__email">{{ userEmail() }}</span>
                </div>
              </div>
              <button class="btn btn--ghost btn--sm" id="btn-logout" (click)="onLogout()" title="Cerrar sesión" aria-label="Cerrar sesión">
                <span><svg class="icon" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="/icons.svg#logout" /></svg></span><span class="logout-label">Salir</span>
              </button>
            </div>
          </header>
          <main class="layout__main" id="router-outlet" tabindex="-1">
            <router-outlet></router-outlet>
          </main>
          <footer class="layout__footer"><span>By Fekas Corp.</span><span>Gestión acuícola integral</span></footer>
        </div>
      </div>
    }
  `
})
export class AppComponent implements OnInit, OnDestroy, AfterViewInit {
  readonly isLoginRoute = signal(false);
  readonly currentTitle = signal('Resumen operativo');
  readonly currentPath = signal('/dashboard');
  readonly userName = signal('Usuario');
  readonly userEmail = signal('');
  readonly userInitial = signal('U');

  navSections = sections;
  readonly isDarkTheme = signal(document.documentElement.dataset.theme === 'dark');

  private sub?: Subscription;
  private disposeNav?: () => void;

  constructor(private router: Router, private el: ElementRef) {}

  ngOnInit(): void {
    this.updateContext();
    this.sub = this.router.events
      .pipe(filter(event => event instanceof NavigationEnd))
      .subscribe(() => {
        this.updateContext();
        setTimeout(() => {
          this.rebindUi();
        }, 0);
      });
  }

  ngAfterViewInit(): void {
    this.rebindUi();
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
    this.disposeNav?.();
  }

  onSkipClick(event: Event): void {
    event.preventDefault();
    this.el.nativeElement.querySelector('#router-outlet')?.focus();
  }

  async onLogout(): Promise<void> {
    if (confirm('¿Está seguro de cerrar sesión en By Fekas Corp.?')) {
      await logout();
      this.router.navigate(['/login']);
    }
  }

  private updateContext(): void {
    const rawUrl = this.router.url.split('?')[0];
    const path = rawUrl && rawUrl !== '/' ? rawUrl : '/dashboard';
    this.currentPath.set(path);
    this.isLoginRoute.set(path.includes('login'));

    const user = getUser();
    const name = user?.nombre || 'Usuario';
    this.userName.set(name);
    this.userEmail.set(user?.email || '');
    this.userInitial.set((name.charAt(0) || 'U').toUpperCase());

    const titles: Record<string, string> = {
      '/dashboard': 'Resumen operativo',
      '/piscinas': 'Piscinas y Estanques',
      '/mapa': 'Mapa de Piscinas',
      '/form-muestreo': 'Muestreo Biométrico',
      '/form-agua': 'Calidad del Agua',
      '/form-alimentacion': 'Registro de Alimentación',
      '/compras': 'Compras y Proveedores',
      '/usuarios': 'Usuarios y Accesos',
      '/cuenta': 'Mi Cuenta',
      '/login': 'Iniciar Sesión'
    };
    for (const module of modules) titles[`/${module.key}`] = module.title;
    this.currentTitle.set(titles[path] || 'By Fekas Corp.');
    this.isDarkTheme.set(document.documentElement.dataset['theme'] === 'dark');
  }

  private rebindUi(): void {
    this.disposeNav?.();
    this.disposeNav = undefined;
    if (!this.isLoginRoute() && document.getElementById('app-sidebar') && document.getElementById('btn-toggle-menu')) {
      this.disposeNav = initNavigation();
    }
    initThemeToggle(this.el.nativeElement);
  }
}
