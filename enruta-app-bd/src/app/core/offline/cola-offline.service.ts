// src/app/core/offline/cola-offline.service.ts
// Cola offline de escrituras en IndexedDB.
//  - Cada operación guarda su cuerpo JSON, su Idempotency-Key (= id) y los Blob de fotos/firmas.
//  - Al sincronizar (al volver la señal, cada 30 s, al iniciar y tras cada operación nueva):
//      1) sube primero los archivos pendientes (POST /uploads con Idempotency-Key "<id>:<n>")
//      2) inserta los ids devueltos en el cuerpo (firmaArchivoId / fotoArchivoIds)
//      3) envía la operación con su Idempotency-Key → el backend nunca la duplica.
//  - Se procesa en orden FIFO; un error de red o 5xx detiene la sincronización (se reintenta luego)
//    para respetar el orden (ej. la entrega antes que el cobro).
//  - Un 4xx (operación inválida) se marca como ERROR y no bloquea a las demás.
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API, mensajeError, nuevoId } from '../api';
import { AuthService } from '../services/auth.service';
import { UploadService } from '../services/upload.service';
import { ConectividadService } from './conectividad.service';
import { ArchivoPendiente, OperacionPendiente, TipoOperacion, abrirDb } from './db';

export interface NuevaOperacion {
  tipo: TipoOperacion;
  descripcion: string;
  metodo: 'POST' | 'PUT';
  url: string;
  cuerpo: Record<string, unknown>;
  archivos?: Omit<ArchivoPendiente, 'archivoId'>[];
  meta?: OperacionPendiente['meta'];
}

export type ResultadoEnvio<T> = { estado: 'ENVIADA'; respuesta: T } | { estado: 'EN_COLA'; operacionId: string };

/** Error definitivo del backend (4xx) al procesar una operación. */
export class OperacionRechazada extends Error {}

@Injectable({ providedIn: 'root' })
export class ColaOfflineService {
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private uploads = inject(UploadService);
  private red = inject(ConectividadService);

  /** Operaciones del usuario actual (en orden). */
  readonly operaciones = signal<OperacionPendiente[]>([]);
  readonly pendientes = computed(() => this.operaciones().filter((o) => o.estado === 'PENDIENTE').length);
  readonly conError = computed(() => this.operaciones().filter((o) => o.estado === 'ERROR'));
  readonly sincronizando = signal(false);
  readonly ultimaSincronizacion = signal<string | null>(null);

  private enCurso: Promise<void> | null = null;
  private respuestas = new Map<string, unknown>();
  private errores = new Map<string, string>();

  constructor() {
    void this.refrescar().then(() => this.sincronizar());
    // Reintentar al recuperar la señal y cuando cambia el usuario.
    effect(() => {
      if (this.red.enLinea() && this.auth.usuario()) void this.refrescar().then(() => this.sincronizar());
    });
    const intervalo = setInterval(() => void this.sincronizar(), 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(intervalo));
  }

  /**
   * Guarda la operación en IndexedDB e intenta enviarla de inmediato.
   * - ENVIADA: el backend respondió (se devuelve su respuesta).
   * - EN_COLA: sin red / backend caído; se enviará sola más tarde.
   * - Lanza OperacionRechazada si el backend la rechazó (4xx).
   */
  async enviar<T>(nueva: NuevaOperacion): Promise<ResultadoEnvio<T>> {
    const usuario = this.auth.usuario();
    if (!usuario) throw new Error('Sesión requerida');
    const op: OperacionPendiente = {
      id: nuevoId(),
      usuarioId: usuario.id,
      tipo: nueva.tipo,
      descripcion: nueva.descripcion,
      metodo: nueva.metodo,
      url: nueva.url,
      cuerpo: nueva.cuerpo,
      archivos: (nueva.archivos ?? []).map((a) => ({ ...a, archivoId: null })),
      meta: nueva.meta ?? {},
      creadaEn: new Date().toISOString(),
      intentos: 0,
      estado: 'PENDIENTE',
      ultimoError: null,
    };
    const db = await abrirDb();
    await db.put('operaciones', op);
    await this.refrescar();
    await this.sincronizar();

    if (this.respuestas.has(op.id)) {
      const respuesta = this.respuestas.get(op.id) as T;
      this.respuestas.delete(op.id);
      return { estado: 'ENVIADA', respuesta };
    }
    if (this.errores.has(op.id)) {
      const msg = this.errores.get(op.id)!;
      this.errores.delete(op.id);
      await this.descartar(op.id); // rechazada al momento: el usuario la corrige en pantalla
      throw new OperacionRechazada(msg);
    }
    return { estado: 'EN_COLA', operacionId: op.id };
  }

