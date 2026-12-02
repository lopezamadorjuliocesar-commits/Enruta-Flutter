// src/app/core/models/comunes.ts
// Tipos base compartidos por todo el modelo canónico de EnRuta.

/** Identificador opaco (cuid) generado por el backend. */
export type Id = string;
/** Instante en ISO 8601 con zona (ej. "2026-12-01T16:18:44.000Z"). */
export type FechaISO = string;
/** Día calendario sin hora, formato "YYYY-MM-DD". */
export type FechaDia = string;
/** Importe monetario en centavos MXN (entero). 2946.50 MXN → 294650. */
export type Centavos = number;

export interface Coordenadas {
  lat: number;
  lng: number;
}

export type Rol = 'REPARTIDOR' | 'NEGOCIO' | 'SUPERVISOR' | 'ADMIN';
