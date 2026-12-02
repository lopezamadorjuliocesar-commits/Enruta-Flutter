// backend/src/lib/mapeos.ts
// Conversión de filas Prisma → DTOs de la API (contrato en src/app/core/models del frontend).
// Regla: importes en centavos enteros, fechas ISO, días "YYYY-MM-DD", coordenadas {lat,lng}.
import type {
  Alerta,
  Archivo,
  CampoEntrega,
  CargaLinea,
  CatalogoMotivo,
  Cliente,
  Cobro,
  ConfiguracionEmpresa,
  Corte,
  Documento,
  Empresa,
  Entrega,
  EntregaLinea,
  Incidencia,
  ModuloEmpresa,
  NoEntrega,
  PagoAplicacion,
  Parada,
  Pedido,
  PedidoLinea,
  PosicionGps,
  Producto,
  Ruta,
  Unidad,
  Usuario,
} from '@prisma/client';
import { aCentavos } from './dinero';
import { dateADia } from './fechas';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const coords = (lat: number | null, lng: number | null) => (lat !== null && lng !== null ? { lat, lng } : null);

export const mapEmpresa = (e: Empresa) => ({
  id: e.id,
  codigo: e.codigo,
  nombre: e.nombre,
  zona: e.zona,
  zonaHoraria: e.zonaHoraria,
  rfc: e.rfc,
  razonSocial: e.razonSocial,
  regimenFiscal: e.regimenFiscal,
  codigoPostal: e.codigoPostal,
});

export const mapUsuario = (u: Usuario) => ({
  id: u.id,
  empresaId: u.empresaId,
  usuario: u.usuario,
  nombre: u.nombre,
  rol: u.rol,
  clienteId: u.clienteId,
});

export const mapConfiguracion = (c: ConfiguracionEmpresa, modulos: ModuloEmpresa[], campos: CampoEntrega[]) => ({
  empresaId: c.empresaId,
  toleranciaEfectivoCentavos: aCentavos(c.toleranciaEfectivo),
  maxFotosEntrega: c.maxFotosEntrega,
  radioGeocercaMetros: c.radioGeocercaMetros,
  bodega: c.bodegaLat !== null && c.bodegaLng !== null ? { lat: c.bodegaLat, lng: c.bodegaLng } : null,
  bodegaDireccion: c.bodegaDireccion,
  bodegaCodigoPostal: c.bodegaCodigoPostal,
  horaSalida: c.horaSalida,
  minutosServicio: c.minutosServicio,
  modulos: modulos.map((m) => ({ id: m.id, clave: m.clave, nombre: m.nombre, descripcion: m.descripcion, activo: m.activo })),
  camposEntrega: [...campos]
    .sort((a, b) => a.orden - b.orden)
    .map((f) => ({ id: f.id, clave: f.clave, etiqueta: f.etiqueta, obligatorio: f.obligatorio, orden: f.orden })),
});

export const mapProducto = (p: Producto) => ({
  id: p.id,
  empresaId: p.empresaId,
  sku: p.sku,
  nombre: p.nombre,
  precioCajaCentavos: aCentavos(p.precioCaja),
  claveProdServSat: p.claveProdServSat,
  claveUnidadSat: p.claveUnidadSat,
  pesoKgCaja: p.pesoKgCaja,
});

export const mapUnidad = (u: Unidad) => ({
  id: u.id,
  empresaId: u.empresaId,
  nombre: u.nombre,
  placa: u.placa,
  kilometraje: u.kilometraje,
  permisoSict: u.permisoSict,
  numPermisoSict: u.numPermisoSict,
  configVehicular: u.configVehicular,
  pesoBrutoVehicularTon: u.pesoBrutoVehicularTon,
  anioModelo: u.anioModelo,
  aseguradoraRespCivil: u.aseguradoraRespCivil,
  polizaRespCivil: u.polizaRespCivil,
  polizaVigencia: dateADia(u.polizaVigencia),
});

export const mapMotivo = (m: CatalogoMotivo) => ({
  id: m.id,
  empresaId: m.empresaId,
  tipo: m.tipo,
  clave: m.clave,
  descripcion: m.descripcion,
  orden: m.orden,
});

