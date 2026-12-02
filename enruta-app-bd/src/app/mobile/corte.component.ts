// M-05 · Corte de jornada / liquidación
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { mensajeError } from '../core/api';
import { Corte, CorteResumen } from '../core/models';
import { ColaOfflineService } from '../core/offline/cola-offline.service';
import { ConectividadService } from '../core/offline/conectividad.service';
import { CorteService } from '../core/services/corte.service';
import { GeoService } from '../core/services/geo.service';
import { RutaService } from '../core/services/ruta.service';
import { EstadoComponent } from '../shared/estado.component';
import { diaCorto } from '../shared/fechas';
import { MoneyPipe } from '../shared/money.pipe';
import { ScreenComponent } from './screen.component';

const ESTADO_CORTE: Record<Corte['estado'], string> = {
  CUADRADO: 'Corte cuadrado',
  PENDIENTE_APROBACION: 'Enviado a aprobación',
  APROBADO: 'Aprobado por supervisión',
  RECHAZADO: 'Rechazado por supervisión',
};

@Component({
  selector: 'app-corte',
  standalone: true,
  imports: [ScreenComponent, MoneyPipe, EstadoComponent],
  host: { class: 'route-host' },
  template: `
    <app-screen title="Corte de jornada" [sub]="sub()" tabs="repartidor" [sync]="true" [salir]="true" [actions]="!!r()">
      <app-estado [cargando]="cargando()" [error]="error()" [desdeCache]="desdeCache()" (reintentar)="cargar()" />

      @if (r(); as r) {
        <div class="row" style="align-items: stretch">
          <div class="card" style="flex: 1"><p class="k">Paradas</p><p class="big">{{ r.paradasResueltas }}/{{ r.paradasTotales }}</p></div>
          <div class="card" style="flex: 1"><p class="k">Venta</p><p class="big">{{ r.ventaCentavos | money }}</p></div>
        </div>

        <div class="card">
          <p class="v" style="margin-bottom: 6px">Inventario de la unidad</p>
          <div class="row"><span class="k sp">Cargado</span><span class="v">{{ r.cajasCargadas }} cajas</span></div>
          <div class="row"><span class="k sp">Vendido</span><span class="v">{{ r.cajasVendidas }}</span></div>
          <div class="row">
            <span class="k sp">Devuelto</span>
            @if (corte()) {
              <span class="v">{{ corte()!.cajasDevueltas }}</span>
            } @else {
              <input class="input" style="width: 90px; height: 32px; text-align: right" type="number" min="0" [max]="r.cajasCargadas - r.cajasVendidas" aria-label="Cajas devueltas" [value]="devueltas()" (input)="devueltas.set(+$any($event.target).value || 0)" />
            }
          </div>
          <hr class="divider" />
          <div class="row"><span class="k sp">Diferencia</span><span class="v" [class.neg]="diffCajas() !== 0">{{ diffCajas() }} cajas</span></div>
        </div>

        <div class="card" [class.card--bad]="excede()" [class.card--ok]="!excede() && !!corte()">
          <p class="v" style="margin-bottom: 6px">Efectivo</p>
          <div class="row"><span class="k sp">Cobrado en sistema</span><span class="v">{{ r.efectivoSistemaCentavos | money }}</span></div>
          <div class="row">
            <span class="k sp">Declarado</span>
            @if (corte()) {
              <span class="v">{{ corte()!.efectivoDeclaradoCentavos | money }}</span>
            } @else {
              <input class="input" style="width: 130px; height: 32px; text-align: right" type="number" inputmode="decimal" min="0" step="0.01" aria-label="Efectivo declarado" [value]="declaradoPesos()" (input)="declaradoPesos.set($any($event.target).value)" />
            }
          </div>
          <hr class="divider" />
          <div class="row"><span class="k sp">{{ diferencia() >= 0 ? 'Faltante' : 'Sobrante' }}</span><span class="v" [class.neg]="diferencia() !== 0">{{ abs(diferencia()) | money }}</span></div>
          @if (corte(); as c) {
            <p class="k" style="margin-top: 8px"><b>{{ estadoTexto(c) }}</b>{{ c.justificacion ? ' · ' + c.justificacion : '' }}</p>
          } @else if (excede()) {
            <p class="k" style="margin-top: 8px">Supera la tolerancia de {{ r.toleranciaCentavos | money }}. Escribe una justificación para enviar a aprobación.</p>
            <textarea class="input input--area" placeholder="Escribe qué ocurrió…" aria-label="Justificación" [value]="text()" (input)="text.set($any($event.target).value)"></textarea>
          }
        </div>

        @if (!corte() && bloqueo()) {
          <p class="k">{{ bloqueo() }}</p>
        }
        @if (envioError()) {
          <p class="form-error" role="alert">{{ envioError() }}</p>
        }
      }

      <div data-actions class="contents">
        @if (corte(); as c) {
          <button type="button" class="btn" style="flex: 1" disabled>{{ estadoTexto(c) }}</button>
        } @else {
          <button type="button" class="btn" style="flex: 1" [disabled]="!canSend()" (click)="enviar()">
            {{ enviando() ? 'Enviando…' : excede() ? 'Enviar a aprobación' : 'Cerrar jornada' }}
          </button>
        }
      </div>
    </app-screen>
  `,
})
export class CorteComponent implements OnInit {
  private rutas = inject(RutaService);
  private cortes = inject(CorteService);
  private geo = inject(GeoService);
  private cola = inject(ColaOfflineService);
  private red = inject(ConectividadService);

