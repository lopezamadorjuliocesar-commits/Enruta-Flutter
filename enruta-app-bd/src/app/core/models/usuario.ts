import { FechaISO, Id, Rol } from './comunes';

export interface Usuario {
  id: Id;
  empresaId: Id;
  usuario: string;
  nombre: string;
  rol: Rol;
  /** Sólo para rol NEGOCIO: cliente al que representa. */
  clienteId: Id | null;
}

export interface Dispositivo {
  id: Id;
  empresaId: Id;
  codigo: string;
  usuarioId: Id | null;
  ultimaSincronizacion: FechaISO | null;
}
