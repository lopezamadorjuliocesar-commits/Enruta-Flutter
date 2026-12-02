// src/app/core/models/admin.ts — contrato de los módulos de administración (/api/v1/admin/...).
import { CatalogoMotivo, Producto, Unidad } from './catalogo';
import { Cliente } from './cliente';
import { FormaPago } from './cobro';
import { Centavos, Coordenadas, FechaDia, FechaISO, Id } from './comunes';
import { Corte, EstadoCorte } from './corte';
import { EstadoEntrega } from './entrega';
import { OrigenPedido, Pedido } from './pedido';
import { EstadoParada, Ruta } from './ruta';
import { Usuario } from './usuario';

export type Activable<T> = T & { activo: boolean };
export type ProductoAdmin = Activable<Producto>;
export type UnidadAdmin = Activable<Unidad>;
export type MotivoAdmin = Activable<CatalogoMotivo>;
export type ClienteAdmin = Activable<Cliente> & { saldoCentavos: Centavos };
export type Repartidor = Pick<Usuario, 'id' | 'nombre' | 'usuario'>;

// ───────── Rutas ─────────
export interface RutaListado {
  ruta: Ruta;
  repartidor: { id: Id; nombre: string };
  unidad: { id: Id; nombre: string; placa: string } | null;
  paradas: number;
  resueltas: number;
  ventaCentavos: Centavos;
  corte: { id: Id; estado: EstadoCorte } | null;
  eliminable: boolean;
}

export interface RutaAdminDetalle {
  ruta: Ruta;
  repartidor: { id: Id; nombre: string };
  unidad: Unidad | null;
  corte: { id: Id; estado: EstadoCorte } | null;
  eliminable: boolean;
  carga: { productoId: Id; sku: string; nombre: string; cargadas: number; contadas: number | null }[];
  paradas: {
    id: Id;
    secuencia: number;
    estado: EstadoParada;
    etaPlaneada: FechaISO | null;
    cliente: { id: Id; nombre: string; direccion: string; ubicacion: Coordenadas };
    pedido: {
      id: Id;
      origen: OrigenPedido;
      folio: string;
      nota: string | null;
      cajas: number;
      skus: number;
      totalCentavos: Centavos;
      lineas: { productoId: Id; sku: string; nombre: string; cantidad: number; precioUnitarioCentavos: Centavos }[];
    } | null;
    entrega: { folio: string; estado: EstadoEntrega; totalCentavos: Centavos } | null;
    noEntrega: { motivo: string } | null;
  }[];
}

export interface ParadaSolicitud {
  /** Parada existente (al editar). */
  id?: Id;
  clienteId: Id;
  eta: string | null;
  nota: string | null;
  /** Pedido solicitado desde la app del negocio. */
  pedidoId?: Id | null;
  lineas: { productoId: Id; cantidad: number }[];
}

export interface CrearRutaSolicitud {
  codigo: string;
  fecha: FechaDia;
  repartidorId: Id;
  unidadId: Id | null;
  paradas: ParadaSolicitud[];
  cargaExtra: { productoId: Id; cajas: number }[];
}

export interface EditarRutaSolicitud {
  codigo?: string;
  fecha?: FechaDia;
  repartidorId?: Id;
  unidadId?: Id | null;
  kmInicial?: number | null;
  paradas?: ParadaSolicitud[];
  cargaExtra?: { productoId: Id; cajas: number }[];
}

export interface OptimizacionRespuesta {
  metodo: 'OSRM' | 'APROXIMADO';
  orden: string[];
  tramos: { clave: string; distanciaM: number; duracionS: number }[];
  regreso: { distanciaM: number; duracionS: number } | null;
  distanciaTotalM: number;
  duracionManejoS: number;
  geometria: Coordenadas[];
  aviso: string | null;
  inicio: Coordenadas;
  horaSalida: string;
  minutosServicio: number;
}

export interface PedidoAdmin extends Omit<Pedido, 'lineas'> {
  cliente: { id: Id; nombre: string; direccion: string };
  lineas: { productoId: Id; sku: string; nombre: string; cantidad: number; precioUnitarioCentavos: Centavos }[];
  totalCentavos: Centavos;
}

