import { Coordenadas, FechaDia, FechaISO, Id } from './comunes';

export type EstadoRuta = 'PLANEADA' | 'EN_CURSO' | 'CERRADA';

/** Ruta del día (= jornada de un repartidor). */
export interface Ruta {
  id: Id;
  empresaId: Id;
  codigo: string;
  fecha: FechaDia;
  estado: EstadoRuta;
  repartidorId: Id;
  unidadId: Id | null;
  kmInicial: number | null;
  iniciadaEn: FechaISO | null;
  cerradaEn: FechaISO | null;
}

export interface CargaLinea {
  id: Id;
  rutaId: Id;
  productoId: Id;
  cargadas: number;
  /** null = todavía no contado en la unidad. */
  contadas: number | null;
  motivoId: Id | null;
}

export type EstadoParada = 'PENDIENTE' | 'ENTREGADA' | 'NO_ENTREGADA';

export interface Parada {
  id: Id;
  rutaId: Id;
  clienteId: Id;
  pedidoId: Id | null;
  secuencia: number;
  estado: EstadoParada;
  etaPlaneada: FechaISO | null;
  llegadaEn: FechaISO | null;
}

export interface PosicionGps {
  id: Id;
  empresaId: Id;
  usuarioId: Id;
  rutaId: Id | null;
  unidadId: Id | null;
  ubicacion: Coordenadas;
  precisionMetros: number | null;
  registradaEn: FechaISO;
}
