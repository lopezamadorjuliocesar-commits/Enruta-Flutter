import { Centavos, Coordenadas, FechaDia, FechaISO, Id } from './comunes';

export type TipoArchivo = 'EVIDENCIA' | 'FIRMA' | 'INCIDENCIA';

/** Archivo guardado en backend/uploads; `url` es relativa al origen del backend. */
export interface Archivo {
  id: Id;
  tipo: TipoArchivo;
  url: string;
  mime: string;
  bytes: number;
  creadoEn: FechaISO;
}

export type EstadoEntrega = 'COMPLETA' | 'PARCIAL';

export interface EntregaLinea {
  id: Id;
  entregaId: Id;
  productoId: Id;
  cantidadPedida: number;
  cantidadEntregada: number;
  precioUnitarioCentavos: Centavos;
  motivoFaltanteId: Id | null;
}

export interface Entrega {
  id: Id;
  empresaId: Id;
  paradaId: Id;
  folio: string;
  estado: EstadoEntrega;
  totalCentavos: Centavos;
  receptorNombre: string;
  ubicacion: Coordenadas | null;
  precisionMetros: number | null;
  distanciaClienteMetros: number | null;
  registradaEn: FechaISO;
  dispositivoId: Id | null;
  lineas: EntregaLinea[];
  archivos: Archivo[];
}

export interface NoEntrega {
  id: Id;
  paradaId: Id;
  motivoId: Id;
  comentario: string | null;
  reprogramarPara: FechaDia | null;
  ubicacion: Coordenadas | null;
  registradaEn: FechaISO;
  archivos: Archivo[];
}
