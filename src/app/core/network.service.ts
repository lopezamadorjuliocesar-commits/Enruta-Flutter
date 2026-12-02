import { Injectable, inject, signal } from '@angular/core';
import { ApiClient } from './http/api-client';
import type { FirebaseWebConfig } from './firebase-live.service';

export interface NetworkState {
  mapboxToken: string; publicWebUrl: string; publicApiUrl: string; lanAddresses: string[]; isLoopback: boolean; warning: string | null;
  localMail: boolean; demoHint: boolean;
  /** Configuración web de Firebase; null si el backend no tiene cuenta de servicio (entonces solo SSE). */
  firebase: FirebaseWebConfig | null;
}
const EMPTY: NetworkState = { mapboxToken: '', publicWebUrl: '', publicApiUrl: '', lanAddresses: [], isLoopback: false, warning: null, localMail: false, demoHint: false, firebase: null };

/** Configuración pública que entrega el backend: token de Mapbox, URLs para el QR y avisos de modo local. */
@Injectable({ providedIn: 'root' })
export class NetworkInfo {
  private readonly api = inject(ApiClient);
  readonly state = signal<NetworkState>(EMPTY);
  readonly backendDown = signal(false);

  async load(): Promise<void> {
    try {
      const [cfg, net] = await Promise.all([
        this.api.get<{ mapboxToken: string; localMail: boolean; demoHint: boolean; firebase?: FirebaseWebConfig | null }>('/system/client-config', { keepAlive: true }),
        this.api.get<Omit<NetworkState, 'mapboxToken' | 'localMail' | 'demoHint' | 'firebase'>>('/system/network', { keepAlive: true }),
      ]);
      this.state.set({ ...net, mapboxToken: cfg.mapboxToken, localMail: cfg.localMail, demoHint: cfg.demoHint, firebase: cfg.firebase ?? null }); this.backendDown.set(false);
    } catch { this.backendDown.set(true); }
  }
}
