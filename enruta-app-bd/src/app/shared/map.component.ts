// src/app/shared/map.component.ts
// Mapa real con Leaflet + teselas de OpenStreetMap (sin API key).
// Pinta paradas (pins), trazos de ruta (paths) y, opcionalmente, la ubicación en vivo del dispositivo.
import { AfterViewInit, Component, ElementRef, EventEmitter, Input, NgZone, OnChanges, OnDestroy, Output, ViewChild, inject } from '@angular/core';
import * as L from 'leaflet';
import { LucideAngularModule, LocateFixed } from 'lucide-angular';
import { Coordenadas } from '../core/models';

export interface MapPin {
  id: string;
  ubicacion: Coordenadas;
  status?: 'done' | 'alert' | 'next';
  label: string;
  title?: string;
}
export interface MapPath {
  tone: 'blue' | 'green';
  points: Coordenadas[];
}
export interface MiUbicacion {
  ubicacion: Coordenadas;
  precisionMetros: number | null;
}

const TESELAS = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATRIBUCION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
const COLOR: Record<MapPath['tone'], string> = { blue: '#0B2F52', green: '#1E8E5A' };
/** Centro por defecto (Veracruz) cuando todavía no hay datos. */
const CENTRO_INICIAL: L.LatLngTuple = [19.1959, -96.1342];

const escapar = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

