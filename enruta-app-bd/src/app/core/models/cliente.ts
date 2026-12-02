import { Centavos, Coordenadas, FechaDia, FechaISO, Id } from './comunes';

export interface Cliente {
  id: Id;
  empresaId: Id;
  codigo: string;
  nombre: string;
  direccion: string;
  colonia: string;
  ubicacion: Coordenadas;
  canal: string;
  /** Días de visita: "L","M","X","J","V","S","D". */
  diasVisita: string[];
  /** Hora de cierre local "HH:mm". */
  horaCierre: string | null;
  contactoNombre: string;
  contactoTelefono: string;
  limiteCreditoCentavos: Centavos;
  rfc: string | null;
  email: string | null;
  codigoPostal: string | null;
  /** true = registrado desde la app, pendiente de aprobación. */
  registroPendiente: boolean;
}

export type TipoDocumento = 'REMISION' | 'FACTURA' | 'NOTA_CREDITO' | 'SALDO_INICIAL';
export type EstadoDocumento = 'PENDIENTE' | 'PARCIAL' | 'PAGADO' | 'CANCELADO';
export type EstadoTimbrado = 'NO_APLICA' | 'PENDIENTE' | 'TIMBRADO' | 'RECHAZADO';

/** Documento de cuentas por cobrar (y, si aplica, CFDI). */
export interface Documento {
  id: Id;
  empresaId: Id;
  clienteId: Id;
  entregaId: Id | null;
  tipo: TipoDocumento;
  folio: string;
  fecha: FechaISO;
  vencimiento: FechaDia | null;
  importeCentavos: Centavos;
  saldoCentavos: Centavos;
  estado: EstadoDocumento;
  timbrado: {
    estado: EstadoTimbrado;
    uuidCfdi: string | null;
    error: string | null;
  };
}

/** Estado de cuenta calculado a partir de los documentos. */
export interface CuentaCliente {
  saldoCentavos: Centavos;
  documentosVencidos: number;
  limiteCreditoCentavos: Centavos;
  disponibleCentavos: Centavos;
}
