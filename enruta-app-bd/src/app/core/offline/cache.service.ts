// Caché de lecturas en IndexedDB: si no hay red se muestra el último dato guardado.
import { Injectable } from '@angular/core';
import { esErrorDeRed } from '../api';
import { abrirDb } from './db';

export interface Leido<T> {
  datos: T;
  /** true si vino de la caché local por falta de red. */
  desdeCache: boolean;
  guardadoEn: string | null;
}

@Injectable({ providedIn: 'root' })
export class CacheService {
  async leer<T>(clave: string, red: () => Promise<T>): Promise<Leido<T>> {
    try {
      const datos = await red();
      const db = await abrirDb();
      await db.put('cache', { clave, datos, guardadoEn: new Date().toISOString() });
      return { datos, desdeCache: false, guardadoEn: null };
    } catch (e) {
      if (!esErrorDeRed(e)) throw e;
      const db = await abrirDb();
      const guardado = await db.get('cache', clave);
      if (!guardado) throw e;
      return { datos: guardado.datos as T, desdeCache: true, guardadoEn: guardado.guardadoEn };
    }
  }

  async limpiar() {
    const db = await abrirDb();
    await db.clear('cache');
  }
}
