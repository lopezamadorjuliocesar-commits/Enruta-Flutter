// M-01 · Ruta del día
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { mensajeError } from '../core/api';
import { ParadaResumen } from '../core/models';
import { GeoService, Lectura, distanciaMetros } from '../core/services/geo.service';
import { RutaService } from '../core/services/ruta.service';
import { EstadoComponent } from '../shared/estado.component';
import { diaCorto, diaLargo, distancia, hora } from '../shared/fechas';
import { MoneyPipe } from '../shared/money.pipe';
import { PillComponent } from '../shared/pill.component';
import { ScreenComponent } from './screen.component';

const FORMA: Record<string, string> = { EFECTIVO: 'cobrado en efectivo', TRANSFERENCIA: 'pagado por transferencia', CREDITO: 'a crédito' };

@Component({
  selector: 'app-ruta',
  standalone: true,
  imports: [ScreenComponent, PillComponent, MoneyPipe, EstadoComponent],
  host: { class: 'route-host' },
  template: `
    <app-screen
      [title]="r() ? 'Ruta ' + r()!.ruta.codigo : 'Ruta'"
      [sub]="fecha()"
      [sync]="true"
      [salir]="true"
      tabs="repartidor"
      [actions]="!!r()"
    >
      @if (r()) {
        <app-pill data-right tone="wait">{{ rutas.resueltas() }} / {{ paradas().length }}</app-pill>
      }
      <app-estado [cargando]="cargando()" [error]="error()" [desdeCache]="rutas.desdeCache()" (reintentar)="cargar()" />

      @if (r() && !cargando()) {
        <div class="card">
          <div class="row">
            <span class="k sp">Avance de la jornada</span>
            <span class="v">{{ r()!.ventaCentavos | money }}</span>
          </div>
          <div class="prog" style="margin-top: 10px"><i [style.width.%]="pct()"></i></div>
          <button type="button" class="link" style="margin-top: 8px" (click)="router.navigateByUrl('/m/jornada')">Ver carga de la unidad</button>
        </div>

        @for (s of paradas(); track s.id) {
          @if (s.id === rutas.siguiente()?.id) {
            <div class="card card--hl card--link" (click)="abrir(s)">
              <div class="row">
                <span class="v sp">{{ s.cliente.nombre }}</span>
                <app-pill tone="blue">Siguiente</app-pill>
              </div>
              <p class="k" style="margin-top: 4px">{{ linea(s) }}</p>
              <hr class="divider" />
              @if (s.pedido) {
                <div class="row">
                  <span class="k sp">{{ s.pedido.cajas }} cajas · {{ s.pedido.skus }} productos</span>
                  <span class="v">{{ s.pedido.totalCentavos | money }}</span>
                </div>
              }
              @if (s.saldoClienteCentavos > 0) {
                <div class="row" style="margin-top: 4px">
                  <span class="k sp">Saldo pendiente</span>
                  <span class="v neg">{{ s.saldoClienteCentavos | money }}</span>
                </div>
              }
            </div>
          } @else {
            <div class="card" [class.card--link]="s.estado === 'PENDIENTE'" [class.card--ok]="s.estado === 'ENTREGADA'" [class.card--bad]="s.estado === 'NO_ENTREGADA'" (click)="s.estado === 'PENDIENTE' && abrir(s)">
              <div class="row">
                <span class="v sp">{{ s.cliente.nombre }}</span>
                <app-pill [tone]="s.estado === 'ENTREGADA' ? 'ok' : s.estado === 'NO_ENTREGADA' ? 'bad' : ''">{{ pillText(s) }}</app-pill>
              </div>
              <p class="k" style="margin-top: 4px">{{ linea(s) }}</p>
            </div>
          }
        }
      }

      <div data-actions class="contents">
        @if (rutas.siguiente()) {
          <button type="button" class="btn" style="flex: 1" (click)="router.navigateByUrl('/m/mapa')">Ir a la siguiente parada</button>
        } @else {
          <button type="button" class="btn" style="flex: 1" (click)="router.navigateByUrl('/m/corte')">Ir al corte de jornada</button>
        }
      </div>
    </app-screen>
  `,
})
export class RutaComponent implements OnInit {
  router = inject(Router);
  rutas = inject(RutaService);
  private geo = inject(GeoService);

  cargando = signal(true);
  error = signal<string | null>(null);
  r = this.rutas.rutaDelDia;
  paradas = this.rutas.paradas;
  fecha = computed(() => diaLargo(this.r()?.ruta.fecha));
  /** Posición actual para mostrar distancias a cada parada. */
  posicion = signal<Lectura | null>(this.geo.ultima);
  pct = computed(() => (this.paradas().length ? (this.rutas.resueltas() / this.paradas().length) * 100 : 0));

  ngOnInit() {
    void this.cargar();
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const { datos } = await this.rutas.cargarHoy();
      if (this.rutas.estadoRuta() === 'PLANEADA') {
        await this.router.navigateByUrl('/m/jornada');
        return;
      }
      if (this.rutas.estadoRuta() === 'EN_CURSO') this.geo.seguir(datos.ruta.id);
      void this.geo.obtener().then((l) => this.posicion.set(l)); // refresca distancias
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  abrir(s: ParadaResumen) {
    void this.router.navigate(['/m/parada', s.id]);
  }

  private dist(s: ParadaResumen) {
    const g = this.posicion();
    return g ? distancia(distanciaMetros(g.ubicacion, s.cliente.ubicacion)) : '';
  }

  linea(s: ParadaResumen): string {
    if (s.estado === 'ENTREGADA') {
      if (!s.entrega) return 'Entrega registrada · pendiente de sincronizar';
      const forma = s.entrega.formaCobro ? FORMA[s.entrega.formaCobro] : 'sin cobro';
      return [hora(s.entrega.registradaEn), s.entrega.estado === 'COMPLETA' ? 'completo' : 'parcial', forma].join(' · ');
    }
    if (s.estado === 'NO_ENTREGADA') {
      if (!s.noEntrega) return 'No entrega registrada · pendiente de sincronizar';
      return [s.noEntrega.motivo, s.noEntrega.reprogramarPara ? `reprogramada al ${diaCorto(s.noEntrega.reprogramarPara)}` : null].filter(Boolean).join(' · ');
    }
    const partes = [s.cliente.direccion, this.dist(s)];
    if (s.id === this.rutas.siguiente()?.id) partes.push(s.etaPlaneada ? `llegada ${hora(s.etaPlaneada)}` : '');
    else if (s.cliente.horaCierre) partes.push(`cierra a las ${s.cliente.horaCierre}`);
    return partes.filter(Boolean).join(' · ');
  }

  pillText(s: ParadaResumen): string {
    return s.estado === 'ENTREGADA' ? 'Entregado' : s.estado === 'NO_ENTREGADA' ? 'No entregado' : hora(s.etaPlaneada);
  }
}