export const mapCliente = (c: Cliente) => ({
  id: c.id,
  empresaId: c.empresaId,
  codigo: c.codigo,
  nombre: c.nombre,
  direccion: c.direccion,
  colonia: c.colonia,
  ubicacion: { lat: c.lat, lng: c.lng },
  canal: c.canal,
  diasVisita: c.diasVisita,
  horaCierre: c.horaCierre,
  contactoNombre: c.contactoNombre,
  contactoTelefono: c.contactoTelefono,
  limiteCreditoCentavos: aCentavos(c.limiteCredito),
  rfc: c.rfc,
  email: c.email,
  codigoPostal: c.codigoPostal,
  registroPendiente: c.registroPendiente,
});

export const mapClienteResumen = (c: Cliente) => ({
  id: c.id,
  nombre: c.nombre,
  direccion: c.direccion,
  colonia: c.colonia,
  ubicacion: { lat: c.lat, lng: c.lng },
  horaCierre: c.horaCierre,
});

export const mapRuta = (r: Ruta) => ({
  id: r.id,
  empresaId: r.empresaId,
  codigo: r.codigo,
  fecha: dateADia(r.fecha)!,
  estado: r.estado,
  repartidorId: r.repartidorId,
  unidadId: r.unidadId,
  kmInicial: r.kmInicial,
  iniciadaEn: iso(r.iniciadaEn),
  cerradaEn: iso(r.cerradaEn),
});

export const mapCargaLinea = (c: CargaLinea) => ({
  id: c.id,
  rutaId: c.rutaId,
  productoId: c.productoId,
  cargadas: c.cargadas,
  contadas: c.contadas,
  motivoId: c.motivoId,
});

export const mapParada = (p: Parada) => ({
  id: p.id,
  rutaId: p.rutaId,
  clienteId: p.clienteId,
  pedidoId: p.pedidoId,
  secuencia: p.secuencia,
  estado: p.estado,
  etaPlaneada: iso(p.etaPlaneada),
  llegadaEn: iso(p.llegadaEn),
});

export const mapPedidoLinea = (l: PedidoLinea) => ({
  id: l.id,
  pedidoId: l.pedidoId,
  productoId: l.productoId,
  cantidad: l.cantidad,
  precioUnitarioCentavos: aCentavos(l.precioUnitario),
});

export const mapPedidoBase = (p: Pedido) => ({
  id: p.id,
  empresaId: p.empresaId,
  clienteId: p.clienteId,
  folio: p.folio,
  origen: p.origen,
  estado: p.estado,
  fechaCompromiso: dateADia(p.fechaCompromiso)!,
  nota: p.nota,
  creadoEn: p.creadoEn.toISOString(),
});

/** Resumen de un pedido: cajas, SKUs y total. */
export function resumenPedido(lineas: PedidoLinea[]) {
  return {
    cajas: lineas.reduce((s, l) => s + l.cantidad, 0),
    skus: lineas.length,
    totalCentavos: lineas.reduce((s, l) => s + l.cantidad * aCentavos(l.precioUnitario), 0),
  };
}

export const mapArchivo = (a: Archivo) => ({
  id: a.id,
  tipo: a.tipo,
  url: a.ruta,
  mime: a.mime,
  bytes: a.bytes,
  creadoEn: a.creadoEn.toISOString(),
});

export const mapEntregaLinea = (l: EntregaLinea) => ({
  id: l.id,
  entregaId: l.entregaId,
  productoId: l.productoId,
  cantidadPedida: l.cantidadPedida,
  cantidadEntregada: l.cantidadEntregada,
  precioUnitarioCentavos: aCentavos(l.precioUnitario),
  motivoFaltanteId: l.motivoFaltanteId,
});

export const mapEntrega = (e: Entrega & { lineas: EntregaLinea[]; archivos: Archivo[] }) => ({
  id: e.id,
  empresaId: e.empresaId,
  paradaId: e.paradaId,
  folio: e.folio,
  estado: e.estado,
  totalCentavos: aCentavos(e.total),
  receptorNombre: e.receptorNombre,
  ubicacion: coords(e.lat, e.lng),
  precisionMetros: e.precisionMetros,
  distanciaClienteMetros: e.distanciaClienteMetros,
  registradaEn: e.registradaEn.toISOString(),
  dispositivoId: e.dispositivoId,
  lineas: e.lineas.map(mapEntregaLinea),
  archivos: e.archivos.map(mapArchivo),
});

export const mapNoEntrega = (n: NoEntrega & { archivos: Archivo[] }) => ({
  id: n.id,
  paradaId: n.paradaId,
  motivoId: n.motivoId,
  comentario: n.comentario,
  reprogramarPara: dateADia(n.reprogramarPara),
  ubicacion: coords(n.lat, n.lng),
  registradaEn: n.registradaEn.toISOString(),
  archivos: n.archivos.map(mapArchivo),
});

