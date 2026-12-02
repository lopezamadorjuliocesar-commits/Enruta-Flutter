import { FechaISO, Id } from './comunes';
import { Archivo } from './entrega';

export type EstadoIncidencia = 'ABIERTA' | 'EN_REVISION' | 'RESUELTA';

export interface Incidencia {
  id: Id;
  empresaId: Id;
  entregaId: Id;
  clienteId: Id;
  motivoId: Id;
  productoId: Id | null;
  cantidad: number;
  comentario: string | null;
  estado: EstadoIncidencia;
  respuesta: string | null;
  creadaEn: FechaISO;
  archivos: Archivo[];
}
