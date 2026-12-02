import { Component, EventEmitter, Input, Output } from '@angular/core';

/** Estado de carga / error / datos en caché, reutilizable por las pantallas. */
@Component({
  selector: 'app-estado',
  standalone: true,
  template: `
    @if (cargando) {
      <div class="card estado" role="status" aria-live="polite"><span class="spinner" aria-hidden="true"></span>Cargando…</div>
    } @else if (error) {
      <div class="card card--bad estado" role="alert">
        <p class="v">No se pudo cargar</p>
        <p class="k">{{ error }}</p>
        <button type="button" class="btn btn--ghost" style="min-height: 36px; margin-top: 8px" (click)="reintentar.emit()">Reintentar</button>
      </div>
    } @else if (desdeCache) {
      <p class="k estado-cache" role="status">Sin conexión · mostrando datos guardados en el dispositivo.</p>
    }
  `,
})
export class EstadoComponent {
  @Input() cargando = false;
  @Input() error: string | null = null;
  @Input() desdeCache = false;
  @Output() reintentar = new EventEmitter<void>();
}