export const mapDocumento = (d: Documento) => ({
  id: d.id,
  empresaId: d.empresaId,
  clienteId: d.clienteId,
  entregaId: d.entregaId,
  tipo: d.tipo,
  folio: d.folio,
  fecha: d.fecha.toISOString(),
  vencimiento: dateADia(d.vencimiento),
  importeCentavos: aCentavos(d.importe),
  saldoCentavos: aCentavos(d.saldo),
  estado: d.estado,
  timbrado: { estado: d.timbradoEstado, uuidCfdi: d.uuidCfdi, error: d.timbradoError },
});

export const mapCobro = (c: Cobro & { aplicaciones: PagoAplicacion[] }) => ({
  id: c.id,
  empresaId: c.empresaId,
  clienteId: c.clienteId,
  paradaId: c.paradaId,
  forma: c.forma,
  importeRecibidoCentavos: aCentavos(c.importeRecibido),
  aplicadoCentavos: aCentavos(c.aplicado),
  cambioCentavos: aCentavos(c.cambio),
  registradoEn: c.registradoEn.toISOString(),
  aplicaciones: c.aplicaciones.map((a) => ({
    id: a.id,
    cobroId: a.cobroId,
    documentoId: a.documentoId,
    importeCentavos: aCentavos(a.importe),
  })),
});

export const mapCorte = (c: Corte) => ({
  id: c.id,
  rutaId: c.rutaId,
  paradasTotales: c.paradasTotales,
  paradasResueltas: c.paradasResueltas,
  ventaCentavos: aCentavos(c.venta),
  cajasCargadas: c.cajasCargadas,
  cajasVendidas: c.cajasVendidas,
  cajasDevueltas: c.cajasDevueltas,
  efectivoSistemaCentavos: aCentavos(c.efectivoSistema),
  efectivoDeclaradoCentavos: aCentavos(c.efectivoDeclarado),
  diferenciaCentavos: aCentavos(c.diferencia),
  toleranciaCentavos: aCentavos(c.tolerancia),
  justificacion: c.justificacion,
  estado: c.estado,
  registradoEn: c.registradoEn.toISOString(),
  resueltoEn: iso(c.resueltoEn),
  resueltoPorId: c.resueltoPorId,
  comentarioRevision: c.comentarioRevision,
});

export const mapIncidencia = (i: Incidencia & { archivos: Archivo[] }) => ({
  id: i.id,
  empresaId: i.empresaId,
  entregaId: i.entregaId,
  clienteId: i.clienteId,
  motivoId: i.motivoId,
  productoId: i.productoId,
  cantidad: i.cantidad,
  comentario: i.comentario,
  estado: i.estado,
  respuesta: i.respuesta,
  creadaEn: i.creadaEn.toISOString(),
  archivos: i.archivos.map(mapArchivo),
});

export const mapAlerta = (a: Alerta) => ({
  id: a.id,
  empresaId: a.empresaId,
  tipo: a.tipo,
  severidad: a.severidad,
  titulo: a.titulo,
  detalle: a.detalle,
  rutaId: a.rutaId,
  corteId: a.corteId,
  requiereAprobacion: a.requiereAprobacion,
  estado: a.estado,
  creadaEn: a.creadaEn.toISOString(),
  resueltaEn: iso(a.resueltaEn),
});

export const mapPosicion = (p: PosicionGps) => ({
  id: p.id,
  empresaId: p.empresaId,
  usuarioId: p.usuarioId,
  rutaId: p.rutaId,
  unidadId: p.unidadId,
  ubicacion: { lat: p.lat, lng: p.lng },
  precisionMetros: p.precisionMetros,
  registradaEn: p.registradaEn.toISOString(),
});

/** Perfil personal (Mi cuenta). */
export const mapPerfil = (u: Usuario) => ({
  id: u.id,
  usuario: u.usuario,
  nombre: u.nombre,
  rol: u.rol,
  email: u.email,
  telefono: u.telefono,
  rfc: u.rfc,
  curp: u.curp,
  domicilio: u.domicilio,
  licenciaNumero: u.licenciaNumero,
  licenciaTipo: u.licenciaTipo,
  licenciaVigencia: dateADia(u.licenciaVigencia),
});
