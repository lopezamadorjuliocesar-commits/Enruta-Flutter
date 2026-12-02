import { FechaISO, Id } from './comunes';

export type TipoAlerta =
  | 'RUTA_RETRASADA'
  | 'VISITA_FUERA_DE_SITIO'
  | 'DIFERENCIA_EFECTIVO'
  | 'TIMBRADO_RECHAZADO'
  | 'DISPOSITIVO_SIN_SINCRONIZAR'
  | 'INCIDENCIA_CLIENTE'
  | 'REGISTRO_NEGOCIO'
  | 'PEDIDO_CLIENTE';

export type SeveridadAlerta = 'CRITICA' | 'ATENCION' | 'INFO';
export type EstadoAlerta = 'ABIERTA' | 'RESUELTA';

export interface Alerta {
  id: Id;
  empresaId: Id;
  tipo: TipoAlerta;
  severidad: SeveridadAlerta;
  titulo: string;
  detalle: string;
  rutaId: Id | null;
  corteId: Id | null;
  /** true = la acción es "Aprobar" (ej. diferencia de efectivo de un corte). */
  requiereAprobacion: boolean;
  estado: EstadoAlerta;
  creadaEn: FechaISO;
  resueltaEn: FechaISO | null;
}