@Component({
  selector: 'app-map',
  standalone: true,
  imports: [LucideAngularModule],
  template: `
    <div class="map" [class.map--full]="full">
      <div #lienzo class="map__lienzo" role="region" [attr.aria-label]="label"></div>
      @if (legend) {
        <div class="map__legend">
          <span><i style="background: var(--ok)"></i>Entregado</span>
          <span><i style="background: var(--signal)"></i>Pendiente</span>
          <span><i style="background: var(--bad)"></i>Incidencia</span>
        </div>
      }
      @if (miUbicacion) {
        <button type="button" class="map__centrar" aria-label="Centrar en mi ubicación" title="Centrar en mi ubicación" (click)="centrarEnMi()">
          <lucide-icon [img]="LocateIcon" [size]="20" />
        </button>
      }
    </div>
  `,
})
export class MapComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input() pins: MapPin[] = [];
  @Input() paths: MapPath[] = [];
  @Input() legend = false;
  @Input() full = false;
  @Input() label = 'Mapa';
  /** Ubicación en vivo del dispositivo (punto azul con círculo de precisión). */
  @Input() miUbicacion: MiUbicacion | null = null;
  /** Incluir "mi ubicación" al encuadrar el mapa la primera vez. */
  @Input() encuadrarConmigo = true;
  /** Clic sobre el mapa (ej. para marcar la ubicación de un cliente). */
  @Output() mapClick = new EventEmitter<Coordenadas>();

  @ViewChild('lienzo', { static: true }) lienzo!: ElementRef<HTMLDivElement>;
  readonly LocateIcon = LocateFixed;
  private zone = inject(NgZone);

  private mapa: L.Map | null = null;
  private capaRutas = L.layerGroup();
  private capaPins = L.layerGroup();
  private capaYo = L.layerGroup();
  private observador: ResizeObserver | null = null;
  /** Firma de los pins encuadrados: sólo se re-encuadra cuando cambia el conjunto de paradas. */
  private encuadre = '';
  private yoEncuadrado = false;

  ngAfterViewInit() {
    // Leaflet fuera de la zona de Angular: sus eventos (pan, zoom) no disparan detección de cambios.
    this.zone.runOutsideAngular(() => {
      this.mapa = L.map(this.lienzo.nativeElement, { zoomControl: true, attributionControl: true }).setView(CENTRO_INICIAL, 13);
      L.tileLayer(TESELAS, { maxZoom: 19, attribution: ATRIBUCION }).addTo(this.mapa);
      this.capaRutas.addTo(this.mapa);
      this.capaPins.addTo(this.mapa);
      this.capaYo.addTo(this.mapa);
      this.mapa.on('click', (e: L.LeafletMouseEvent) => {
        if (this.mapClick.observed) this.zone.run(() => this.mapClick.emit({ lat: e.latlng.lat, lng: e.latlng.lng }));
      });
      // El contenedor puede medir 0 px al crearse (layouts flex): recalcular al cambiar de tamaño.
      this.observador = new ResizeObserver(() => this.mapa?.invalidateSize());
      this.observador.observe(this.lienzo.nativeElement);
    });
    this.dibujar();
  }

  ngOnChanges() {
    this.dibujar();
  }

  ngOnDestroy() {
    this.observador?.disconnect();
    this.mapa?.remove();
    this.mapa = null;
  }

  centrarEnMi() {
    if (this.mapa && this.miUbicacion) this.mapa.setView([this.miUbicacion.ubicacion.lat, this.miUbicacion.ubicacion.lng], Math.max(this.mapa.getZoom(), 16));
  }

  private dibujar() {
    const mapa = this.mapa;
    if (!mapa) return;
    this.zone.runOutsideAngular(() => {
      this.capaRutas.clearLayers();
      for (const p of this.paths) {
        if (p.points.length < 2) continue;
        L.polyline(
          p.points.map((c) => [c.lat, c.lng] as L.LatLngTuple),
          { color: COLOR[p.tone], weight: 4, opacity: 0.7, dashArray: '8 6', interactive: false },
        ).addTo(this.capaRutas);
      }

      this.capaPins.clearLayers();
      for (const p of this.pins) {
        const clase = ['map__pin', p.status ? `map__pin--${p.status}` : ''].join(' ');
        const tam = p.status === 'next' ? 34 : 26;
        const marcador = L.marker([p.ubicacion.lat, p.ubicacion.lng], {
          icon: L.divIcon({ className: 'map__marcador', html: `<span class="${clase}">${escapar(p.label)}</span>`, iconSize: [tam, tam], iconAnchor: [tam / 2, tam / 2] }),
          title: p.title ?? p.label,
          alt: p.title ?? p.label,
          zIndexOffset: p.status === 'next' ? 1000 : 0,
        });
        if (p.title) marcador.bindTooltip(escapar(p.title), { direction: 'top', offset: [0, -tam / 2] });
        marcador.addTo(this.capaPins);
      }

      this.capaYo.clearLayers();
      const yo = this.miUbicacion;
      if (yo) {
        const centro: L.LatLngTuple = [yo.ubicacion.lat, yo.ubicacion.lng];
        if (yo.precisionMetros) {
          L.circle(centro, { radius: yo.precisionMetros, color: '#1A73E8', weight: 1, fillColor: '#1A73E8', fillOpacity: 0.12, interactive: false }).addTo(this.capaYo);
        }
        L.circleMarker(centro, { radius: 8, color: '#fff', weight: 3, fillColor: '#1A73E8', fillOpacity: 1 })
          .bindTooltip('Tu ubicación', { direction: 'top' })
          .addTo(this.capaYo);
      }

      this.encuadrar(mapa);
    });
  }

  /** Ajusta la vista a las paradas (y a mi ubicación) sólo cuando cambia el conjunto de paradas. */
  private encuadrar(mapa: L.Map) {
    const firma = this.pins.map((p) => p.id).sort().join('|');
    const conYo = this.encuadrarConmigo && !!this.miUbicacion;
    if (firma === this.encuadre && (!conYo || this.yoEncuadrado)) return;

    const puntos: L.LatLngTuple[] = this.pins.map((p) => [p.ubicacion.lat, p.ubicacion.lng]);
    if (conYo) puntos.push([this.miUbicacion!.ubicacion.lat, this.miUbicacion!.ubicacion.lng]);
    if (!puntos.length) return;

    this.encuadre = firma;
    this.yoEncuadrado = conYo;
    if (puntos.length === 1) mapa.setView(puntos[0]!, 16);
    else mapa.fitBounds(L.latLngBounds(puntos), { padding: [36, 36], maxZoom: 17 });
  }
}
