// src/app/core/models/api.ts
// Contrato de la API REST /api/v1: vistas compuestas (respuestas) y solicitudes.
// Todas las vistas se construyen sobre las entidades canónicas.

import { Alerta } from './alerta';
import { CatalogoMotivo, Producto, Unidad } from './catalogo';
import { Cliente, CuentaCliente, Documento } from './cliente';
import { FormaPago } from './cobro';
import { Centavos, Coordenadas, FechaDia, FechaISO, Id } from './comunes';
import { Corte } from './corte';
import { ConfiguracionEmpresa, Empresa } from './empresa';
import { Archivo, Entrega, EstadoEntrega, TipoArchivo } from './entrega';
import { Pedido, PedidoLinea } from './pedido';
import { CargaLinea, Parada, PosicionGps, Ruta } from './ruta';
import { Usuario } from './usuario';

// ───────── Auth ─────────
export interface LoginSolicitud {
  empresaCodigo: string;
  usuario: string;
  pin: string;
  dispositivoCodigo: string;
}

export interface LoginRespuesta {
  /** Token de sesión del backend (se acepta cuando DEV_AUTH_BYPASS=true). */
  apiToken: string;
  expiraEn: FechaISO;
  /** Custom Token de Firebase (null si el backend no tiene firebase-admin configurado). */
  firebaseCustomToken: string | null;
  usuario: Usuario;
  empresa: Empresa;
}

// ───────── Catálogos ─────────
export interface Catalogos {
  empresa: Empresa;
  configuracion: ConfiguracionEmpresa;
  motivos: CatalogoMotivo[];
  productos: Producto[];
  unidades: Unidad[];
}

// ───────── Ruta del día ─────────
export type ClienteResumen = Pick<Cliente, 'id' | 'nombre' | 'direccion' | 'colonia' | 'ubicacion' | 'horaCierre'>;

export interface ParadaResumen extends Parada {
  cliente: ClienteResumen;
  pedido: { cajas: number; skus: number; totalCentavos: Centavos } | null;
  saldoClienteCentavos: Centavos;
  entrega: {
    folio: string;
    registradaEn: FechaISO;
    estado: EstadoEntrega;
    totalCentavos: Centavos;
    formaCobro: FormaPago | null;
  } | null;
  noEntrega: { motivo: string; reprogramarPara: FechaDia | null } | null;
}

export interface RutaDelDia {
  ruta: Ruta;
  repartidor: Pick<Usuario, 'id' | 'nombre'>;
  unidad: Unidad | null;
  carga: (CargaLinea & { producto: Producto })[];
  paradas: ParadaResumen[];
  ventaCentavos: Centavos;
}

export interface ParadaDetalle {
  parada: Parada;
  ruta: Pick<Ruta, 'id' | 'codigo' | 'fecha' | 'estado'>;
  cliente: Cliente;
  cuenta: CuentaCliente;
  pedido: (Omit<Pedido, 'lineas'> & { lineas: (PedidoLinea & { producto: Producto })[] }) | null;
  visitas: { fecha: FechaISO; resultado: 'COMPLETA' | 'PARCIAL' | 'NO_ENTREGADA' }[];
  entrega: Entrega | null;
}

export interface CobroContexto {
  parada: Parada;
  cliente: Pick<Cliente, 'id' | 'nombre'>;
  /** Total de la entrega de hoy (si ya se sincronizó). */
  entregaHoy: { folio: string; totalCentavos: Centavos } | null;
  /** Documentos con saldo, en el orden en que se aplicará el pago. */
  documentos: Documento[];
  cuenta: CuentaCliente;
}

export interface CorteResumen {
  ruta: Ruta;
  repartidor: Pick<Usuario, 'id' | 'nombre'>;
  paradasTotales: number;
  paradasResueltas: number;
  ventaCentavos: Centavos;
  cajasCargadas: number;
  cajasVendidas: number;
  efectivoSistemaCentavos: Centavos;
  toleranciaCentavos: Centavos;
  corte: Corte | null;
}

// ───────── Torre de control ─────────
export interface TorreRuta {
  id: Id;
  codigo: string;
  estado: Ruta['estado'];
  repartidorId: Id;
  repartidorNombre: string;
  paradas: { id: Id; secuencia: number; estado: Parada['estado']; clienteNombre: string; ubicacion: Coordenadas }[];
  posicion: PosicionGps | null;
}

