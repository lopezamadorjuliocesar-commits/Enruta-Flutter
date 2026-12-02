// M-06 · App del negocio receptor
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { mensajeError } from '../core/api';
import { NegocioResumen } from '../core/models';
import { EntregaService } from '../core/services/entrega.service';
import { EstadoComponent } from '../shared/estado.component';
import { diaLargo, hora } from '../shared/fechas';
import { MapComponent, MapPath, MapPin } from '../shared/map.component';
import { MoneyPipe } from '../shared/money.pipe';
import { PillComponent } from '../shared/pill.component';
import { ScreenComponent } from './screen.component';

@Component({
  selector: 'app-negocio',
  standalone: true,
  imports: [ScreenComponent, MapComponent, PillComponent, MoneyPipe, EstadoComponent],
  host: { class: 'route-host' },
  template: `
    <app-screen title="Mis entregas" [sub]="n()?.cliente?.nombre ?? ''" tone="client" tabs="negocio" [salir]="true" [actions]="true">
      <app-estado [cargando]="cargando()" [error]="error()" [desdeCache]="desdeCache()" (reintentar)="cargar()" />

      @if (n(); as n) {
        @if (n.registroPendiente) {
          <div class="card card--hl"><p class="v">Tu registro está en revisión</p><p class="k">El distribuidor revisará tus datos. Mientras tanto puedes completar "Mi cuenta".</p></div>
        }
        @if (n.proxima; as p) {
          <div class="card card--hl">
            <div class="row">
              <span class="v sp" style="font-size: 16px">{{ p.etaPlaneada ? 'Llega hoy a las ' + hora(p.etaPlaneada) : 'Llega hoy' }}</span>
              <app-pill tone="wait">En camino</app-pill>
            </div>
            <p class="k" style="margin-top: 4px">Ruta {{ p.rutaCodigo }} · reparte {{ p.repartidorNombre }}</p>
            <app-map style="height: 180px; margin-top: 10px" [pins]="pins()" [paths]="paths()" label="Unidad acercándose al negocio" />
            <hr class="divider" />
            <div class="row">
              <span class="k sp">{{ p.cajas }} cajas · {{ p.skus }} productos</span>
              <span class="v">{{ p.totalCentavos | money }}</span>
            </div>
          </div>
        } @else {
          <div class="card"><p class="k">No tienes entregas programadas para hoy.</p></div>
        }

        <h2 class="k" style="font-weight: 600; margin-top: 4px">Historial</h2>
        @for (h of n.historial; track h.entregaId) {
          <div class="card" [class.card--ok]="h.estado === 'COMPLETA'" [class.card--bad]="h.estado === 'PARCIAL'">
            <div class="row">
              <span class="v sp">{{ fecha(h.registradaEn) }}</span>
              <app-pill [tone]="h.estado === 'COMPLETA' ? 'ok' : 'bad'">{{ h.estado === 'COMPLETA' ? 'Completo' : 'Parcial' }}</app-pill>
            </div>
            <div class="row" style="margin-top: 4px">
              <span class="k sp">{{ h.folio }}{{ h.cajasFaltantes ? ' · faltó ' + h.cajasFaltantes + (h.cajasFaltantes === 1 ? ' caja' : ' cajas') : '' }}</span>
              <span class="v">{{ h.totalCentavos | money }}</span>
            </div>
          </div>
        } @empty {
          <p class="k">Todavía no hay entregas registradas.</p>
        }

        <div class="card">
          <div class="row">
            <span class="k sp">Saldo de mi cuenta</span>
            <span class="v" [class.neg]="n.cuenta.saldoCentavos > 0">{{ n.cuenta.saldoCentavos | money }}</span>
          </div>
          @if (n.cuenta.documentosVencidos) {
            <p class="k">{{ n.cuenta.documentosVencidos }} documento{{ n.cuenta.documentosVencidos === 1 ? '' : 's' }} vencido{{ n.cuenta.documentosVencidos === 1 ? '' : 's' }}</p>
          }
        </div>
      }

      <div data-actions class="contents">
        <button type="button" class="btn btn--ghost" style="flex: 1" [disabled]="!n()?.historial?.length" (click)="router.navigateByUrl('/m/reportar')">Reportar problema</button>
        <button type="button" class="btn" style="flex: 1" (click)="router.navigateByUrl('/m/pedir')">Pedir más</button>
      </div>
    </app-screen>
  `,
})
export class NegocioComponent implements OnInit {
  router = inject(Router);
  private entregas = inject(EntregaService);

  cargando = signal(true);
  error = signal<string | null>(null);
  desdeCache = signal(false);
  n = signal<NegocioResumen | null>(null);
  hora = hora;
  fecha = (iso: string) => diaLargo(iso);

  pins = computed<MapPin[]>(() => {
    const n = this.n();
    if (!n) return [];
    const pins: MapPin[] = [{ id: 'negocio', ubicacion: n.cliente.ubicacion, status: 'done', label: '●', title: 'Tu negocio' }];
    if (n.proxima?.unidad) pins.unshift({ id: 'unidad', ubicacion: n.proxima.unidad.ubicacion, label: '🚚', title: 'Unidad' });
    return pins;
  });
  paths = computed<MapPath[]>(() => {
    const n = this.n();
    return n?.proxima?.unidad ? [{ tone: 'blue', points: [n.proxima.unidad.ubicacion, n.cliente.ubicacion] }] : [];
  });

  ngOnInit() {
    void this.cargar();
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const r = await this.entregas.resumenNegocio();
      this.n.set(r.datos);
      this.desdeCache.set(r.desdeCache);
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }
}
