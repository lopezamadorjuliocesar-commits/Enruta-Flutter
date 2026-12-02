// Carta Porte 3.1 SIMULADA (sin timbrado) y datos SICT de la ruta.
import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API } from '../api';
import { CartaPorteRespuesta, Id } from '../models';
import { CacheService, Leido } from '../offline/cache.service';

@Injectable({ providedIn: 'root' })
export class CartaPorteService {
  private http = inject(HttpClient);
  private cache = inject(CacheService);

  obtener(rutaId: Id): Promise<Leido<CartaPorteRespuesta>> {
    return this.cache.leer(`carta-porte:${rutaId}`, () => firstValueFrom(this.http.get<CartaPorteRespuesta>(`${API}/rutas/${rutaId}/carta-porte`)));
  }

  simular(rutaId: Id): Promise<CartaPorteRespuesta> {
    return firstValueFrom(this.http.post<CartaPorteRespuesta>(`${API}/rutas/${rutaId}/carta-porte/simular`, {}));
  }
}
