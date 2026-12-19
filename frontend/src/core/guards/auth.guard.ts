import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { isAuthenticated } from '../../services/auth.service';
import { ServicioNoDisponible } from '../../services/api.service';
import { showToast } from '../toast';

/**
 * Verifica si el usuario tiene una sesión activa.
 * Si no está autenticado, redirige al login con notificación. Si el servidor no responde, la sesión
 * no se da por perdida: la cookie sigue y al recargar más tarde se recupera.
 */
export const authGuard: CanActivateFn = async () => {
  const router = inject(Router);
  try {
    if (await isAuthenticated()) return true;
    showToast('Debe iniciar sesión para acceder al sistema', 'warning');
  } catch (error) {
    if (!(error instanceof ServicioNoDisponible)) throw error;
    showToast(error.error, 'error', 8000);
  }
  return router.parseUrl('/login');
};
