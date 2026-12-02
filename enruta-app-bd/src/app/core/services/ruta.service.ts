// src/app/core/services/ruta.service.ts
// Ruta del día del repartidor: carga, inicio de jornada, paradas y llegada.
// Las escrituras pasan por la cola offline; la vista refleja lo pendiente de sincronizar.
import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API } from '../api';
import {
  ConteoCargaItem,
  EstadoParada,
  EstadoRuta,
  Id,
  IniciarRutaSolicitud,
  ParadaDetalle,
  ParadaResumen,
  RutaDelDia,
} from '../models';
import { CacheService, Leido } from '../offline/cache.service';
import { ColaOfflineService, ResultadoEnvio } from '../offline/cola-offline.service';
import { AuthService } from './auth.service';

@Injectable({ providedIn: 'root' })
export class RutaService {
  private http = inject(HttpClient);
  private cache = inject(CacheService);
  private cola = inject(ColaOfflineService);
  private auth = inject(AuthService);

  /** Respuesta del servidor (o de la caché local). */
  readonly rutaDelDia = signal<RutaDelDia | null>(null);
  readonly desdeCache = signal(false);

  /** Estado de la ruta considerando operaciones aún no sincronizadas. */
  readonly estadoRuta = computed<EstadoRuta | null>(() => {
    const r = this.rutaDelDia();
    if (!r) return null;
    const id = r.ruta.id;
    const ops = this.cola.operaciones().filter((o) => o.meta.rutaId === id && o.estado === 'PENDIENTE');
    if (ops.some((o) => o.tipo === 'CORTE')) return 'CERRADA';
    if (ops.some((o) => o.tipo === 'INICIAR_RUTA')) return 'EN_CURSO';
    return r.ruta.estado;
  });

  /** Paradas con el estado local aplicado (entregas/no-entregas en cola). */
  readonly paradas = computed<ParadaResumen[]>(() => {
    const r = this.rutaDelDia();
    if (!r) return [];
    const locales = new Map<Id, EstadoParada>();
    for (const o of this.cola.operaciones()) {
      if (o.estado !== 'PENDIENTE' || !o.meta.paradaId) continue;
      if (o.tipo === 'ENTREGA') locales.set(o.meta.paradaId, 'ENTREGADA');
      if (o.tipo === 'NO_ENTREGA') locales.set(o.meta.paradaId, 'NO_ENTREGADA');
    }
    return r.paradas.map((p) => (locales.has(p.id) && p.estado === 'PENDIENTE' ? { ...p, estado: locales.get(p.id)! } : p));
  });

  readonly siguiente = computed(() => this.paradas().find((p) => p.estado === 'PENDIENTE') ?? null);
  readonly resueltas = computed(() => this.paradas().filter((p) => p.estado !== 'PENDIENTE').length);

  async cargarHoy(): Promise<Leido<RutaDelDia>> {
    const usuario = this.auth.usuario()?.id ?? 'anon';
    const r = await this.cache.leer(`ruta-hoy:${usuario}`, () => firstValueFrom(this.http.get<RutaDelDia>(`${API}/rutas/hoy`)));
    this.rutaDelDia.set(r.datos);
    this.desdeCache.set(r.desdeCache);
    return r;
  }

  parada(id: Id): Promise<Leido<ParadaDetalle>> {
    return this.cache.leer(`parada:${id}`, () => firstValueFrom(this.http.get<ParadaDetalle>(`${API}/paradas/${id}`)));
  }

  /** Resumen de la parada dentro de la ruta del día ya cargada. */
  resumen(id: Id): ParadaResumen | null {
    return this.paradas().find((p) => p.id === id) ?? null;
  }

  guardarConteo(rutaId: Id, conteo: ConteoCargaItem[]) {
    return this.cola.enviar({
      tipo: 'GUARDAR_CARGA',
      descripcion: 'Conteo de carga',
      metodo: 'PUT',
      url: `/rutas/${rutaId}/carga`,
      cuerpo: { conteo },
      meta: { rutaId },
    });
  }

  iniciar(rutaId: Id, sol: IniciarRutaSolicitud): Promise<ResultadoEnvio<unknown>> {
    return this.cola.enviar({
      tipo: 'INICIAR_RUTA',
      descripcion: 'Inicio de jornada',
      metodo: 'POST',
      url: `/rutas/${rutaId}/iniciar`,
      cuerpo: { ...sol },
      meta: { rutaId },
    });
  }

  registrarLlegada(paradaId: Id) {
    const rutaId = this.rutaDelDia()?.ruta.id;
    return this.cola.enviar({
      tipo: 'LLEGADA',
      descripcion: 'Llegada a parada',
      metodo: 'POST',
      url: `/paradas/${paradaId}/llegada`,
      cuerpo: { registradaEn: new Date().toISOString() },
      meta: { rutaId, paradaId },
    });
  }
}
