// Corte de jornada / liquidación de la ruta.
import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API } from '../api';
import { Corte, CorteResumen, Id, RegistrarCorteSolicitud } from '../models';
import { CacheService, Leido } from '../offline/cache.service';
import { ColaOfflineService, ResultadoEnvio } from '../offline/cola-offline.service';

@Injectable({ providedIn: 'root' })
export class CorteService {
  private http = inject(HttpClient);
  private cache = inject(CacheService);
  private cola = inject(ColaOfflineService);

  resumen(rutaId: Id): Promise<Leido<CorteResumen>> {
    return this.cache.leer(`corte:${rutaId}`, () => firstValueFrom(this.http.get<CorteResumen>(`${API}/rutas/${rutaId}/corte`)));
  }

  registrar(rutaId: Id, sol: RegistrarCorteSolicitud): Promise<ResultadoEnvio<Corte>> {
    return this.cola.enviar<Corte>({
      tipo: 'CORTE',
      descripcion: 'Corte de jornada',
      metodo: 'POST',
      url: `/rutas/${rutaId}/corte`,
      cuerpo: { ...sol },
      meta: { rutaId },
    });
  }
}
