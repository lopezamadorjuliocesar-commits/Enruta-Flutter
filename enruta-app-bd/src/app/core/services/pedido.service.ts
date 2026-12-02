// "Pedir más" desde la app del negocio. El alta pasa por la cola offline (con Idempotency-Key).
import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API } from '../api';
import { CatalogoNegocio, Id, NuevoPedidoNegocio, PedidoNegocio } from '../models';
import { CacheService, Leido } from '../offline/cache.service';
import { ColaOfflineService, ResultadoEnvio } from '../offline/cola-offline.service';
import { AuthService } from './auth.service';

@Injectable({ providedIn: 'root' })
export class PedidoService {
  private http = inject(HttpClient);
  private cache = inject(CacheService);
  private cola = inject(ColaOfflineService);
  private auth = inject(AuthService);

  catalogo(): Promise<Leido<CatalogoNegocio>> {
    return this.cache.leer(`catalogo-negocio:${this.auth.usuario()?.id ?? 'anon'}`, () => firstValueFrom(this.http.get<CatalogoNegocio>(`${API}/negocio/catalogo`)));
  }

  crear(pedido: NuevoPedidoNegocio): Promise<ResultadoEnvio<PedidoNegocio>> {
    return this.cola.enviar<PedidoNegocio>({
      tipo: 'PEDIDO',
      descripcion: `Pedido para el ${pedido.fechaDeseada}`,
      metodo: 'POST',
      url: '/negocio/pedidos',
      cuerpo: { ...pedido },
    });
  }

  cancelar(id: Id): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/negocio/pedidos/${id}`));
  }
}
