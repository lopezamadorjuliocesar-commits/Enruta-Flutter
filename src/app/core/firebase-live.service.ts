import { Injectable, inject, signal } from '@angular/core';
import { ApiClient } from './http/api-client';
import { NetworkInfo } from './network.service';
import { ScopeStore } from './session/scope.store';

/** Configuración WEB pública de Firebase que entrega el backend en /api/system/client-config. */
export interface FirebaseWebConfig { apiKey: string; authDomain: string; projectId: string; storageBucket: string; messagingSenderId: string; appId: string }

/** Documento empresas/{empresa}/posiciones/{ruta} que replica el backend (ver backend/src/integrations/firebase.js). */
export interface FirestorePosition { routeId: string; lat: number; lng: number; source: 'REAL' | 'SIMULATED'; recordedAt: string; centroId: string | null }

/** Documento empresas/{empresa}/vinculaciones/{jti}: estado del QR (el secreto del QR nunca se replica). */
export interface FirestoreLinkState { estado: 'pending' | 'linked'; deviceId?: string; alias?: string; expiraEn?: string }

/** Documento empresas/{empresa}/alertas/{id} (réplica de las notificaciones del backend). */
export interface FirestoreAlert { id: string; categoria: string; titulo: string; detalle: string | null; creadaEn: string; centroId: string | null }
/** Documento empresas/{empresa}/dispositivos/{id}/posicion/actual: última posición GPS de un teléfono. */
export interface FirestoreDevicePosition { deviceId: string; alias: string | null; lat: number; lng: number; accuracyM: number | null; speedMps: number | null; recordedAt: string }

export type FirebaseState = 'OFF' | 'CONNECTING' | 'LIVE' | 'ERROR';

/**
 * Firebase en el panel: SOLO Authentication (Custom Token emitido por el backend con la sesión propia) y lectura en tiempo real de
 * las posiciones que el backend replica en Firestore. PostgreSQL sigue siendo la fuente de verdad y SSE el respaldo: si el backend
 * no tiene cuenta de servicio, `client-config.firebase` llega vacío y aquí no se carga nada (el SDK se importa bajo demanda).
 */
@Injectable({ providedIn: 'root' })
export class FirebaseLive {
  private readonly api = inject(ApiClient);
  private readonly network = inject(NetworkInfo);
  private readonly scope = inject(ScopeStore);

  readonly state = signal<FirebaseState>('OFF');
  readonly error = signal('');
  private unsubscribe: (() => void) | null = null;
  private epoch = -1;

  constructor() { this.scope.onReset(() => void this.stop()); }

  /** Escucha las posiciones de la empresa (filtradas por los centros visibles). Devuelve false si Firebase no está disponible. */
  async watchPositions(companyId: string, centerIds: string[], onPosition: (p: FirestorePosition) => void): Promise<boolean> {
    const cfg = (this.network.state() as { firebase?: FirebaseWebConfig | null }).firebase;
    if (!cfg || !companyId) { this.state.set('OFF'); return false; }
    await this.stop();
    const epoch = this.epoch = this.scope.epoch();
    this.state.set('CONNECTING'); this.error.set('');
    try {
      const token = await this.api.get<{ enabled: boolean; token?: string }>('/firebase/token');
      if (!token.enabled || !token.token) { this.state.set('OFF'); return false; }
      const [{ initializeApp, getApps }, { getAuth, signInWithCustomToken }, fs] = await Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/firestore')]);
      const app = getApps().find((a) => a.name === 'enruta') ?? initializeApp(cfg, 'enruta');
      await signInWithCustomToken(getAuth(app), token.token);
      if (epoch !== this.scope.epoch()) return false;                               // cambió la sesión o el centro mientras tanto
      const base = fs.collection(fs.getFirestore(app), `empresas/${companyId}/posiciones`);
      // Las reglas exigen pedir solo centros permitidos; `in` admite hasta 30 valores.
      const q = centerIds.length && centerIds.length <= 30 ? fs.query(base, fs.where('centroId', 'in', centerIds)) : base;
      this.unsubscribe = fs.onSnapshot(q, (snap) => {
        this.state.set('LIVE');
        for (const ch of snap.docChanges()) if (ch.type !== 'removed') onPosition(ch.doc.data() as FirestorePosition);
      }, (e) => { this.state.set('ERROR'); this.error.set(`Firestore: ${e.message}`); });
      return true;
    } catch (e) {
      this.state.set('ERROR'); this.error.set(e instanceof Error ? e.message : 'No se pudo conectar con Firebase.');
      return false;
    }
  }

