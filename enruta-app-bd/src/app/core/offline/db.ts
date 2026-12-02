// src/app/core/offline/db.ts — esquema IndexedDB (librería idb).
import { DBSchema, IDBPDatabase, openDB } from 'idb';
import { Id, TipoArchivo } from '../models';

export type TipoOperacion =
  | 'GUARDAR_CARGA'
  | 'INICIAR_RUTA'
  | 'LLEGADA'
  | 'ENTREGA'
  | 'NO_ENTREGA'
  | 'COBRO'
  | 'CORTE'
  | 'INCIDENCIA'
  | 'PEDIDO';

/** Archivo (foto o firma) que viaja con la operación como Blob hasta que se sube. */
export interface ArchivoPendiente {
  /** Campo del cuerpo donde va el id resultante. */
  campo: 'firmaArchivoId' | 'fotoArchivoIds';
  tipo: TipoArchivo;
  blob: Blob;
  nombre: string;
  /** Id devuelto por POST /uploads (null mientras no se suba). */
  archivoId: Id | null;
}

export interface OperacionPendiente {
  /** También es la Idempotency-Key. */
  id: string;
  usuarioId: Id;
  tipo: TipoOperacion;
  descripcion: string;
  metodo: 'POST' | 'PUT';
  /** Ruta relativa a environment.apiUrl (ej. "/paradas/abc/entrega"). */
  url: string;
  cuerpo: Record<string, unknown>;
  archivos: ArchivoPendiente[];
  /** Datos para reflejar la operación en la interfaz mientras está pendiente. */
  meta: { rutaId?: Id; paradaId?: Id };
  creadaEn: string;
  intentos: number;
  estado: 'PENDIENTE' | 'ERROR';
  ultimoError: string | null;
}

export interface EntradaCache {
  clave: string;
  datos: unknown;
  guardadoEn: string;
}

interface EnrutaDB extends DBSchema {
  operaciones: { key: string; value: OperacionPendiente; indexes: { porFecha: string } };
  cache: { key: string; value: EntradaCache };
}

let dbPromise: Promise<IDBPDatabase<EnrutaDB>> | null = null;

export function abrirDb(): Promise<IDBPDatabase<EnrutaDB>> {
  dbPromise ??= openDB<EnrutaDB>('enruta', 1, {
    upgrade(db) {
      const ops = db.createObjectStore('operaciones', { keyPath: 'id' });
      ops.createIndex('porFecha', 'creadaEn');
      db.createObjectStore('cache', { keyPath: 'clave' });
    },
  });
  return dbPromise;
}
