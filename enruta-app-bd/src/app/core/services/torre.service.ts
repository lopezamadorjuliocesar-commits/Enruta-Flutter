// src/app/core/services/torre.service.ts
// Torre de control: resumen por REST + alertas y posiciones en vivo desde Firestore
// (empresas/{empresaId}/alertas y /posiciones). Sin Firebase configurado, hace sondeo REST cada 30 s.
import { HttpClient } from '@angular/common/http';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { Firestore, collection, onSnapshot, query, where } from '@angular/fire/firestore';
import { firstValueFrom } from 'rxjs';
import { API } from '../api';
import { Alerta, Id, PosicionGps, TorreResumen } from '../models';
import { AuthService } from './auth.service';

@Injectable({ providedIn: 'root' })
export class TorreService {
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private firestore = inject(Firestore, { optional: true });

  readonly resumen = signal<TorreResumen | null>(null);
  readonly alertas = signal<Alerta[]>([]);
  /** Última posición por repartidor (usuarioId). */
  readonly posiciones = signal<Record<Id, PosicionGps>>({});
  readonly enVivo = signal(false);

  private detener: (() => void)[] = [];

  async cargar() {
    const r = await firstValueFrom(this.http.get<TorreResumen>(`${API}/torre/resumen`));
    this.resumen.set(r);
    if (!this.enVivo()) this.alertas.set(r.alertas);
    const pos: Record<Id, PosicionGps> = { ...this.posiciones() };
    for (const ruta of r.rutas) if (ruta.posicion && !pos[ruta.repartidorId]) pos[ruta.repartidorId] = ruta.posicion;
    this.posiciones.set(pos);
    return r;
  }

  /** Inicia la escucha en vivo (Firestore) o el sondeo REST. Se detiene al destruir el componente. */
  escuchar(destroyRef: DestroyRef) {
    this.parar();
    const empresaId = this.auth.empresa()?.id;
    if (this.firestore && this.auth.usandoFirebase() && empresaId) {
      const base = `empresas/${empresaId}`;
      this.detener.push(
        onSnapshot(
          query(collection(this.firestore, `${base}/alertas`), where('estado', '==', 'ABIERTA')),
          (snap) => {
            this.enVivo.set(true);
            const lista = snap.docs.map((d) => d.data() as Alerta).sort((a, b) => b.creadaEn.localeCompare(a.creadaEn));
            this.alertas.set(lista);
          },
          (e) => {
            console.warn('Firestore (alertas) no disponible; se usa sondeo REST.', e);
            this.enVivo.set(false);
          },
        ),
        onSnapshot(
          collection(this.firestore, `${base}/posiciones`),
          (snap) => {
            const pos: Record<Id, PosicionGps> = { ...this.posiciones() };
            for (const d of snap.docs) {
              const p = d.data() as PosicionGps;
              pos[p.usuarioId] = p;
            }
            this.posiciones.set(pos);
          },
          (e) => console.warn('Firestore (posiciones) no disponible.', e),
        ),
      );
    }
    const t = setInterval(() => void this.cargar().catch(() => undefined), 30_000);
    this.detener.push(() => clearInterval(t));
    destroyRef.onDestroy(() => this.parar());
  }

  private parar() {
    for (const d of this.detener) d();
    this.detener = [];
    this.enVivo.set(false);
  }

  async aprobar(alertaId: Id) {
    await firstValueFrom(this.http.post<Alerta>(`${API}/torre/alertas/${alertaId}/aprobar`, {}));
    this.alertas.update((l) => l.filter((a) => a.id !== alertaId));
  }

  async resolver(alertaId: Id) {
    await firstValueFrom(this.http.post<Alerta>(`${API}/torre/alertas/${alertaId}/resolver`, {}));
    this.alertas.update((l) => l.filter((a) => a.id !== alertaId));
  }
}
