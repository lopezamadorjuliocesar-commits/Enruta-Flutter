// src/app/core/models/cuenta.ts — Mi cuenta, pedidos del negocio y Carta Porte simulada.
import { Cliente } from './cliente';
import { Centavos, Coordenadas, FechaDia, FechaISO, Id, Rol } from './comunes';
import { Empresa } from './empresa';
import { Producto } from './catalogo';
import { Pedido } from './pedido';
import { EstadoRuta } from './ruta';

export interface Perfil {
  id: Id;
  usuario: string;
  nombre: string;
  rol: Rol;
  email: string | null;
  telefono: string | null;
  rfc: string | null;
  curp: string | null;
  domicilio: string | null;
  licenciaNumero: string | null;
  licenciaTipo: string | null;
  licenciaVigencia: FechaDia | null;
}

export interface CuentaRespuesta {
  usuario: Perfil;
  cliente: Cliente | null;
  empresa: Empresa;
}

export interface ActualizarCuentaSolicitud {
  nombre: string;
  email: string | null;
  telefono: string | null;
  // Operador
  rfc?: string | null;
  curp?: string | null;
  domicilio?: string | null;
  licenciaNumero?: string | null;
  licenciaTipo?: string | null;
  licenciaVigencia?: FechaDia | null;
  // Negocio
  negocio?: {
    nombre: string;
    direccion: string;
    colonia: string;
    codigoPostal: string | null;
    ubicacion: Coordenadas;
    contactoNombre: string;
    contactoTelefono: string;
    horaCierre: string | null;
    rfc: string | null;
    email: string | null;
  };
}

export interface RegistroNegocioSolicitud {
  empresaCodigo: string;
  usuario: string;
  pin: string;
  nombre: string;
  telefono: string;
  email: string | null;
  dispositivoCodigo: string;
  negocio: { nombre: string; direccion: string; colonia: string; codigoPostal: string | null; ubicacion: Coordenadas };
}

// ───────── Pedir más ─────────
export interface PedidoNegocio extends Omit<Pedido, 'lineas'> {
  lineas: { productoId: Id; nombre: string; sku: string; cantidad: number; precioUnitarioCentavos: Centavos }[];
  totalCentavos: Centavos;
  programadoEn: { rutaCodigo: string; fecha: FechaDia } | null;
}

export interface CatalogoNegocio {
  puedePedir: boolean;
  motivo: string | null;
  productos: Producto[];
  pedidos: PedidoNegocio[];
}

export interface NuevoPedidoNegocio {
  fechaDeseada: FechaDia;
  nota: string | null;
  lineas: { productoId: Id; cantidad: number }[];
}

// ───────── Carta Porte (simulación) y SICT ─────────
export type Vigencia = 'VIGENTE' | 'POR_VENCER' | 'VENCIDA' | 'SIN_DATO';

export interface UbicacionCP {
  TipoUbicacion: 'Origen' | 'Destino';
  IDUbicacion: string;
  RFCRemitenteDestinatario: string;
  NombreRemitenteDestinatario: string;
  FechaHoraSalidaLlegada: string;
  DistanciaRecorrida?: string;
  Domicilio: { Calle: string; Colonia?: string; Estado: string; Pais: string; CodigoPostal: string };
  Coordenadas: Coordenadas | null;
}

export interface DocumentoCartaPorte {
  Version: string;
  Simulacion: boolean;
  TipoDeComprobante: string;
  Emisor: { Rfc: string; Nombre: string; RegimenFiscal: string };
  Receptor: { Rfc: string; Nombre: string; UsoCFDI: string };
  CartaPorte: {
    IdCCP?: string;
    TranspInternac: string;
    TotalDistRec: string;
    Ubicaciones: UbicacionCP[];
    Mercancias: {
      PesoBrutoTotal: number;
      UnidadPeso: string;
      NumTotalMercancias: number;
      Mercancia: { BienesTransp: string; Descripcion: string; Cantidad: number; ClaveUnidad: string; PesoEnKg: number; CantidadTransporta: { Cantidad: number; IDOrigen: string; IDDestino: string }[] }[];
      Autotransporte: {
        PermSCT: string;
        NumPermisoSCT: string;
        IdentificacionVehicular: { ConfigVehicular: string; PesoBrutoVehicular: number | null; PlacaVM: string; AnioModeloVM: number | null };
        Seguros: { AseguraRespCivil: string; PolizaRespCivil: string };
      };
    };
    FiguraTransporte: { TipoFigura: string; RFCFigura: string; NumLicencia: string; NombreFigura: string }[];
  };
}

export interface CartaPorteRespuesta {
  ruta: { id: Id; codigo: string; fecha: FechaDia; estado: EstadoRuta };
  documento: DocumentoCartaPorte;
  faltantes: string[];
  sict: {
    unidad: {
      nombre: string;
      placa: string;
      permisoSict: string | null;
      numPermisoSict: string | null;
      configVehicular: string | null;
      pesoBrutoVehicularTon: number | null;
      anioModelo: number | null;
      aseguradora: string | null;
      poliza: string | null;
      polizaVigencia: FechaDia | null;
      estadoPoliza: Vigencia;
    } | null;
    operador: { nombre: string; rfc: string | null; licenciaNumero: string | null; licenciaTipo: string | null; licenciaVigencia: FechaDia | null; estadoLicencia: Vigencia };
  };
  emitida: { idCcp: string; folioSimulado: string; emitidaEn: FechaISO; emitidaPor: string; documento: DocumentoCartaPorte } | null;
  nota: string;
}
