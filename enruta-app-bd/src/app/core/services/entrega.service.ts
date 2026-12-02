// src/app/core/services/entrega.service.ts
// Captura de entrega (borrador por parada), evidencia, no-entrega e incidencias del negocio.
import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API } from '../api';
import {
  Centavos,
  Entrega,
  EntregaParaIncidencia,
  FechaDia,
  Id,
  Incidencia,
  NegocioResumen,
  NoEntrega,
  RegistrarEntregaSolicitud,
  RegistrarIncidenciaSolicitud,
  RegistrarNoEntregaSolicitud,
} from '../models';
import { CacheService, Leido } from '../offline/cache.service';
import { ColaOfflineService, ResultadoEnvio } from '../offline/cola-offline.service';
import { AuthService } from './auth.service';
import { GeoService } from './geo.service';
import { RutaService } from './ruta.service';

/** Captura de cantidades hecha en /m/parada/:id/entrega, usada en /evidencia y /cobro. */
export interface BorradorEntrega {
  paradaId: Id;
  lineas: RegistrarEntregaSolicitud['lineas'];
  totalCentavos: Centavos;
}

const CLAVE_BORRADORES = 'enruta.borradoresEntrega';

@Injectable({ providedIn: 'root' })
export class EntregaService {
  private http = inject(HttpClient);
  private cache = inject(CacheService);
  private cola = inject(ColaOfflineService);
  private auth = inject(AuthService);
  private geo = inject(GeoService);
  private rutas = inject(RutaService);

  // ───────── Borradores (sobreviven a recargar la página) ─────────
  private leerBorradores(): Record<Id, BorradorEntrega> {
    try {
      return JSON.parse(sessionStorage.getItem(CLAVE_BORRADORES) ?? '{}');
    } catch {
      return {};
    }
  }
  guardarBorrador(b: BorradorEntrega) {
    sessionStorage.setItem(CLAVE_BORRADORES, JSON.stringify({ ...this.leerBorradores(), [b.paradaId]: b }));
  }
  borrador(paradaId: Id): BorradorEntrega | null {
    return this.leerBorradores()[paradaId] ?? null;
  }
  private quitarBorrador(paradaId: Id) {
    const todos = this.leerBorradores();
    delete todos[paradaId];
    sessionStorage.setItem(CLAVE_BORRADORES, JSON.stringify(todos));
  }

  // ───────── Repartidor ─────────
  async registrarEntrega(
    paradaId: Id,
    datos: { receptorNombre: string; firma: Blob | null; fotos: Blob[] },
  ): Promise<ResultadoEnvio<Entrega>> {
    const b = this.borrador(paradaId);
    if (!b) throw new Error('Primero captura las cantidades de la entrega.');
    const lectura = this.geo.ultima ?? (await this.geo.obtener(5000));
    const cuerpo: Omit<RegistrarEntregaSolicitud, 'firmaArchivoId' | 'fotoArchivoIds'> = {
      lineas: b.lineas,
      receptorNombre: datos.receptorNombre.trim(),
      ubicacion: lectura?.ubicacion ?? null,
      precisionMetros: lectura?.precisionMetros ?? null,
      registradaEn: new Date().toISOString(),
      dispositivoCodigo: this.auth.dispositivoCodigo,
    };
    const r = await this.cola.enviar<Entrega>({
      tipo: 'ENTREGA',
      descripcion: `Entrega · ${this.rutas.resumen(paradaId)?.cliente.nombre ?? paradaId}`,
      metodo: 'POST',
      url: `/paradas/${paradaId}/entrega`,
      cuerpo: { ...cuerpo, firmaArchivoId: null, fotoArchivoIds: [] },
      archivos: [
        ...(datos.firma ? [{ campo: 'firmaArchivoId' as const, tipo: 'FIRMA' as const, blob: datos.firma, nombre: 'firma.png' }] : []),
        ...datos.fotos.map((f, i) => ({ campo: 'fotoArchivoIds' as const, tipo: 'EVIDENCIA' as const, blob: f, nombre: `foto-${i + 1}.jpg` })),
      ],
      meta: { rutaId: this.rutas.rutaDelDia()?.ruta.id, paradaId },
    });
    // El borrador se conserva hasta registrar el cobro (allí se usa el total de hoy).
    return r;
  }

  async registrarNoEntrega(
    paradaId: Id,
    datos: { motivoId: Id; comentario: string | null; reprogramarPara: FechaDia | null; foto: Blob },
  ): Promise<ResultadoEnvio<NoEntrega>> {
    const lectura = this.geo.ultima ?? (await this.geo.obtener(5000));
    const cuerpo: Omit<RegistrarNoEntregaSolicitud, 'fotoArchivoIds'> = {
      motivoId: datos.motivoId,
      comentario: datos.comentario?.trim() || null,
      reprogramarPara: datos.reprogramarPara,
      ubicacion: lectura?.ubicacion ?? null,
      precisionMetros: lectura?.precisionMetros ?? null,
      registradaEn: new Date().toISOString(),
      dispositivoCodigo: this.auth.dispositivoCodigo,
    };
    const r = await this.cola.enviar<NoEntrega>({
      tipo: 'NO_ENTREGA',
      descripcion: `No entrega · ${this.rutas.resumen(paradaId)?.cliente.nombre ?? paradaId}`,
      metodo: 'POST',
      url: `/paradas/${paradaId}/no-entrega`,
      cuerpo: { ...cuerpo, fotoArchivoIds: [] },
      archivos: [{ campo: 'fotoArchivoIds', tipo: 'EVIDENCIA', blob: datos.foto, nombre: 'local.jpg' }],
      meta: { rutaId: this.rutas.rutaDelDia()?.ruta.id, paradaId },
    });
    this.quitarBorrador(paradaId);
    return r;
  }

  terminarParada(paradaId: Id) {
    this.quitarBorrador(paradaId);
  }

  // ───────── Negocio receptor ─────────
  resumenNegocio(): Promise<Leido<NegocioResumen>> {
    const id = this.auth.usuario()?.id ?? 'anon';
    return this.cache.leer(`negocio:${id}`, () => firstValueFrom(this.http.get<NegocioResumen>(`${API}/negocio/resumen`)));
  }

  ultimaEntrega(): Promise<EntregaParaIncidencia> {
    return firstValueFrom(this.http.get<EntregaParaIncidencia>(`${API}/negocio/ultima-entrega`));
  }

  reportarIncidencia(sol: Omit<RegistrarIncidenciaSolicitud, 'fotoArchivoIds'>, foto: Blob): Promise<ResultadoEnvio<Incidencia>> {
    return this.cola.enviar<Incidencia>({
      tipo: 'INCIDENCIA',
      descripcion: 'Reporte de incidencia',
      metodo: 'POST',
      url: '/incidencias',
      cuerpo: { ...sol, fotoArchivoIds: [] },
      archivos: [{ campo: 'fotoArchivoIds', tipo: 'INCIDENCIA', blob: foto, nombre: 'incidencia.jpg' }],
    });
  }
}
