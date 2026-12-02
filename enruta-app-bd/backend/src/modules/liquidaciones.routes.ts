// Liquidaciones (SUPERVISOR / ADMIN): revisión de cortes de ruta.
//   GET  /admin/liquidaciones?desde&hasta&estado
//   GET  /admin/liquidaciones/:id
//   POST /admin/liquidaciones/:id/aprobar   { comentario? }
//   POST /admin/liquidaciones/:id/rechazar  { comentario }
import { Router } from 'express';
import { z } from 'zod';
import { aCentavos } from '../lib/dinero';
import { conflicto, noEncontrado } from '../lib/errores';
import { diaADate, hoyEn, sumarDias } from '../lib/fechas';
import { mapCorte, mapRuta } from '../lib/mapeos';
import { prisma } from '../lib/prisma';
import { requerirRol, sesion } from '../middleware/auth';
import { idempotencia } from '../middleware/idempotencia';
import { replicarAlerta } from '../services/firestore-sync';

export const liquidacionesRouter = Router();
const supervision = requerirRol('SUPERVISOR', 'ADMIN');
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const estadoSchema = z.enum(['CUADRADO', 'PENDIENTE_APROBACION', 'APROBADO', 'RECHAZADO']);

liquidacionesRouter.get('/admin/liquidaciones', supervision, async (req, res) => {
  const s = sesion(req);
  const hoy = hoyEn(s.zonaHoraria);
  const desde = dia.optional().parse(req.query['desde']) ?? sumarDias(hoy, -30);
  const hasta = dia.optional().parse(req.query['hasta']) ?? hoy;
  const estado = estadoSchema.optional().parse(req.query['estado'] || undefined);
  const rangoFecha = { gte: diaADate(desde), lte: diaADate(hasta) };

  const [cortes, sinCorte] = await Promise.all([
    prisma.corte.findMany({
      where: { ruta: { empresaId: s.empresaId, fecha: rangoFecha }, ...(estado ? { estado } : {}) },
      include: { ruta: { include: { repartidor: { select: { id: true, nombre: true } } } }, resueltoPor: { select: { nombre: true } } },
      orderBy: [{ ruta: { fecha: 'desc' } }, { registradoEn: 'desc' }],
    }),
    // Rutas de días ya transcurridos (u hoy) que todavía no se liquidan.
    prisma.ruta.findMany({
      where: { empresaId: s.empresaId, fecha: { gte: diaADate(desde), lte: diaADate(hasta < hoy ? hasta : hoy) }, estado: { not: 'CERRADA' } },
      include: { repartidor: { select: { id: true, nombre: true } }, paradas: { select: { estado: true } } },
      orderBy: { fecha: 'desc' },
    }),
  ]);

  const filas = cortes.map((c) => ({
    corte: mapCorte(c),
    ruta: mapRuta(c.ruta),
    repartidor: c.ruta.repartidor,
    resueltoPor: c.resueltoPor?.nombre ?? null,
  }));
  res.json({
    desde,
    hasta,
    totales: {
      cortes: filas.length,
      pendientes: filas.filter((f) => f.corte.estado === 'PENDIENTE_APROBACION').length,
      ventaCentavos: filas.reduce((a, f) => a + f.corte.ventaCentavos, 0),
      efectivoSistemaCentavos: filas.reduce((a, f) => a + f.corte.efectivoSistemaCentavos, 0),
      efectivoDeclaradoCentavos: filas.reduce((a, f) => a + f.corte.efectivoDeclaradoCentavos, 0),
      diferenciaCentavos: filas.reduce((a, f) => a + f.corte.diferenciaCentavos, 0),
    },
    cortes: filas,
    rutasSinCorte: estado
      ? []
      : sinCorte.map((r) => ({
          ruta: mapRuta(r),
          repartidor: r.repartidor,
          paradas: r.paradas.length,
          resueltas: r.paradas.filter((p) => p.estado !== 'PENDIENTE').length,
        })),
  });
});

