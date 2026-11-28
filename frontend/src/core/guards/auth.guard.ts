import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { isAuthenticated } from '../../services/auth.service';
import { showToast } from '../toast';

/**
 * Verifica si el usuario tiene una sesión activa.
 * Si no está autenticado, redirige al login con notificación.
 */
export const authGuard: CanActivateFn = async () => {
  const router = inject(Router);
  if (!(await isAuthenticated())) {
    showToast('Debe iniciar sesión para acceder al sistema', 'warning');
    return router.parseUrl('/login');
  }
  return true;
};
