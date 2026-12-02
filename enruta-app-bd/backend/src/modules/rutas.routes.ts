// Rutas del día, carga inicial / conteo, inicio de jornada y corte (liquidación).
//   GET  /rutas/hoy
//   PUT  /rutas/:id/carga        (guardar conteo parcial)
//   POST /rutas/:id/iniciar      (conteo completo + unidad + km → EN_CURSO)
//   GET  /rutas/:id/corte        (resumen calculado por el sistema)
//   POST /rutas/:id/corte        (efectivo declarado + devoluciones → CERRADA)
import { Router, type Request } from 'express';
import { z } from 'zod';
import { aCentavos, deCentavos } from '../lib/dinero';
import { conflicto, invalido, noEncontrado, prohibido } from '../lib/errores';
import { diaADate, hoyEn } from '../lib/fechas';
import {
  mapCargaLinea,
  mapClienteResumen,
  mapCorte,
  mapParada,
  mapProducto,
  mapRuta,
  mapUnidad,
  resumenPedido,
} from '../lib/mapeos';
import { prisma, type Tx } from '../lib/prisma';
import { requerirRol, sesion } from '../middleware/auth';
import { idempotencia } from '../middleware/idempotencia';
import { crearAlerta } from '../services/alertas';
import { saldosPorCliente } from '../services/cuentas';

export const rutasRouter = Router();

/** Carga una ruta de la empresa; un repartidor sólo puede ver la suya. */
export async function rutaAccesible(req: Request, rutaId: string) {
  const s = sesion(req);
  const ruta = await prisma.ruta.findFirst({ where: { id: rutaId, empresaId: s.empresaId } });
  if (!ruta) throw noEncontrado('Ruta');
  if (s.rol === 'REPARTIDOR' && ruta.repartidorId !== s.usuarioId) throw prohibido('La ruta pertenece a otro repartidor');
  if (s.rol === 'NEGOCIO') throw prohibido();
  return ruta;
}

// ───────── GET /rutas/hoy ─────────
rutasRouter.get('/rutas/hoy', requerirRol('REPARTIDOR'), async (req, res) => {
  const s = sesion(req);
  const hoy = hoyEn(s.zonaHoraria);
  const ruta = await prisma.ruta.findFirst({
    where: { empresaId: s.empresaId, repartidorId: s.usuarioId, fecha: diaADate(hoy) },
    include: {
      repartidor: { select: { id: true, nombre: true } },
      unidad: true,
      carga: { include: { producto: true }, orderBy: { producto: { sku: 'asc' } } },
      paradas: {
        orderBy: { secuencia: 'asc' },
        include: {
          cliente: true,
          pedido: { include: { lineas: true } },
          entrega: { select: { folio: true, registradaEn: true, estado: true, total: true } },
          noEntrega: { include: { motivo: true } },
          cobros: { select: { forma: true, registradoEn: true }, orderBy: { registradoEn: 'asc' }, take: 1 },
        },
      },
    },
  });
  if (!ruta) throw noEncontrado(`Ruta de hoy (${hoy})`);

  const saldos = await saldosPorCliente(prisma, s.empresaId, [...new Set(ruta.paradas.map((p) => p.clienteId))]);

  res.json({
    ruta: mapRuta(ruta),
    repartidor: ruta.repartidor,
    unidad: ruta.unidad ? mapUnidad(ruta.unidad) : null,
    carga: ruta.carga.map((c) => ({ ...mapCargaLinea(c), producto: mapProducto(c.producto) })),
    paradas: ruta.paradas.map((p) => ({
      ...mapParada(p),
      cliente: mapClienteResumen(p.cliente),
      pedido: p.pedido ? resumenPedido(p.pedido.lineas) : null,
      saldoClienteCentavos: saldos.get(p.clienteId) ?? 0,
      entrega: p.entrega
        ? {
            folio: p.entrega.folio,
            registradaEn: p.entrega.registradaEn.toISOString(),
            estado: p.entrega.estado,
            totalCentavos: aCentavos(p.entrega.total),
            formaCobro: p.cobros[0]?.forma ?? null,
          }
        : null,
      noEntrega: p.noEntrega
        ? {
            motivo: p.noEntrega.motivo.descripcion,
            reprogramarPara: p.noEntrega.reprogramarPara?.toISOString().slice(0, 10) ?? null,
          }
        : null,
    })),
    ventaCentavos: ruta.paradas.reduce((s2, p) => s2 + (p.entrega ? aCentavos(p.entrega.total) : 0), 0),
  });
});

// ───────── Conteo de carga ─────────
const conteoSchema = z.array(
  z.object({
    productoId: z.string().min(1),
    contadas: z.number().int().min(0).max(100_000),
    motivoId: z.string().min(1).nullable(),
  }),
);