liquidacionesRouter.get('/admin/liquidaciones/:id', supervision, async (req, res) => {
  const s = sesion(req);
  const corte = await prisma.corte.findFirst({
    where: { id: z.string().min(1).parse(req.params['id']), ruta: { empresaId: s.empresaId } },
    include: {
      resueltoPor: { select: { nombre: true } },
      ruta: {
        include: {
          repartidor: { select: { id: true, nombre: true } },
          unidad: { select: { nombre: true, placa: true } },
          paradas: {
            orderBy: { secuencia: 'asc' },
            include: {
              cliente: { select: { nombre: true } },
              entrega: { include: { lineas: true } },
              noEntrega: { include: { motivo: true } },
              cobros: { orderBy: { registradoEn: 'asc' } },
            },
          },
        },
      },
    },
  });
  if (!corte) throw noEncontrado('Liquidación');
  const r = corte.ruta;
  res.json({
    corte: mapCorte(corte),
    ruta: mapRuta(r),
    repartidor: r.repartidor,
    unidad: r.unidad,
    resueltoPor: corte.resueltoPor?.nombre ?? null,
    paradas: r.paradas.map((p) => ({
      secuencia: p.secuencia,
      cliente: p.cliente.nombre,
      estado: p.estado,
      entrega: p.entrega
        ? {
            folio: p.entrega.folio,
            estado: p.entrega.estado,
            totalCentavos: aCentavos(p.entrega.total),
            registradaEn: p.entrega.registradaEn.toISOString(),
            cajasFaltantes: p.entrega.lineas.reduce((a, l) => a + l.cantidadPedida - l.cantidadEntregada, 0),
          }
        : null,
      noEntrega: p.noEntrega ? { motivo: p.noEntrega.motivo.descripcion } : null,
      cobros: p.cobros.map((c) => ({
        forma: c.forma,
        recibidoCentavos: aCentavos(c.importeRecibido),
        aplicadoCentavos: aCentavos(c.aplicado),
        cambioCentavos: aCentavos(c.cambio),
        registradoEn: c.registradoEn.toISOString(),
      })),
    })),
  });
});

async function resolver(req: Parameters<typeof sesion>[0], estado: 'APROBADO' | 'RECHAZADO', comentario: string | null) {
  const s = sesion(req);
  const corte = await prisma.corte.findFirst({ where: { id: z.string().min(1).parse(req.params['id']), ruta: { empresaId: s.empresaId } } });
  if (!corte) throw noEncontrado('Liquidación');
  if (corte.estado !== 'PENDIENTE_APROBACION') throw conflicto('LIQUIDACION_RESUELTA', 'Sólo se pueden revisar liquidaciones pendientes de aprobación');
  const ahora = new Date();
  const [actualizado] = await prisma.$transaction([
    prisma.corte.update({ where: { id: corte.id }, data: { estado, resueltoEn: ahora, resueltoPorId: s.usuarioId, comentarioRevision: comentario } }),
    prisma.alerta.updateMany({ where: { corteId: corte.id, estado: 'ABIERTA' }, data: { estado: 'RESUELTA', resueltaEn: ahora, resueltaPorId: s.usuarioId } }),
  ]);
  const alertas = await prisma.alerta.findMany({ where: { corteId: corte.id } });
  await Promise.all(alertas.map(replicarAlerta));
  return mapCorte(actualizado);
}

liquidacionesRouter.post('/admin/liquidaciones/:id/aprobar', supervision, idempotencia, async (req, res) => {
  const { comentario } = z.object({ comentario: z.string().trim().max(1000).nullable().optional() }).parse(req.body ?? {});
  res.json(await resolver(req, 'APROBADO', comentario || null));
});

liquidacionesRouter.post('/admin/liquidaciones/:id/rechazar', supervision, idempotencia, async (req, res) => {
  const { comentario } = z.object({ comentario: z.string().trim().min(5, 'Explica el motivo del rechazo (mín. 5 caracteres)').max(1000) }).parse(req.body ?? {});
  res.json(await resolver(req, 'RECHAZADO', comentario));
});
