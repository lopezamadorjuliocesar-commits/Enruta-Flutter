import { Centavos, FechaDia, FechaISO, Id } from './comunes';

export type OrigenPedido = 'PREVENTA' | 'AUTOVENTA' | 'APP_NEGOCIO';
export type EstadoPedido = 'SOLICITADO' | 'PROGRAMADO' | 'CANCELADO';

export interface PedidoLinea {
  id: Id;
  pedidoId: Id;
  productoId: Id;
  cantidad: number;
  precioUnitarioCentavos: Centavos;
}

export interface Pedido {
  id: Id;
  empresaId: Id;
  clienteId: Id;
  folio: string;
  origen: OrigenPedido;
  estado: EstadoPedido;
  fechaCompromiso: FechaDia;
  nota: string | null;
  creadoEn: FechaISO;
  lineas: PedidoLinea[];
}