async function aplicarConteo(tx: Tx, empresaId: string, rutaId: string, conteo: z.infer<typeof conteoSchema>, exigirCompleto: boolean) {
  const lineas = await tx.cargaLinea.findMany({ where: { rutaId } });
  const porProducto = new Map(lineas.map((l) => [l.productoId, l]));
  const motivosValidos = new Set(
    (await tx.catalogoMotivo.findMany({ where: { empresaId, tipo: 'DIFERENCIA_PRODUCTO', activo: true }, select: { id: true } })).map((m) => m.id),
  );

  for (const c of conteo) {
    const linea = porProducto.get(c.productoId);
    if (!linea) throw invalido('PRODUCTO_NO_CARGADO', `El producto ${c.productoId} no está en la carga de la ruta`);
    if (c.contadas !== linea.cargadas && exigirCompleto && !c.motivoId) {
      throw invalido('FALTA_MOTIVO_DIFERENCIA', 'Toda diferencia de carga exige un motivo', { productoId: c.productoId });
    }
    if (c.motivoId && !motivosValidos.has(c.motivoId)) throw invalido('MOTIVO_INVALIDO', 'Motivo de diferencia inválido');
    await tx.cargaLinea.update({
      where: { id: linea.id },
      data: { contadas: c.contadas, motivoId: c.contadas === linea.cargadas ? null : c.motivoId },
    });
  }

  if (exigirCompleto) {
    const contados = new Set(conteo.map((c) => c.productoId));
    const faltan = lineas.filter((l) => !contados.has(l.productoId) && l.contadas === null);
    if (faltan.length) throw invalido('CONTEO_INCOMPLETO', 'Faltan productos por contar', { productoIds: faltan.map((f) => f.productoId) });
  }
}

rutasRouter.put('/rutas/:id/carga', requerirRol('REPARTIDOR'), idempotencia, async (req, res) => {
  const ruta = await rutaAccesible(req, req.params['id'] as string);
  if (ruta.estado !== 'PLANEADA') throw conflicto('RUTA_YA_INICIADA', 'La carga sólo se puede ajustar antes de iniciar la ruta');
  const conteo = conteoSchema.parse(req.body?.conteo);
  await prisma.$transaction((tx) => aplicarConteo(tx, ruta.empresaId, ruta.id, conteo, false));
  const carga = await prisma.cargaLinea.findMany({ where: { rutaId: ruta.id }, include: { producto: true } });
  res.json({ carga: carga.map((c) => ({ ...mapCargaLinea(c), producto: mapProducto(c.producto) })) });
});

const iniciarSchema = z.object({
  unidadId: z.string().min(1),
  kmInicial: z.number().int().min(0).max(5_000_000),
  conteo: conteoSchema,
});

rutasRouter.post('/rutas/:id/iniciar', requerirRol('REPARTIDOR'), idempotencia, async (req, res) => {
  const ruta = await rutaAccesible(req, req.params['id'] as string);
  if (ruta.estado !== 'PLANEADA') throw conflicto('RUTA_YA_INICIADA', 'La ruta ya fue iniciada');
  const body = iniciarSchema.parse(req.body);

  const actualizada = await prisma.$transaction(async (tx) => {
    const unidad = await tx.unidad.findFirst({ where: { id: body.unidadId, empresaId: ruta.empresaId, activo: true } });
    if (!unidad) throw invalido('UNIDAD_INVALIDA', 'La unidad no existe');
    if (body.kmInicial < unidad.kilometraje) {
      throw invalido('KM_MENOR_AL_ULTIMO', `El kilometraje inicial no puede ser menor al último registrado (${unidad.kilometraje} km)`);
    }
    await aplicarConteo(tx, ruta.empresaId, ruta.id, body.conteo, true);
    await tx.unidad.update({ where: { id: unidad.id }, data: { kilometraje: body.kmInicial } });
    return tx.ruta.update({
      where: { id: ruta.id },
      data: { estado: 'EN_CURSO', unidadId: unidad.id, kmInicial: body.kmInicial, iniciadaEn: new Date() },
    });
  });
  res.status(200).json({ ruta: mapRuta(actualizada) });
});

