// Mi cuenta: perfil personal (operador / negocio) y cambio de PIN.
import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API } from '../api';
import { ActualizarCuentaSolicitud, CuentaRespuesta } from '../models';
import { CacheService, Leido } from '../offline/cache.service';
import { AuthService } from './auth.service';

@Injectable({ providedIn: 'root' })
export class CuentaService {
  private http = inject(HttpClient);
  private cache = inject(CacheService);
  private auth = inject(AuthService);

  cargar(): Promise<Leido<CuentaRespuesta>> {
    return this.cache.leer(`cuenta:${this.auth.usuario()?.id ?? 'anon'}`, () => firstValueFrom(this.http.get<CuentaRespuesta>(`${API}/cuenta`)));
  }

  async guardar(sol: ActualizarCuentaSolicitud): Promise<CuentaRespuesta> {
    const r = await firstValueFrom(this.http.put<CuentaRespuesta>(`${API}/cuenta`, sol));
    this.auth.actualizarNombre(r.usuario.nombre);
    return r;
  }

  cambiarPin(pinActual: string, pinNuevo: string): Promise<void> {
    return firstValueFrom(this.http.put<void>(`${API}/cuenta/pin`, { pinActual, pinNuevo }));
  }
}
