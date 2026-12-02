// Cobro y aplicación a documentos (la asignación definitiva la hace el backend).
import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API } from '../api';
import { Cobro, CobroContexto, FormaPago, Id, RegistrarCobroSolicitud } from '../models';
import { CacheService, Leido } from '../offline/cache.service';
import { ColaOfflineService, ResultadoEnvio } from '../offline/cola-offline.service';
import { RutaService } from './ruta.service';

@Injectable({ providedIn: 'root' })
export class CobroService {
  private http = inject(HttpClient);
  private cache = inject(CacheService);
  private cola = inject(ColaOfflineService);
  private rutas = inject(RutaService);

  contexto(paradaId: Id): Promise<Leido<CobroContexto>> {
    return this.cache.leer(`cobro:${paradaId}`, () => firstValueFrom(this.http.get<CobroContexto>(`${API}/paradas/${paradaId}/cobro`)));
  }

  registrar(paradaId: Id, forma: FormaPago, importeRecibidoCentavos: number): Promise<ResultadoEnvio<Cobro>> {
    const sol: RegistrarCobroSolicitud = {
      paradaId,
      forma,
      importeRecibidoCentavos: forma === 'CREDITO' ? 0 : Math.round(importeRecibidoCentavos),
      registradoEn: new Date().toISOString(),
    };
    return this.cola.enviar<Cobro>({
      tipo: 'COBRO',
      descripcion: `Cobro · ${this.rutas.resumen(paradaId)?.cliente.nombre ?? paradaId}`,
      metodo: 'POST',
      url: '/cobros',
      cuerpo: { ...sol },
      meta: { rutaId: this.rutas.rutaDelDia()?.ruta.id, paradaId },
    });
  }
}