  /** Procesa la cola (FIFO). Llamadas concurrentes comparten la misma ejecución. */
  sincronizar(): Promise<void> {
    if (this.enCurso) return this.enCurso.then(() => this.sincronizarSiHayNuevas());
    this.enCurso = this.ciclo().finally(() => {
      this.enCurso = null;
      this.sincronizando.set(false);
    });
    return this.enCurso;
  }

  private async sincronizarSiHayNuevas() {
    if (this.operaciones().some((o) => o.estado === 'PENDIENTE' && o.intentos === 0)) await this.sincronizar();
  }

  private async ciclo() {
    const usuario = this.auth.usuario();
    if (!usuario || !this.auth.estaAutenticada() || !this.red.enLinea()) return;
    this.sincronizando.set(true);
    const db = await abrirDb();

    for (;;) {
      const op = (await db.getAllFromIndex('operaciones', 'porFecha')).find(
        (o) => o.usuarioId === usuario.id && o.estado === 'PENDIENTE',
      );
      if (!op) break;
      try {
        const respuesta = await this.procesar(op);
        await db.delete('operaciones', op.id);
        this.respuestas.set(op.id, respuesta);
        this.ultimaSincronizacion.set(new Date().toISOString());
      } catch (e) {
        op.intentos += 1;
        op.ultimoError = mensajeError(e);
        const status = e instanceof HttpErrorResponse ? e.status : 0;
        const codigo = e instanceof HttpErrorResponse ? (e.error as { error?: { codigo?: string } } | null)?.error?.codigo : undefined;
        const conflictoTemporal = status === 409 && (codigo === 'IDEMPOTENCIA_EN_PROCESO' || codigo === 'CONFLICTO_CONCURRENCIA');
        const transitorio = status === 0 || status === 401 || status === 408 || conflictoTemporal || status === 429 || status >= 500;
        if (!transitorio) {
          op.estado = 'ERROR';
          this.errores.set(op.id, op.ultimoError);
        }
        await db.put('operaciones', op);
        if (transitorio) break; // conservar el orden: reintentar más tarde
      } finally {
        await this.refrescar();
      }
    }
  }

  private async procesar(op: OperacionPendiente): Promise<unknown> {
    const db = await abrirDb();
    // 1) Subir archivos (uno por petición para poder reanudar a la mitad).
    for (const [i, a] of op.archivos.entries()) {
      if (a.archivoId) continue;
      const [subido] = await this.uploads.subir(a.tipo, [{ blob: a.blob, nombre: a.nombre }], `${op.id}:${i}`);
      a.archivoId = subido!.id;
      await db.put('operaciones', op);
    }
    // 2) Completar el cuerpo con los ids de archivo.
    const cuerpo: Record<string, unknown> = { ...op.cuerpo };
    const fotos = op.archivos.filter((a) => a.campo === 'fotoArchivoIds').map((a) => a.archivoId);
    const firma = op.archivos.find((a) => a.campo === 'firmaArchivoId');
    if (op.archivos.some((a) => a.campo === 'fotoArchivoIds') || 'fotoArchivoIds' in cuerpo) cuerpo['fotoArchivoIds'] = fotos;
    if (firma || 'firmaArchivoId' in cuerpo) cuerpo['firmaArchivoId'] = firma?.archivoId ?? null;
    // 3) Enviar con Idempotency-Key.
    const headers = new HttpHeaders({ 'Idempotency-Key': op.id });
    return firstValueFrom(this.http.request(op.metodo, `${API}${op.url}`, { body: cuerpo, headers }));
  }

  /** Recarga desde IndexedDB las operaciones del usuario actual. */
  async refrescar() {
    const usuario = this.auth.usuario();
    const db = await abrirDb();
    const todas = await db.getAllFromIndex('operaciones', 'porFecha');
    this.operaciones.set(usuario ? todas.filter((o) => o.usuarioId === usuario.id) : []);
  }

  /** Reintenta una operación marcada con error. */
  async reintentar(id: string) {
    const db = await abrirDb();
    const op = await db.get('operaciones', id);
    if (!op) return;
    op.estado = 'PENDIENTE';
    await db.put('operaciones', op);
    await this.refrescar();
    await this.sincronizar();
  }

  /** Elimina una operación de la cola (sin enviarla). */
  async descartar(id: string) {
    const db = await abrirDb();
    await db.delete('operaciones', id);
    await this.refrescar();
  }

  /** Operaciones pendientes de un tipo (para reflejarlas en la interfaz). */
  pendientesDe(tipo: TipoOperacion) {
    return this.operaciones().filter((o) => o.tipo === tipo && o.estado === 'PENDIENTE');
  }
}
