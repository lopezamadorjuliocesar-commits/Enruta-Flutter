import { HttpErrorResponse } from '@angular/common/http';
import { environment } from '../../environments/environment';
import { ApiError } from './models';

export const API = environment.apiUrl;
/** Origen del backend (para resolver URLs de /uploads). */
export const ORIGEN_BACKEND = new URL(environment.apiUrl).origin;

export const urlArchivo = (rutaRelativa: string) => `${ORIGEN_BACKEND}${rutaRelativa}`;

/** true si el error es de red (sin conexión / backend caído). */
export const esErrorDeRed = (e: unknown) => e instanceof HttpErrorResponse && (e.status === 0 || e.status === 504);

/** Mensaje legible para mostrar en pantalla. */
export function mensajeError(e: unknown): string {
  if (e instanceof HttpErrorResponse) {
    if (e.status === 0) return 'Sin conexión con el servidor.';
    const cuerpo = e.error as Partial<ApiError> | null;
    if (cuerpo?.error?.mensaje) return cuerpo.error.mensaje;
    return `Error ${e.status}`;
  }
  if (e instanceof Error) return e.message;
  return 'Ocurrió un error inesperado.';
}

/** UUID v4 (Idempotency-Key). */
export function nuevoId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}
