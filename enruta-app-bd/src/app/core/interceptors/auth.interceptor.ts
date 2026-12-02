import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { from, switchMap, tap } from 'rxjs';
import { API } from '../api';
import { AuthService } from '../services/auth.service';

/** Agrega "Authorization: Bearer <token>" a las llamadas a la API y cierra sesión ante un 401. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith(API) || req.url.endsWith('/auth/login')) return next(req);
  const auth = inject(AuthService);
  return from(auth.token()).pipe(
    switchMap((t) => next(t ? req.clone({ setHeaders: { Authorization: `Bearer ${t}` } }) : req)),
    tap({
      error: (e: unknown) => {
        if (e instanceof HttpErrorResponse && e.status === 401 && auth.estaAutenticada()) {
          void auth.cerrarSesion('Tu sesión expiró. Vuelve a entrar; las operaciones pendientes se conservan.');
        }
      },
    }),
  );
};
