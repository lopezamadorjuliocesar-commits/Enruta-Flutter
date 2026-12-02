import { Centavos, FechaDia, Id } from './comunes';

export interface Producto {
  id: Id;
  empresaId: Id;
  sku: string;
  nombre: string;
  precioCajaCentavos: Centavos;
  /** c_ClaveProdServ del SAT (8 dígitos). */
  claveProdServSat: string | null;
  /** c_ClaveUnidad del SAT (XBX = caja). */
  claveUnidadSat: string;
  pesoKgCaja: number;
}

export interface Unidad {
  id: Id;
  empresaId: Id;
  nombre: string;
  placa: string;
  kilometraje: number;
  /** Datos SICT / autotransporte. */
  permisoSict: string | null;
  numPermisoSict: string | null;
  configVehicular: string | null;
  pesoBrutoVehicularTon: number | null;
  anioModelo: number | null;
  aseguradoraRespCivil: string | null;
  polizaRespCivil: string | null;
  polizaVigencia: FechaDia | null;
}

/**
 * Catálogo unificado de motivos.
 * DIFERENCIA_PRODUCTO se usa tanto para faltantes en entrega como para diferencias de carga.
 */
export type TipoMotivo = 'DIFERENCIA_PRODUCTO' | 'NO_ENTREGA' | 'INCIDENCIA';

export interface CatalogoMotivo {
  id: Id;
  empresaId: Id;
  tipo: TipoMotivo;
  clave: string;
  descripcion: string;
  orden: number;
}