// ───────── Clientes y catálogo (solicitudes) ─────────
export type GuardarClienteSolicitud = Omit<Cliente, 'id' | 'empresaId' | 'codigo' | 'registroPendiente'> & { codigo: string | null; activo?: boolean };
export type GuardarProductoSolicitud = Pick<Producto, 'sku' | 'nombre' | 'precioCajaCentavos' | 'claveProdServSat' | 'claveUnidadSat' | 'pesoKgCaja'> & { activo?: boolean };
export type GuardarUnidadSolicitud = Omit<Unidad, 'id' | 'empresaId'> & { activo?: boolean };
export type GuardarMotivoSolicitud = Pick<CatalogoMotivo, 'tipo' | 'descripcion' | 'orden'> & { activo?: boolean };

// ───────── Liquidaciones ─────────
export interface LiquidacionFila {
  corte: Corte;
  ruta: Ruta;
  repartidor: { id: Id; nombre: string };
  resueltoPor: string | null;
}

export interface LiquidacionesRespuesta {
  desde: FechaDia;
  hasta: FechaDia;
  totales: {
    cortes: number;
    pendientes: number;
    ventaCentavos: Centavos;
    efectivoSistemaCentavos: Centavos;
    efectivoDeclaradoCentavos: Centavos;
    diferenciaCentavos: Centavos;
  };
  cortes: LiquidacionFila[];
  rutasSinCorte: { ruta: Ruta; repartidor: { id: Id; nombre: string }; paradas: number; resueltas: number }[];
}

export interface LiquidacionDetalle extends LiquidacionFila {
  unidad: { nombre: string; placa: string } | null;
  paradas: {
    secuencia: number;
    cliente: string;
    estado: EstadoParada;
    entrega: { folio: string; estado: EstadoEntrega; totalCentavos: Centavos; registradaEn: FechaISO; cajasFaltantes: number } | null;
    noEntrega: { motivo: string } | null;
    cobros: { forma: FormaPago; recibidoCentavos: Centavos; aplicadoCentavos: Centavos; cambioCentavos: Centavos; registradoEn: FechaISO }[];
  }[];
}

// ───────── Reportes ─────────
export interface ReporteVentas {
  desde: FechaDia;
  hasta: FechaDia;
  totales: { ventaCentavos: Centavos; entregas: number; cajas: number; ticketPromedioCentavos: Centavos };
  porDia: { dia: FechaDia; ventaCentavos: Centavos; entregas: number }[];
  porRuta: { ruta: string; ventaCentavos: Centavos; entregas: number }[];
  porRepartidor: { repartidor: string; ventaCentavos: Centavos; entregas: number }[];
  porProducto: { producto: string; cajas: number; ventaCentavos: Centavos }[];
  porCliente: { cliente: string; ventaCentavos: Centavos; entregas: number }[];
}

export interface ReporteCobranza {
  corte: FechaDia;
  desde: FechaDia;
  hasta: FechaDia;
  totales: {
    saldoCentavos: Centavos;
    corrienteCentavos: Centavos;
    vencido1a7Centavos: Centavos;
    vencido8a30Centavos: Centavos;
    vencidoMas30Centavos: Centavos;
    clientesConSaldo: number;
  };
  clientes: {
    cliente: string;
    limiteCreditoCentavos: Centavos;
    saldoCentavos: Centavos;
    corrienteCentavos: Centavos;
    vencido1a7Centavos: Centavos;
    vencido8a30Centavos: Centavos;
    vencidoMas30Centavos: Centavos;
    documentos: number;
  }[];
  cobrosPeriodo: { forma: FormaPago; importeCentavos: Centavos; cobros: number }[];
}

export interface ReporteEntregas {
  desde: FechaDia;
  hasta: FechaDia;
  totales: {
    paradas: number;
    completas: number;
    parciales: number;
    noEntregadas: number;
    pendientes: number;
    efectividadPct: number;
    cajasPedidas: number;
    cajasFaltantes: number;
    incidencias: number;
  };
  porRuta: { ruta: string; paradas: number; entregadas: number; noEntregadas: number }[];
  noEntregaPorMotivo: { motivo: string; casos: number }[];
  faltantesPorMotivo: { motivo: string; cajas: number }[];
  incidenciasPorMotivo: { motivo: string; casos: number }[];
}