export interface TorreResumen {
  fecha: FechaDia;
  zona: string;
  kpis: {
    rutasActivas: number;
    rutasTotales: number;
    avancePct: number;
    ventaCentavos: Centavos;
    devolucionPct: number;
  };
  rutas: TorreRuta[];
  alertas: Alerta[];
}

// ───────── App del negocio ─────────
export interface NegocioResumen {
  cliente: ClienteResumen;
  registroPendiente: boolean;
  cuenta: CuentaCliente;
  proxima: {
    paradaId: Id;
    rutaCodigo: string;
    repartidorNombre: string;
    etaPlaneada: FechaISO | null;
    cajas: number;
    skus: number;
    totalCentavos: Centavos;
    unidad: PosicionGps | null;
  } | null;
  historial: {
    entregaId: Id;
    folio: string;
    registradaEn: FechaISO;
    estado: EstadoEntrega;
    totalCentavos: Centavos;
    cajasFaltantes: number;
  }[];
}

export interface EntregaParaIncidencia {
  entregaId: Id;
  folio: string;
  registradaEn: FechaISO;
  receptorNombre: string;
  lineas: { productoId: Id; nombre: string; cantidadEntregada: number }[];
}

// ───────── Solicitudes (escrituras) ─────────
export interface ConteoCargaItem {
  productoId: Id;
  contadas: number;
  motivoId: Id | null;
}

export interface IniciarRutaSolicitud {
  unidadId: Id;
  kmInicial: number;
  conteo: ConteoCargaItem[];
}

export interface RegistrarEntregaSolicitud {
  lineas: { productoId: Id; cantidadEntregada: number; motivoFaltanteId: Id | null }[];
  receptorNombre: string;
  firmaArchivoId: Id | null;
  fotoArchivoIds: Id[];
  ubicacion: Coordenadas | null;
  precisionMetros: number | null;
  registradaEn: FechaISO;
  dispositivoCodigo: string;
}

export interface RegistrarNoEntregaSolicitud {
  motivoId: Id;
  comentario: string | null;
  reprogramarPara: FechaDia | null;
  fotoArchivoIds: Id[];
  ubicacion: Coordenadas | null;
  precisionMetros: number | null;
  registradaEn: FechaISO;
  dispositivoCodigo: string;
}

export interface RegistrarCobroSolicitud {
  paradaId: Id;
  forma: FormaPago;
  importeRecibidoCentavos: Centavos;
  registradoEn: FechaISO;
}

export interface RegistrarCorteSolicitud {
  efectivoDeclaradoCentavos: Centavos;
  cajasDevueltas: number;
  justificacion: string | null;
}

export interface RegistrarIncidenciaSolicitud {
  entregaId: Id;
  motivoId: Id;
  productoId: Id | null;
  cantidad: number;
  comentario: string | null;
  fotoArchivoIds: Id[];
}

export interface RegistrarPosicionSolicitud {
  rutaId: Id | null;
  ubicacion: Coordenadas;
  precisionMetros: number | null;
  registradaEn: FechaISO;
}

export interface ActualizarConfiguracionSolicitud {
  modulos: { clave: string; activo: boolean }[];
  camposEntrega: { clave: string; obligatorio: boolean }[];
  reglas?: {
    toleranciaEfectivoCentavos: Centavos;
    maxFotosEntrega: number;
    radioGeocercaMetros: number;
    bodega?: Coordenadas | null;
    bodegaDireccion?: string | null;
    bodegaCodigoPostal?: string | null;
    horaSalida?: string;
    minutosServicio?: number;
  };
  empresa?: { nombre: string; zona: string; rfc?: string | null; razonSocial?: string | null; regimenFiscal?: string | null; codigoPostal?: string | null };
}

export interface ActualizarConfiguracionRespuesta {
  configuracion: ConfiguracionEmpresa;
  empresa: Empresa;
}

export interface UploadRespuesta {
  archivos: Archivo[];
}

/** Subcarpetas de backend/uploads según el tipo. */
export const CARPETA_POR_TIPO: Record<TipoArchivo, string> = {
  EVIDENCIA: 'evidencias',
  FIRMA: 'firmas',
  INCIDENCIA: 'incidencias',
};

/** Error estándar del backend. */
export interface ApiError {
  error: { codigo: string; mensaje: string; detalles?: unknown };
}
