// W-05 · Ficha del cliente en la parada (/m/parada/:id)
import { Component, Input, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { mensajeError } from '../core/api';
import { ParadaDetalle } from '../core/models';
import { RutaService } from '../core/services/ruta.service';
import { EstadoComponent } from '../shared/estado.component';
import { diaCorto } from '../shared/fechas';
import { MoneyPipe } from '../shared/money.pipe';
import { PillComponent } from '../shared/pill.component';
import { ScreenComponent } from './screen.component';

const DIAS: Record<string, string> = { L: 'L', M: 'M', X: 'Mi', J: 'J', V: 'V', S: 'S', D: 'D' };

@Component({
  selector: 'app-cliente',
  standalone: true,
  imports: [ScreenComponent, PillComponent, MoneyPipe, EstadoComponent],
  host: { class: 'route-host' },
  template: `
    <app-screen [title]="d()?.cliente?.nombre ?? 'Parada'" back="/m/ruta" [sync]="true" [actions]="!!d()" [actionsColumn]="true">
      <app-estado [cargando]="cargando()" [error]="error()" [desdeCache]="desdeCache()" (reintentar)="cargar()" />

      @if (d(); as d) {
        <div class="card">
          <p class="k">{{ d.cliente.direccion }}, {{ d.cliente.colonia }}</p>
          <p class="k">{{ d.cliente.canal }} · visita {{ dias() }}</p>
          <p class="k">Contacto: {{ d.cliente.contactoNombre }} · {{ d.cliente.contactoTelefono }}</p>
        </div>

        <div class="row" style="align-items: stretch">
          <div class="card" style="flex: 1">
            <p class="k">Saldo</p>
            <p class="v" style="font-size: 17px">{{ d.cuenta.saldoCentavos | money }}</p>
            <p class="k">{{ d.cuenta.documentosVencidos }} doc. vencido{{ d.cuenta.documentosVencidos === 1 ? '' : 's' }}</p>
          </div>
          <div class="card" style="flex: 1">
            <p class="k">Límite</p>
            <p class="v" style="font-size: 17px">{{ d.cuenta.limiteCreditoCentavos | money }}</p>
            <p class="k">Disponible {{ d.cuenta.disponibleCentavos | money }}</p>
          </div>
        </div>

        <h2 class="section-label">Pedido programado</h2>
        @if (d.pedido; as p) {
          <div class="card">
            <p class="v">{{ cajas() }} cajas · {{ p.lineas.length }} SKU · {{ totalPedido() | money }}</p>
            <p class="k">{{ p.nota ? p.nota + ' · ' : '' }}{{ p.origen === 'PREVENTA' ? 'Preventa' : 'Autoventa' }} del {{ fechaPedido() }} · {{ p.folio }}</p>
          </div>
        } @else {
          <div class="card"><p class="k">Sin pedido programado.</p></div>
        }

        @if (d.visitas.length) {
          <h2 class="section-label">Últimas visitas</h2>
          <div class="row">
            @for (v of d.visitas; track v.fecha) {
              <app-pill [tone]="v.resultado === 'COMPLETA' ? 'ok' : 'bad'">{{ corto(v.fecha) }} · {{ v.resultado === 'COMPLETA' ? 'entregado' : v.resultado === 'PARCIAL' ? 'parcial' : 'no entregado' }}</app-pill>
            }
          </div>
        }

        @if (resuelta()) {
          <div class="card card--ok"><p class="v">Parada {{ estado() === 'ENTREGADA' ? 'entregada' : 'registrada como no entregada' }}.</p></div>
        }
      }

      <div data-actions class="contents">
        @if (!resuelta()) {
          <button type="button" class="btn" style="width: 100%" [disabled]="!d()?.pedido" (click)="ir('entrega')">Entregar pedido</button>
        }
        <div class="row" style="width: 100%">
          <button type="button" class="btn btn--ghost" style="flex: 1" (click)="ir('cobro')">Cobrar</button>
          @if (!resuelta()) {
            <button type="button" class="btn btn--ghost" style="flex: 1" (click)="ir('no-entrega')">No entregar</button>
          } @else {
            <button type="button" class="btn btn--ghost" style="flex: 1" (click)="router.navigateByUrl('/m/ruta')">Volver a la ruta</button>
          }
        </div>
      </div>
    </app-screen>
  `,
})
export class ClienteComponent implements OnInit {
  /** :id de la ruta (parámetro de ruta, vía withComponentInputBinding). */
  @Input({ required: true }) id!: string;
  router = inject(Router);
  private rutas = inject(RutaService);

  cargando = signal(true);
  error = signal<string | null>(null);
  desdeCache = signal(false);
  d = signal<ParadaDetalle | null>(null);

  estado = computed(() => this.rutas.resumen(this.id)?.estado ?? this.d()?.parada.estado ?? 'PENDIENTE');
  resuelta = computed(() => this.estado() !== 'PENDIENTE');
  dias = computed(() => (this.d()?.cliente.diasVisita ?? []).map((x) => DIAS[x] ?? x).join('–'));
  cajas = computed(() => this.d()?.pedido?.lineas.reduce((s, l) => s + l.cantidad, 0) ?? 0);
  totalPedido = computed(() => this.d()?.pedido?.lineas.reduce((s, l) => s + l.cantidad * l.precioUnitarioCentavos, 0) ?? 0);
  fechaPedido = computed(() => diaCorto(this.d()?.pedido?.creadoEn));
  corto = diaCorto;

  ngOnInit() {
    void this.cargar();
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set(null);
    try {
      if (!this.rutas.rutaDelDia()) await this.rutas.cargarHoy().catch(() => undefined);
      const r = await this.rutas.parada(this.id);
      this.d.set(r.datos);
      this.desdeCache.set(r.desdeCache);
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  ir(paso: 'entrega' | 'cobro' | 'no-entrega') {
    void this.router.navigate(['/m/parada', this.id, paso]);
  }
}
