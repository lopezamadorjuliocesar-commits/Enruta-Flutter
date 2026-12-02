import { Centavos, FechaISO, Id } from './comunes';

export type FormaPago = 'EFECTIVO' | 'TRANSFERENCIA' | 'CREDITO';

export interface PagoAplicacion {
  id: Id;
  cobroId: Id;
  documentoId: Id;
  importeCentavos: Centavos;
}

export interface Cobro {
  id: Id;
  empresaId: Id;
  clienteId: Id;
  paradaId: Id | null;
  forma: FormaPago;
  importeRecibidoCentavos: Centavos;
  aplicadoCentavos: Centavos;
  cambioCentavos: Centavos;
  registradoEn: FechaISO;
  aplicaciones: PagoAplicacion[];
}
