// Carta Porte 3.1 (SIMULACIÓN escolar) y datos SICT de la ruta.
//   GET  /rutas/:id/carta-porte           — borrador llenado automáticamente + faltantes + SICT + emitida (si existe)
//   POST /rutas/:id/carta-porte/simular   — "emite" (sin timbrar) una instantánea del documento
//
// IMPORTANTE: no se timbra ante el SAT ni se genera un CFDI válido. Los nombres de campo siguen
// el complemento Carta Porte 3.1 (CFDI de tipo traslado, autotransporte) para fines didácticos.
import crypto from 'node:crypto';
import { Router } from 'express';
import type { Prisma, Producto } from '@prisma/client';
import { invalido } from '../lib/errores';
import { dateADia, distanciaMetros, hoyEn, instanteEnZona, sumarDias } from '../lib/fechas';
import { prisma } from '../lib/prisma';
import { requerirRol, sesion } from '../middleware/auth';
import { rutaAccesible } from './rutas.routes';

export const cartaPorteRouter = Router();

/** RFC genérico para receptores sin RFC registrado (público en general). */
const RFC_GENERICO = 'XAXX010101000';
/** Factor para estimar distancia por calle a partir de la distancia en línea recta. */
const FACTOR_VIAL = 1.3;

/** Fecha-hora local sin zona ("YYYY-MM-DDTHH:mm:ss"), como la pide la Carta Porte. */
function fechaHoraLocal(d: Date, zona: string) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const h = new Intl.DateTimeFormat('en-GB', { timeZone: zona, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(d);
  return `${f}T${h}`;
}

type Vigencia = 'VIGENTE' | 'POR_VENCER' | 'VENCIDA' | 'SIN_DATO';
function vigencia(fecha: Date | null, hoy: string): Vigencia {
  if (!fecha) return 'SIN_DATO';
  const f = fecha.toISOString().slice(0, 10);
  if (f < hoy) return 'VENCIDA';
  return f <= sumarDias(hoy, 30) ? 'POR_VENCER' : 'VIGENTE';
}

async function construir(rutaId: string, zonaHoraria: string) {
  const ruta = await prisma.ruta.findUniqueOrThrow({
    where: { id: rutaId },
    include: {
      empresa: { include: { configuracion: true } },
      unidad: true,
      repartidor: true,
      cartaPorte: { include: { emitidaPor: { select: { nombre: true } } } },
      paradas: {
        where: { estado: { not: 'NO_ENTREGADA' } },
        orderBy: { secuencia: 'asc' },
        include: { cliente: true, pedido: { include: { lineas: { include: { producto: true } } } } },
      },
    },
  });
  const e = ruta.empresa;
  const cfg = e.configuracion;
  const u = ruta.unidad;
  const op = ruta.repartidor;
  const hoy = hoyEn(zonaHoraria);
  const fecha = ruta.fecha.toISOString().slice(0, 10);
  const faltantes: string[] = [];
  const falta = (cond: unknown, texto: string) => {
    if (!cond) faltantes.push(texto);
  };

  falta(e.rfc, 'RFC de la empresa (Configuración → Marca)');
  falta(e.razonSocial, 'Razón social de la empresa (Configuración → Marca)');
  falta(e.regimenFiscal, 'Régimen fiscal de la empresa (Configuración → Marca)');
  falta(cfg?.bodegaLat != null && cfg?.bodegaLng != null, 'Ubicación de la bodega (Configuración → Reglas)');
  falta(cfg?.bodegaCodigoPostal, 'Código postal de la bodega (Configuración → Reglas)');
  falta(u, 'Unidad asignada a la ruta');
  if (u) {
    falta(u.permisoSict, `Permiso SICT de la unidad ${u.placa} (Catálogo → Unidades)`);
    falta(u.numPermisoSict, `Número de permiso SICT de ${u.placa}`);
    falta(u.configVehicular, `Configuración vehicular de ${u.placa}`);
    falta(u.anioModelo, `Año modelo de ${u.placa}`);
    falta(u.aseguradoraRespCivil && u.polizaRespCivil, `Seguro de responsabilidad civil de ${u.placa}`);
  }
  falta(op.rfc, 'RFC del operador (Mi cuenta)');
  falta(op.licenciaNumero, 'Número de licencia del operador (Mi cuenta)');
  falta(ruta.paradas.length, 'La ruta no tiene destinos con mercancía');

  // ── Ubicaciones ──
  const salida = ruta.iniciadaEn ?? instanteEnZona(fecha, cfg?.horaSalida ?? '08:00', zonaHoraria);
  const origen = cfg?.bodegaLat != null && cfg?.bodegaLng != null ? { lat: cfg.bodegaLat, lng: cfg.bodegaLng } : null;
  let anterior = origen;
  let acumuladoMin = 0;
  let totalKm = 0;
  const destinos = ruta.paradas.map((p, i) => {
    const punto = { lat: p.cliente.lat, lng: p.cliente.lng };
    const km = anterior ? Math.round((distanciaMetros(anterior, punto) * FACTOR_VIAL) / 10) / 100 : 0;
    anterior = punto;
    totalKm += km;
    acumuladoMin += (km / 22) * 60 + (cfg?.minutosServicio ?? 10);
    const llegada = p.etaPlaneada ?? new Date(salida.getTime() + acumuladoMin * 60_000);
    falta(p.cliente.codigoPostal, `Código postal de ${p.cliente.nombre} (Clientes)`);
    return {
      TipoUbicacion: 'Destino',
      IDUbicacion: `DE${String(i + 1).padStart(6, '0')}`,
      RFCRemitenteDestinatario: p.cliente.rfc ?? RFC_GENERICO,
      NombreRemitenteDestinatario: p.cliente.nombre,
      FechaHoraSalidaLlegada: fechaHoraLocal(llegada, zonaHoraria),
      DistanciaRecorrida: km.toFixed(2),
      Domicilio: { Calle: p.cliente.direccion, Colonia: p.cliente.colonia, Estado: 'VER', Pais: 'MEX', CodigoPostal: p.cliente.codigoPostal ?? '' },
      Coordenadas: punto,
    };
  });

  // ── Mercancías ──
  const porProducto = new Map<string, { p: Producto; cantidad: number; destinos: { cantidad: number; idDestino: string }[] }>();
  ruta.paradas.forEach((parada, i) => {
    for (const l of parada.pedido?.lineas ?? []) {
      const reg = porProducto.get(l.productoId) ?? { p: l.producto, cantidad: 0, destinos: [] };
      reg.cantidad += l.cantidad;
      reg.destinos.push({ cantidad: l.cantidad, idDestino: `DE${String(i + 1).padStart(6, '0')}` });
      porProducto.set(l.productoId, reg);
    }
  });
  const mercancias = [...porProducto.values()].map((m) => {
    falta(m.p.claveProdServSat, `Clave SAT del producto ${m.p.sku} (Catálogo → Productos)`);
    falta(m.p.pesoKgCaja > 0, `Peso por caja del producto ${m.p.sku}`);
    return {
      BienesTransp: m.p.claveProdServSat ?? '',
      Descripcion: m.p.nombre,
      Cantidad: m.cantidad,
      ClaveUnidad: m.p.claveUnidadSat,
      PesoEnKg: Math.round(m.cantidad * m.p.pesoKgCaja * 100) / 100,
      CantidadTransporta: m.destinos.map((d) => ({ Cantidad: d.cantidad, IDOrigen: 'OR000001', IDDestino: d.idDestino })),
    };
  });

  const documento = {
    Version: '3.1',
    Simulacion: true,
    TipoDeComprobante: 'T',
    Emisor: { Rfc: e.rfc ?? '', Nombre: e.razonSocial ?? e.nombre, RegimenFiscal: e.regimenFiscal ?? '' },
    Receptor: { Rfc: e.rfc ?? '', Nombre: e.razonSocial ?? e.nombre, UsoCFDI: 'S01' },
    CartaPorte: {
      TranspInternac: 'No',
      TotalDistRec: totalKm.toFixed(2),
      Ubicaciones: [
        {
          TipoUbicacion: 'Origen',
          IDUbicacion: 'OR000001',
          RFCRemitenteDestinatario: e.rfc ?? '',
          NombreRemitenteDestinatario: e.razonSocial ?? e.nombre,
          FechaHoraSalidaLlegada: fechaHoraLocal(salida, zonaHoraria),
          Domicilio: { Calle: cfg?.bodegaDireccion ?? '', Estado: 'VER', Pais: 'MEX', CodigoPostal: cfg?.bodegaCodigoPostal ?? '' },
          Coordenadas: origen,
        },
        ...destinos,
      ],
      Mercancias: {
        PesoBrutoTotal: Math.round(mercancias.reduce((a, m) => a + m.PesoEnKg, 0) * 100) / 100,
        UnidadPeso: 'KGM',
        NumTotalMercancias: mercancias.length,
        Mercancia: mercancias,
        Autotransporte: {
          PermSCT: u?.permisoSict ?? '',
          NumPermisoSCT: u?.numPermisoSict ?? '',
          IdentificacionVehicular: {
            ConfigVehicular: u?.configVehicular ?? '',
            PesoBrutoVehicular: u?.pesoBrutoVehicularTon ?? null,
            PlacaVM: (u?.placa ?? '').replace(/-/g, ''),
            AnioModeloVM: u?.anioModelo ?? null,
          },
          Seguros: { AseguraRespCivil: u?.aseguradoraRespCivil ?? '', PolizaRespCivil: u?.polizaRespCivil ?? '' },
        },
      },
      FiguraTransporte: [{ TipoFigura: '01', RFCFigura: op.rfc ?? '', NumLicencia: op.licenciaNumero ?? '', NombreFigura: op.nombre }],
    },
  };

  const sict = {
    unidad: u
      ? {
          nombre: u.nombre,
          placa: u.placa,
          permisoSict: u.permisoSict,
          numPermisoSict: u.numPermisoSict,
          configVehicular: u.configVehicular,
          pesoBrutoVehicularTon: u.pesoBrutoVehicularTon,
          anioModelo: u.anioModelo,
          aseguradora: u.aseguradoraRespCivil,
          poliza: u.polizaRespCivil,
          polizaVigencia: dateADia(u.polizaVigencia),
          estadoPoliza: vigencia(u.polizaVigencia, hoy),
        }
      : null,
    operador: {
      nombre: op.nombre,
      rfc: op.rfc,
      licenciaNumero: op.licenciaNumero,
      licenciaTipo: op.licenciaTipo,
      licenciaVigencia: dateADia(op.licenciaVigencia),
      estadoLicencia: vigencia(op.licenciaVigencia, hoy),
    },
  };

  return {
    ruta: { id: ruta.id, codigo: ruta.codigo, fecha, estado: ruta.estado },
    documento,
    faltantes: [...new Set(faltantes)],
    sict,
    emitida: ruta.cartaPorte
      ? {
          idCcp: ruta.cartaPorte.idCcp,
          folioSimulado: ruta.cartaPorte.folioSimulado,
          emitidaEn: ruta.cartaPorte.emitidaEn.toISOString(),
          emitidaPor: ruta.cartaPorte.emitidaPor.nombre,
          documento: ruta.cartaPorte.datos,
        }
      : null,
    nota:
      'Simulación con fines escolares: no se timbra ante el SAT. En la práctica, los traslados locales en vehículos ligeros (menores a un camión C2) ' +
      'suelen poder ampararse con un CFDI sin complemento Carta Porte; el complemento aplica al transitar por tramos federales.',
  };
}

cartaPorteRouter.get('/rutas/:id/carta-porte', requerirRol('REPARTIDOR', 'SUPERVISOR', 'ADMIN'), async (req, res) => {
  const ruta = await rutaAccesible(req, req.params['id'] as string);
  res.json(await construir(ruta.id, sesion(req).zonaHoraria));
});

cartaPorteRouter.post('/rutas/:id/carta-porte/simular', requerirRol('REPARTIDOR', 'ADMIN'), async (req, res) => {
  const s = sesion(req);
  const ruta = await rutaAccesible(req, req.params['id'] as string);
  const datos = await construir(ruta.id, s.zonaHoraria);
  if (datos.faltantes.length) throw invalido('CARTA_PORTE_INCOMPLETA', 'Faltan datos para llenar la Carta Porte', { faltantes: datos.faltantes });

  // IdCCP: 36 caracteres que inician con "CCC" (formato del complemento). Folio fiscal SIMULADO.
  const idCcp = `CCC${crypto.randomUUID().toUpperCase().slice(3)}`;
  const folioSimulado = `SIMULADO-${crypto.randomUUID().toUpperCase()}`;
  const documento = { ...datos.documento, CartaPorte: { ...datos.documento.CartaPorte, IdCCP: idCcp } } as unknown as Prisma.InputJsonValue;
  await prisma.cartaPorte.upsert({
    where: { rutaId: ruta.id },
    create: { empresaId: s.empresaId, rutaId: ruta.id, idCcp, folioSimulado, datos: documento, emitidaPorId: s.usuarioId },
    update: { idCcp, folioSimulado, datos: documento, emitidaPorId: s.usuarioId, emitidaEn: new Date() },
  });
  res.status(201).json(await construir(ruta.id, s.zonaHoraria));
});
