// src/app/core/guards/auth.guard.ts — protección de rutas por sesión y rol.
import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Rol } from '../models';
import { AuthService } from '../services/auth.service';

/** Requiere sesión iniciada. */
export const authGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  return auth.estaAutenticada() || inject(Router).createUrlTree(['/m/login']);
};

/** Requiere uno de los roles indicados; si no, redirige al inicio de su rol. */
export function rolGuard(...roles: Rol[]): CanActivateFn {
  return () => {
    const auth = inject(AuthService);
    const router = inject(Router);
    if (!auth.estaAutenticada()) return router.createUrlTree(['/m/login']);
    const rol = auth.rol();
    return (rol !== null && roles.includes(rol)) || router.createUrlTree([auth.inicioPorRol(rol)]);
  };
}

/** En /m/login: si ya hay sesión, ir directo al inicio del rol. */
export const invitadoGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  return !auth.estaAutenticada() || inject(Router).createUrlTree([auth.inicioPorRol()]);
};
