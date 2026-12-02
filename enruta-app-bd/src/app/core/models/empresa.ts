import { Centavos, Coordenadas, Id } from './comunes';

export interface Empresa {
  id: Id;
  codigo: string;
  nombre: string;
  /** Zona operativa que se muestra en la torre de control (ej. "Centro Veracruz"). */
  zona: string;
  /** Zona horaria IANA usada para "rutas del día" (ej. "America/Mexico_City"). */
  zonaHoraria: string;
  /** Datos fiscales (Carta Porte simulada). */
  rfc: string | null;
  razonSocial: string | null;
  regimenFiscal: string | null;
  codigoPostal: string | null;
}

export interface ModuloEmpresa {
  id: Id;
  clave: 'PREVENTA' | 'AUTOVENTA' | 'COMODATO' | string;
  nombre: string;
  descripcion: string;
  activo: boolean;
}

export interface CampoEntrega {
  id: Id;
  clave: 'FIRMA' | 'FOTO' | 'TEMPERATURA' | string;
  etiqueta: string;
  obligatorio: boolean;
  orden: number;
}

export interface ConfiguracionEmpresa {
  empresaId: Id;
  toleranciaEfectivoCentavos: Centavos;
  maxFotosEntrega: number;
  radioGeocercaMetros: number;
  /** Bodega: origen de las rutas (optimizador) y de la Carta Porte. */
  bodega: Coordenadas | null;
  bodegaDireccion: string | null;
  bodegaCodigoPostal: string | null;
  /** "HH:mm" */
  horaSalida: string;
  minutosServicio: number;
  modulos: ModuloEmpresa[];
  camposEntrega: CampoEntrega[];
}
