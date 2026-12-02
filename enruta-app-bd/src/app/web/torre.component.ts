// M-07 / W-13 · Torre de control
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { mensajeError } from '../core/api';
import { Alerta } from '../core/models';
import { TorreService } from '../core/services/torre.service';
import { EstadoComponent } from '../shared/estado.component';
import { diaLargo, hace } from '../shared/fechas';
import { MapComponent, MapPath, MapPin } from '../shared/map.component';
import { MoneyPipe } from '../shared/money.pipe';
import { PillComponent } from '../shared/pill.component';
import { SidebarComponent } from './sidebar.component';

@Component({
  selector: 'app-torre',
  standalone: true,
  imports: [MapComponent, PillComponent, MoneyPipe, EstadoComponent, SidebarComponent],
  template: `
    <div class="shell">
      <app-sidebar />

      <main class="main">
        <div class="row">
          <h1 class="main__title sp">{{ titulo() }}</h1>
          <app-pill [tone]="torre.enVivo() ? 'blue' : ''">{{ torre.enVivo() ? 'En vivo' : 'Actualiza cada 30 s' }}</app-pill>
        </div>
        <app-estado [cargando]="cargando()" [error]="error()" (reintentar)="cargar()" />

        @if (r(); as r) {
          <section class="kpis" aria-label="Indicadores del día">
            <div class="kpi"><p class="k">Rutas activas</p><p class="big">{{ r.kpis.rutasActivas }}<span class="k"> / {{ r.kpis.rutasTotales }}</span></p></div>
            <div class="kpi">
              <p class="k">Avance</p>
              <p class="big">{{ r.kpis.avancePct }}%</p>
              <div class="prog" style="margin-top: 6px"><i [style.width.%]="r.kpis.avancePct"></i></div>
            </div>
            <div class="kpi"><p class="k">Venta del día</p><p class="big">{{ r.kpis.ventaCentavos | money }}</p></div>
            <div class="kpi"><p class="k">Devolución</p><p class="big" [class.neg]="r.kpis.devolucionPct > 0">{{ r.kpis.devolucionPct }}%</p></div>
          </section>

          <app-map class="main__map" [legend]="true" [pins]="pins()" [paths]="paths()" label="Mapa en vivo de unidades y paradas" />
        }
      </main>

      <aside class="alerts" aria-label="Alertas">
        <div class="row">
          <h2 class="v sp">Alertas</h2>
          <app-pill tone="bad">{{ torre.alertas().length }}</app-pill>
        </div>
        @if (accionError()) {
          <p class="form-error" role="alert">{{ accionError() }}</p>
        }
        @if (torre.alertas().length === 0) {
          <p class="k">Sin alertas pendientes.</p>
        }
        @for (a of torre.alertas(); track a.id) {
          <article class="acard" [class.acard--bad]="a.severidad === 'CRITICA'" [class.acard--hl]="a.severidad === 'ATENCION'">
            <p class="v">{{ a.titulo }}</p>
            <p class="k">{{ a.detalle }}</p>
            <p class="k">{{ hace(a.creadaEn) }}</p>
            <div class="row" style="margin-top: 8px">
              @if (a.requiereAprobacion) {
                <button type="button" class="abtn" [disabled]="procesando() === a.id" (click)="aprobar(a)">Aprobar</button>
              } @else {
                <button type="button" class="abtn abtn--ghost" [disabled]="procesando() === a.id" (click)="resolver(a)">Marcar atendida</button>
              }
            </div>
          </article>
        }
      </aside>
    </div>
  `,
})
export class TorreComponent implements OnInit {
  torre = inject(TorreService);
  private destroyRef = inject(DestroyRef);
  hace = hace;

  cargando = signal(true);
  error = signal<string | null>(null);
  accionError = signal<string | null>(null);
  procesando = signal<string | null>(null);
  r = this.torre.resumen;
  titulo = computed(() => (this.r() ? `${this.r()!.zona} · ${diaLargo(this.r()!.fecha)}` : 'Torre de control'));

  pins = computed<MapPin[]>(() => {
    const r = this.r();
    if (!r) return [];
    const pins: MapPin[] = r.rutas.flatMap((ruta) =>
      ruta.paradas.map((p) => ({
        id: p.id,
        ubicacion: p.ubicacion,
        label: String(p.secuencia),
        title: `${ruta.codigo} · ${p.clienteNombre}`,
        status: p.estado === 'ENTREGADA' ? ('done' as const) : p.estado === 'NO_ENTREGADA' ? ('alert' as const) : undefined,
      })),
    );
    const pos = this.torre.posiciones();
    for (const ruta of r.rutas) {
      const p = pos[ruta.repartidorId] ?? ruta.posicion;
      if (p) pins.push({ id: `u-${ruta.id}`, ubicacion: p.ubicacion, label: '🚚', title: `${ruta.codigo} · ${ruta.repartidorNombre} · ${hace(p.registradaEn)}`, status: 'next' });
    }
    return pins;
  });
  paths = computed<MapPath[]>(() =>
    (this.r()?.rutas ?? []).map((ruta, i) => ({ tone: i % 2 ? ('green' as const) : ('blue' as const), points: ruta.paradas.map((p) => p.ubicacion) })),
  );

  ngOnInit() {
    void this.cargar();
    this.torre.escuchar(this.destroyRef);
  }

  async cargar() {
    this.cargando.set(!this.r());
    this.error.set(null);
    try {
      await this.torre.cargar();
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  async aprobar(a: Alerta) {
    await this.accion(a, () => this.torre.aprobar(a.id));
  }
  async resolver(a: Alerta) {
    await this.accion(a, () => this.torre.resolver(a.id));
  }
  private async accion(a: Alerta, fn: () => Promise<void>) {
    this.procesando.set(a.id);
    this.accionError.set(null);
    try {
      await fn();
    } catch (e) {
      this.accionError.set(mensajeError(e));
    } finally {
      this.procesando.set(null);
    }
  }
}
