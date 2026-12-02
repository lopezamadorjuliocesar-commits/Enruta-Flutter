// M-02 · Mapa y llegada
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { LucideAngularModule, Navigation } from 'lucide-angular';
import { mensajeError } from '../core/api';
import { Coordenadas } from '../core/models';
import { GeoService, distanciaMetros } from '../core/services/geo.service';
import { RutaService } from '../core/services/ruta.service';
import { EstadoComponent } from '../shared/estado.component';
import { distancia, hora } from '../shared/fechas';
import { MapComponent, MapPath, MapPin } from '../shared/map.component';
import { PillComponent } from '../shared/pill.component';
import { ScreenComponent } from './screen.component';

/** Velocidad urbana promedio para estimar minutos de llegada. */
const KMH = 22;

@Component({
  selector: 'app-mapa',
  standalone: true,
  imports: [ScreenComponent, MapComponent, PillComponent, EstadoComponent, LucideAngularModule],
  host: { class: 'route-host' },
  template: `
    <app-screen title="Mapa de la ruta" [sub]="sub()" tabs="repartidor" [sync]="true">
      @if (cargando() || error()) {
        <div style="padding: 16px"><app-estado [cargando]="cargando()" [error]="error()" (reintentar)="cargar()" /></div>
      }
      @if (!cargando() && !error()) {
        <div class="map-wrap">
          <app-map [full]="true" [pins]="pins()" [paths]="paths()" [miUbicacion]="posicion()" label="Mapa de la ruta con paradas y tu ubicación" />
          @if (sig(); as s) {
            <section class="sheet-card" aria-label="Siguiente parada">
              <div class="row">
                <div class="sp">
                  <p class="k">Parada {{ s.secuencia }}</p>
                  <p class="v" style="font-size: 17px">{{ s.cliente.nombre }}</p>
                </div>
                <app-pill tone="wait">{{ llegada() }}</app-pill>
              </div>
              <p class="k">{{ s.cliente.direccion }}, {{ s.cliente.colonia }}{{ s.cliente.horaCierre ? ' · atiende hasta las ' + s.cliente.horaCierre : '' }}</p>
              @if (geo.errorUbicacion(); as err) {
                <p class="k">{{ err }}</p>
              }
              @if (avisoLlegada()) {
                <p class="k">{{ avisoLlegada() }}</p>
              }
              <div class="row" style="margin-top: 6px">
                <a class="btn btn--ghost" style="flex: 1" [href]="navegarUrl(s.cliente.ubicacion)" target="_blank" rel="noreferrer">
                  <lucide-icon [img]="NavIcon" [size]="18" />Navegar
                </a>
                <button type="button" class="btn" style="flex: 1.3" [disabled]="registrando()" (click)="llegar()">Registrar llegada</button>
              </div>
            </section>
          } @else {
            <section class="sheet-card"><p class="v">Todas las paradas están resueltas.</p></section>
          }
        </div>
      }
    </app-screen>
  `,
})
export class MapaComponent implements OnInit, OnDestroy {
  router = inject(Router);
  private rutas = inject(RutaService);
  geo = inject(GeoService);
  readonly NavIcon = Navigation;

  cargando = signal(true);
  error = signal<string | null>(null);
  registrando = signal(false);
  avisoLlegada = signal<string | null>(null);
  /** Ubicación en vivo del dispositivo (se actualiza mientras el mapa está abierto). */
  posicion = this.geo.posicionActual;

  sig = this.rutas.siguiente;
  pendientes = computed(() => this.rutas.paradas().filter((p) => p.estado === 'PENDIENTE'));

  kmRestantes = computed(() => {
    const pts: Coordenadas[] = [...(this.posicion() ? [this.posicion()!.ubicacion] : []), ...this.pendientes().map((p) => p.cliente.ubicacion)];
    let m = 0;
    for (let i = 1; i < pts.length; i++) m += distanciaMetros(pts[i - 1]!, pts[i]!);
    return m;
  });
  sub = computed(() => {
    const n = this.pendientes().length;
    return `Quedan ${n} ${n === 1 ? 'parada' : 'paradas'}${n ? ' · ' + distancia(this.kmRestantes()) : ''}`;
  });

  llegada = computed(() => {
    const s = this.sig();
    const p = this.posicion();
    if (s && p) return `${Math.max(1, Math.round((distanciaMetros(p.ubicacion, s.cliente.ubicacion) / 1000 / KMH) * 60))} min`;
    return s?.etaPlaneada ? hora(s.etaPlaneada) : '';
  });

  pins = computed<MapPin[]>(() =>
    this.rutas.paradas().map((p) => ({
      id: p.id,
      ubicacion: p.cliente.ubicacion,
      label: String(p.secuencia),
      title: p.cliente.nombre,
      status: p.estado === 'ENTREGADA' ? 'done' : p.estado === 'NO_ENTREGADA' ? 'alert' : p.id === this.sig()?.id ? 'next' : undefined,
    })),
  );
  paths = computed<MapPath[]>(() => [{ tone: 'blue', points: this.rutas.paradas().map((p) => p.cliente.ubicacion) }]);

  ngOnInit() {
    this.geo.observar();
    void this.cargar();
  }

  ngOnDestroy() {
    this.geo.dejarDeObservar();
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set(null);
    try {
      if (!this.rutas.rutaDelDia()) await this.rutas.cargarHoy();
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  navegarUrl(c: Coordenadas) {
    return `https://www.google.com/maps/dir/?api=1&destination=${c.lat},${c.lng}`;
  }

  async llegar() {
    const s = this.sig();
    if (!s) return;
    this.registrando.set(true);
    try {
      await this.rutas.registrarLlegada(s.id);
    } catch (e) {
      this.avisoLlegada.set(mensajeError(e)); // la llegada no bloquea la entrega
    } finally {
      this.registrando.set(false);
    }
    await this.router.navigate(['/m/parada', s.id]);
  }
}
