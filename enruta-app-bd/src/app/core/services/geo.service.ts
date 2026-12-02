// Geolocalización del dispositivo: verificación de llegada y telemetría GPS para la torre.
import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API } from '../api';
import { Coordenadas, Id, RegistrarPosicionSolicitud } from '../models';
import { ConectividadService } from '../offline/conectividad.service';

export interface Lectura {
  ubicacion: Coordenadas;
  precisionMetros: number | null;
}

/** Distancia en metros (Haversine). */
export function distanciaMetros(a: Coordenadas, b: Coordenadas): number {
  const R = 6_371_000;
  const rad = (g: number) => (g * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

@Injectable({ providedIn: 'root' })
export class GeoService {
  private http = inject(HttpClient);
  private red = inject(ConectividadService);
  private watchId: number | null = null;
  private ultimoEnvio = 0;
  private rutaSeguida: Id | null = null;
  private watchMapa: number | null = null;
  /** Posición en vivo para pintar "mi ubicación" en el mapa. */
  readonly posicionActual = signal<Lectura | null>(null);
  /** Error de geolocalización legible (permiso denegado, sin señal…). */
  readonly errorUbicacion = signal<string | null>(null);

  /** Última lectura conocida (para distancias en la lista de paradas). */
  get ultima(): Lectura | null {
    return this.posicionActual();
  }
  set ultima(l: Lectura | null) {
    this.posicionActual.set(l);
  }

  /** Sigue la ubicación del dispositivo mientras se muestra el mapa (no envía nada al backend). */
  observar() {
    if (this.watchMapa !== null || typeof navigator === 'undefined' || !navigator.geolocation) {
      if (typeof navigator !== 'undefined' && !navigator.geolocation) this.errorUbicacion.set('Este navegador no permite obtener la ubicación.');
      return;
    }
    this.watchMapa = navigator.geolocation.watchPosition(
      (p) => {
        this.errorUbicacion.set(null);
        this.ultima = { ubicacion: { lat: p.coords.latitude, lng: p.coords.longitude }, precisionMetros: Math.round(p.coords.accuracy) };
      },
      (e) =>
        this.errorUbicacion.set(
          e.code === e.PERMISSION_DENIED
            ? 'Permiso de ubicación denegado. Actívalo en el navegador para ver tu posición.'
            : 'No se pudo obtener tu ubicación (sin señal GPS).',
        ),
      { enableHighAccuracy: true, maximumAge: 5_000 },
    );
  }

  dejarDeObservar() {
    if (this.watchMapa !== null) navigator.geolocation.clearWatch(this.watchMapa);
    this.watchMapa = null;
  }

  /** Lectura puntual (null si el usuario no da permiso o no hay señal GPS). */
  obtener(timeoutMs = 8000): Promise<Lectura | null> {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return Promise.resolve(null);
    return new Promise((resolve) =>
      navigator.geolocation.getCurrentPosition(
        (p) => {
          this.ultima = { ubicacion: { lat: p.coords.latitude, lng: p.coords.longitude }, precisionMetros: Math.round(p.coords.accuracy) };
          resolve(this.ultima);
        },
        () => resolve(null),
        { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30_000 },
      ),
    );
  }

  /** Envía la posición cada ~60 s mientras la ruta está en curso (sólo con red; la telemetría no se encola). */
  seguir(rutaId: Id) {
    if (this.rutaSeguida === rutaId || typeof navigator === 'undefined' || !navigator.geolocation) return;
    this.detener();
    this.rutaSeguida = rutaId;
    this.watchId = navigator.geolocation.watchPosition(
      (p) => {
        this.ultima = { ubicacion: { lat: p.coords.latitude, lng: p.coords.longitude }, precisionMetros: Math.round(p.coords.accuracy) };
        if (!this.red.enLinea() || Date.now() - this.ultimoEnvio < 60_000) return;
        this.ultimoEnvio = Date.now();
        const sol: RegistrarPosicionSolicitud = {
          rutaId,
          ubicacion: this.ultima.ubicacion,
          precisionMetros: this.ultima.precisionMetros,
          registradaEn: new Date(p.timestamp).toISOString(),
        };
        firstValueFrom(this.http.post(`${API}/posiciones`, sol)).catch(() => undefined);
      },
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 15_000 },
    );
  }

  detener() {
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
    this.rutaSeguida = null;
  }
}
