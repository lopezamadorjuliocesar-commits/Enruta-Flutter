// Catálogos de la empresa (configuración, motivos, productos, unidades) con caché offline.
import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API } from '../api';
import { ActualizarConfiguracionRespuesta, ActualizarConfiguracionSolicitud, Catalogos, TipoMotivo } from '../models';
import { AuthService } from './auth.service';
import { CacheService } from '../offline/cache.service';

@Injectable({ providedIn: 'root' })
export class CatalogoService {
  private http = inject(HttpClient);
  private cache = inject(CacheService);
  private auth = inject(AuthService);

  readonly catalogos = signal<Catalogos | null>(null);
  readonly configuracion = computed(() => this.catalogos()?.configuracion ?? null);

  async cargar(forzar = false): Promise<Catalogos> {
    const actual = this.catalogos();
    if (actual && !forzar) return actual;
    const r = await this.cache.leer('catalogos', () => firstValueFrom(this.http.get<Catalogos>(`${API}/catalogos`)));
    this.catalogos.set(r.datos);
    return r.datos;
  }

  motivos(tipo: TipoMotivo) {
    return (this.catalogos()?.motivos ?? []).filter((m) => m.tipo === tipo);
  }

  campoObligatorio(clave: string): boolean {
    return this.configuracion()?.camposEntrega.some((c) => c.clave === clave && c.obligatorio) ?? false;
  }

  async guardarConfiguracion(sol: ActualizarConfiguracionSolicitud): Promise<ActualizarConfiguracionRespuesta> {
    const r = await firstValueFrom(this.http.put<ActualizarConfiguracionRespuesta>(`${API}/configuracion`, sol));
    const actual = this.catalogos();
    if (actual) this.catalogos.set({ ...actual, configuracion: r.configuracion, empresa: r.empresa });
    this.auth.actualizarEmpresa(r.empresa);
    return r;
  }
}