  /**
   * Estado en tiempo real de un QR de vinculación (empresas/{empresa}/vinculaciones/{jti}, lo escribe el backend desde PostgreSQL):
   * la web se entera al instante de que el teléfono escaneó el QR aunque esté en otra red. Devuelve la baja; sin Firebase, una función vacía
   * (el SSE y el sondeo siguen cubriendo el caso).
   */
  async watchLink(companyId: string, jti: string, onChange: (s: FirestoreLinkState) => void): Promise<() => void> {
    const cfg = (this.network.state() as { firebase?: FirebaseWebConfig | null }).firebase;
    if (!cfg || !companyId || !jti) return () => {};
    try {
      const token = await this.api.get<{ enabled: boolean; token?: string }>('/firebase/token');
      if (!token.enabled || !token.token) return () => {};
      const [{ initializeApp, getApps }, { getAuth, signInWithCustomToken }, fs] = await Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/firestore')]);
      const app = getApps().find((a) => a.name === 'enruta') ?? initializeApp(cfg, 'enruta');
      await signInWithCustomToken(getAuth(app), token.token);
      return fs.onSnapshot(fs.doc(fs.getFirestore(app), `empresas/${companyId}/vinculaciones/${jti}`), (snap) => { if (snap.exists()) onChange(snap.data() as FirestoreLinkState); }, () => { /* el SSE y el sondeo cubren el caso */ });
    } catch { return () => {}; }
  }

  /** Conexión autenticada con Custom Token (reutiliza la app 'enruta'). null si Firebase no está disponible. */
  private async connect(): Promise<{ fs: typeof import('firebase/firestore'); app: import('firebase/app').FirebaseApp } | null> {
    const cfg = (this.network.state() as { firebase?: FirebaseWebConfig | null }).firebase;
    if (!cfg) return null;
    const token = await this.api.get<{ enabled: boolean; token?: string }>('/firebase/token');
    if (!token.enabled || !token.token) return null;
    const [{ initializeApp, getApps }, { getAuth, signInWithCustomToken }, fs] = await Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/firestore')]);
    const app = getApps().find((a) => a.name === 'enruta') ?? initializeApp(cfg, 'enruta');
    await signInWithCustomToken(getAuth(app), token.token);
    return { fs, app };
  }

  /** Alertas de la empresa en tiempo real (las últimas 20; visibles para todos los usuarios de la empresa). Devuelve la baja. */
  async watchAlerts(companyId: string, onAlert: (a: FirestoreAlert) => void): Promise<() => void> {
    if (!companyId) return () => {};
    try {
      const c = await this.connect(); if (!c) return () => {};
      const { fs, app } = c;
      const q = fs.query(fs.collection(fs.getFirestore(app), `empresas/${companyId}/alertas`), fs.orderBy('creadaEn', 'desc'), fs.limit(20));
      return fs.onSnapshot(q, (snap) => { for (const ch of snap.docChanges()) if (ch.type === 'added') onAlert({ ...(ch.doc.data() as Omit<FirestoreAlert, 'id'>), id: ch.doc.id }); }, () => { /* SSE y recarga cubren el caso */ });
    } catch { return () => {}; }
  }

  /** Última posición de cada teléfono (por dispositivo, hasta que exista la ruta del servidor). Devuelve la baja de todos los oyentes. */
  async watchDevicePositions(companyId: string, deviceIds: string[], onPosition: (p: FirestoreDevicePosition) => void): Promise<() => void> {
    if (!companyId || !deviceIds.length) return () => {};
    try {
      const c = await this.connect(); if (!c) return () => {};
      const { fs, app } = c; const db = fs.getFirestore(app);
      const offs = deviceIds.map((id) => fs.onSnapshot(fs.doc(db, `empresas/${companyId}/dispositivos/${id}/posicion/actual`), (snap) => { if (snap.exists()) onPosition(snap.data() as FirestoreDevicePosition); }, () => { /* respaldo SSE */ }));
      return () => offs.forEach((o) => o());
    } catch { return () => {}; }
  }

  async stop(): Promise<void> {
    this.unsubscribe?.(); this.unsubscribe = null;
    if (this.state() !== 'OFF') this.state.set('OFF');
  }
}