// ───────── Corte / liquidación ─────────
async function calcularCorte(tx: Tx, rutaId: string) {
  const ruta = await tx.ruta.findUniqueOrThrow({
    where: { id: rutaId },
    include: {
      repartidor: { select: { id: true, nombre: true } },
      carga: true,
      paradas: { include: { entrega: { include: { lineas: true } } } },
    },
  });
  const config = await tx.configuracionEmpresa.upsert({ where: { empresaId: ruta.empresaId }, create: { empresaId: ruta.empresaId }, update: {} });
  const efectivo = await tx.cobro.aggregate({
    where: { parada: { rutaId }, forma: 'EFECTIVO' },
    _sum: { aplicado: true },
  });
  const entregas = ruta.paradas.flatMap((p) => (p.entrega ? [p.entrega] : []));
  return {
    ruta,
    paradasTotales: ruta.paradas.length,
    paradasResueltas: ruta.paradas.filter((p) => p.estado !== 'PENDIENTE').length,
    ventaCentavos: entregas.reduce((s, e) => s + aCentavos(e.total), 0),
    cajasCargadas: ruta.carga.reduce((s, c) => s + (c.contadas ?? c.cargadas), 0),
    cajasVendidas: entregas.reduce((s, e) => s + e.lineas.reduce((s2, l) => s2 + l.cantidadEntregada, 0), 0),
    efectivoSistemaCentavos: aCentavos(efectivo._sum.aplicado),
    toleranciaCentavos: aCentavos(config.toleranciaEfectivo),
  };
}

rutasRouter.get('/rutas/:id/corte', requerirRol('REPARTIDOR', 'SUPERVISOR', 'ADMIN'), async (req, res) => {
  const ruta = await rutaAccesible(req, req.params['id'] as string);
  const c = await calcularCorte(prisma, ruta.id);
  const corte = await prisma.corte.findUnique({ where: { rutaId: ruta.id } });
  res.json({
    ruta: mapRuta(c.ruta),
    repartidor: c.ruta.repartidor,
    paradasTotales: c.paradasTotales,
    paradasResueltas: c.paradasResueltas,
    ventaCentavos: c.ventaCentavos,
    cajasCargadas: c.cajasCargadas,
    cajasVendidas: c.cajasVendidas,
    efectivoSistemaCentavos: c.efectivoSistemaCentavos,
    toleranciaCentavos: c.toleranciaCentavos,
    corte: corte ? mapCorte(corte) : null,
  });
});

const corteSchema = z.object({
  efectivoDeclaradoCentavos: z.number().int().min(0),
  cajasDevueltas: z.number().int().min(0),
  justificacion: z.string().trim().max(2000).nullable(),
});

rutasRouter.post('/rutas/:id/corte', requerirRol('REPARTIDOR'), idempotencia, async (req, res) => {
  const ruta = await rutaAccesible(req, req.params['id'] as string);
  if (ruta.estado !== 'EN_CURSO') throw conflicto('RUTA_NO_EN_CURSO', 'Sólo se puede liquidar una ruta en curso');
  const body = corteSchema.parse(req.body);

  const { corte, alertaData } = await prisma.$transaction(async (tx) => {
    const c = await calcularCorte(tx, ruta.id);
    if (body.cajasDevueltas > c.cajasCargadas - c.cajasVendidas) {
      throw invalido('DEVOLUCION_EXCEDE', 'Las cajas devueltas no pueden superar las cajas sin vender');
    }
    const diferencia = c.efectivoSistemaCentavos - body.efectivoDeclaradoCentavos; // >0 = faltante
    const excede = Math.abs(diferencia) > c.toleranciaCentavos;
    if (excede && (!body.justificacion || body.justificacion.length < 10)) {
      throw invalido('JUSTIFICACION_REQUERIDA', 'La diferencia supera la tolerancia: escribe una justificación (mín. 10 caracteres)');
    }
    const corte = await tx.corte.create({
      data: {
        rutaId: ruta.id,
        paradasTotales: c.paradasTotales,
        paradasResueltas: c.paradasResueltas,
        venta: deCentavos(c.ventaCentavos),
        cajasCargadas: c.cajasCargadas,
        cajasVendidas: c.cajasVendidas,
        cajasDevueltas: body.cajasDevueltas,
        efectivoSistema: deCentavos(c.efectivoSistemaCentavos),
        efectivoDeclarado: deCentavos(body.efectivoDeclaradoCentavos),
        diferencia: deCentavos(diferencia),
        tolerancia: deCentavos(c.toleranciaCentavos),
        justificacion: body.justificacion || null,
        estado: excede ? 'PENDIENTE_APROBACION' : 'CUADRADO',
      },
    });
    await tx.ruta.update({ where: { id: ruta.id }, data: { estado: 'CERRADA', cerradaEn: new Date() } });
    const pesos = (Math.abs(diferencia) / 100).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
    const alertaData = excede
      ? {
          empresaId: ruta.empresaId,
          tipo: 'DIFERENCIA_EFECTIVO' as const,
          severidad: 'ATENCION' as const,
          titulo: 'Diferencia de efectivo',
          detalle: `${ruta.codigo} · ${diferencia > 0 ? 'faltante' : 'sobrante'} de ${pesos} · requiere aprobación`,
          rutaId: ruta.id,
          corteId: corte.id,
          requiereAprobacion: true,
        }
      : null;
    return { corte, alertaData };
  });

  if (alertaData) await crearAlerta(alertaData);
  res.status(201).json(mapCorte(corte));
});
