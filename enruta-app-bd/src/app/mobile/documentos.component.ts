// Documentos del operador: Carta Porte 3.1 (simulación) y datos SICT de la unidad y la licencia.
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit, inject, signal } from '@angular/core';
import { mensajeError } from '../core/api';
import { CartaPorteRespuesta } from '../core/models';
import { CartaPorteService } from '../core/services/carta-porte.service';
import { RutaService } from '../core/services/ruta.service';
import { CartaPorteVistaComponent } from '../shared/carta-porte-vista.component';
import { EstadoComponent } from '../shared/estado.component';
import { ScreenComponent } from './screen.component';

@Component({
  selector: 'app-documentos',
  standalone: true,
  imports: [ScreenComponent, EstadoComponent, CartaPorteVistaComponent],
  host: { class: 'route-host' },
  template: `
    <app-screen title="Carta Porte y SICT" [sub]="cp() ? 'Ruta ' + cp()!.ruta.codigo : ''" tabs="repartidor" [sync]="true" [actions]="!!cp()">
      <app-estado [cargando]="cargando()" [error]="error()" [desdeCache]="desdeCache()" (reintentar)="cargar()" />
      @if (sinRuta()) {
        <div class="card"><p class="v">No tienes una ruta asignada hoy.</p></div>
      }
      <app-carta-porte-vista [datos]="cp()" />
      @if (accionError()) { <p class="form-error" role="alert">{{ accionError() }}</p> }

      <div data-actions class="contents">
        <button type="button" class="btn btn--ghost" style="flex: 1" (click)="imprimir()">Imprimir</button>
        <button type="button" class="btn" style="flex: 2" [disabled]="simulando() || !!cp()?.faltantes?.length" (click)="simular()">
          {{ simulando() ? 'Generando…' : cp()?.emitida ? 'Volver a simular' : 'Simular emisión' }}
        </button>
      </div>
    </app-screen>
  `,
})
export class DocumentosComponent implements OnInit {
  private rutas = inject(RutaService);
  private svc = inject(CartaPorteService);

  cargando = signal(true);
  error = signal<string | null>(null);
  desdeCache = signal(false);
  sinRuta = signal(false);
  cp = signal<CartaPorteRespuesta | null>(null);
  simulando = signal(false);
  accionError = signal<string | null>(null);

  ngOnInit() {
    void this.cargar();
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set(null);
    this.sinRuta.set(false);
    try {
      const { datos: ruta } = await this.rutas.cargarHoy();
      const r = await this.svc.obtener(ruta.ruta.id);
      this.cp.set(r.datos);
      this.desdeCache.set(r.desdeCache);
    } catch (e) {
      if (e instanceof HttpErrorResponse && e.status === 404) this.sinRuta.set(true);
      else this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  async simular() {
    const c = this.cp();
    if (!c) return;
    this.simulando.set(true);
    this.accionError.set(null);
    try {
      this.cp.set(await this.svc.simular(c.ruta.id));
    } catch (e) {
      this.accionError.set(mensajeError(e));
    } finally {
      this.simulando.set(false);
    }
  }

  imprimir() {
    window.print();
  }
}
