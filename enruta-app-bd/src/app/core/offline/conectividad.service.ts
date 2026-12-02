import { Injectable, signal } from '@angular/core';

/** Estado de conexión del navegador. */
@Injectable({ providedIn: 'root' })
export class ConectividadService {
  readonly enLinea = signal(typeof navigator === 'undefined' ? true : navigator.onLine);

  constructor() {
    if (typeof window === 'undefined') return;
    window.addEventListener('online', () => this.enLinea.set(true));
    window.addEventListener('offline', () => this.enLinea.set(false));
  }
}
