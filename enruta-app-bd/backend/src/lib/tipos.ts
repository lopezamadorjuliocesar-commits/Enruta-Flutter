import type { Rol } from '@prisma/client';

export interface Coordenadas {
  lat: number;
  lng: number;
}

/** Sesión autenticada adjunta a cada request por el middleware de auth. */
export interface Sesion {
  usuarioId: string;
  empresaId: string;
  rol: Rol;
  clienteId: string | null;
  nombre: string;
  zonaHoraria: string;
  /** 'firebase' si llegó un ID Token de Firebase; 'local' si es el JWT del backend. */
  origen: 'firebase' | 'local';
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      sesion?: Sesion;
    }
  }
}
