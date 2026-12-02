import { Centavos, FechaISO, Id } from './comunes';

export type EstadoCorte = 'CUADRADO' | 'PENDIENTE_APROBACION' | 'APROBADO' | 'RECHAZADO';

/** Liquidación de una ruta. Las cifras "sistema" las calcula el backend. */
export interface Corte {
  id: Id;
  rutaId: Id;
  paradasTotales: number;
  paradasResueltas: number;
  ventaCentavos: Centavos;
  cajasCargadas: number;
  cajasVendidas: number;
  cajasDevueltas: number;
  efectivoSistemaCentavos: Centavos;
  efectivoDeclaradoCentavos: Centavos;
  diferenciaCentavos: Centavos;
  toleranciaCentavos: Centavos;
  justificacion: string | null;
  estado: EstadoCorte;
  registradoEn: FechaISO;
  resueltoEn: FechaISO | null;
  resueltoPorId: Id | null;
  /** Comentario de supervisión al aprobar o rechazar. */
  comentarioRevision: string | null;
}