  cargando = signal(true);
  error = signal<string | null>(null);
  desdeCache = signal(false);
  enviando = signal(false);
  envioError = signal<string | null>(null);
  r = signal<CorteResumen | null>(null);
  corte = signal<Corte | null>(null);
  declaradoPesos = signal('0');
  devueltas = signal(0);
  text = signal('');
  abs = Math.abs;

  sub = computed(() => {
    const r = this.r();
    return r ? `${r.ruta.codigo} · ${diaCorto(r.ruta.fecha)} · ${r.repartidor.nombre}` : '';
  });
  declarado = computed(() => this.corte()?.efectivoDeclaradoCentavos ?? Math.max(0, Math.round((parseFloat(this.declaradoPesos()) || 0) * 100)));
  diferencia = computed(() => (this.r()?.efectivoSistemaCentavos ?? 0) - this.declarado());
  excede = computed(() => Math.abs(this.diferencia()) > (this.r()?.toleranciaCentavos ?? 0));
  diffCajas = computed(() => {
    const r = this.r();
    if (!r) return 0;
    return r.cajasCargadas - r.cajasVendidas - (this.corte()?.cajasDevueltas ?? this.devueltas());
  });
  bloqueo = computed(() => {
    if (!this.red.enLinea()) return 'El corte requiere conexión: las cifras del sistema se calculan en el servidor.';
    if (this.cola.pendientes() > 0) return `Espera a que se sincronicen ${this.cola.pendientes()} operaciones pendientes antes del corte.`;
    if (this.rutas.estadoRuta() !== 'EN_CURSO') return 'La ruta no está en curso.';
    return null;
  });
  canSend = computed(() => !this.enviando() && !this.bloqueo() && (!this.excede() || this.text().trim().length >= 10));

  ngOnInit() {
    void this.cargar();
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const { datos: ruta } = await this.rutas.cargarHoy();
      const { datos, desdeCache } = await this.cortes.resumen(ruta.ruta.id);
      this.r.set(datos);
      this.corte.set(datos.corte);
      this.desdeCache.set(desdeCache);
      if (!datos.corte) {
        this.declaradoPesos.set((datos.efectivoSistemaCentavos / 100).toFixed(2));
        this.devueltas.set(Math.max(0, datos.cajasCargadas - datos.cajasVendidas));
      }
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  estadoTexto(c: Corte) {
    return ESTADO_CORTE[c.estado];
  }

  async enviar() {
    const r = this.r();
    if (!r || !this.canSend()) return;
    this.enviando.set(true);
    this.envioError.set(null);
    try {
      const res = await this.cortes.registrar(r.ruta.id, {
        efectivoDeclaradoCentavos: this.declarado(),
        cajasDevueltas: this.devueltas(),
        justificacion: this.excede() ? this.text().trim() : null,
      });
      if (res.estado === 'ENVIADA') this.corte.set(res.respuesta);
      this.geo.detener();
      await this.rutas.cargarHoy().catch(() => undefined);
    } catch (e) {
      this.envioError.set(mensajeError(e));
    } finally {
      this.enviando.set(false);
    }
  }
}
