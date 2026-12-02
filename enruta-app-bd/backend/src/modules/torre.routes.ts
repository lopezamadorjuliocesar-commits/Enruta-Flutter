// Torre de control (SUPERVISOR / ADMIN).
//   GET  /torre/resumen
//   POST /torre/alertas/:id/aprobar     (alertas que requieren aprobación: corte con diferencia)
//   POST /torre/alertas/:id/resolver    (marcar como atendida)
import { Router } from 'express';
import { aCentavos } from '../lib/dinero';
import { conflicto, noEncontrado } from '../lib/errores';
import { diaADate, hoyEn } from '../lib/fechas';
import { mapAlerta, mapPosicion } from '../lib/mapeos';
import { prisma } from '../lib/prisma';
import { requerirRol, sesion } from '../middleware/auth';
import { idempotencia } from '../middleware/idempotencia';
import { replicarAlerta } from '../services/firestore-sync';

export const torreRouter = Router();
torreRouter.use('/torre', requerirRol('SUPERVISOR', 'ADMIN'));

torreRouter.get('/torre/resumen', async (req, res) => {
  const s = sesion(req);
  const hoy = hoyEn(s.zonaHoraria);
  const [empresa, rutas, alertas] = await Promise.all([
    prisma.empresa.findUniqueOrThrow({ where: { id: s.empresaId } }),
    prisma.ruta.findMany({
      where: { empresaId: s.empresaId, fecha: diaADate(hoy) },
      orderBy: { codigo: 'asc' },
      include: {
        repartidor: { select: { id: true, nombre: true } },
        paradas: {
          orderBy: { secuencia: 'asc' },
          include: { cliente: { select: { nombre: true, lat: true, lng: true } }, entrega: { include: { lineas: true } } },
        },
      },
    }),
    prisma.alerta.findMany({ where: { empresaId: s.empresaId, estado: 'ABIERTA' }, orderBy: { creadaEn: 'desc' }, take: 50 }),
  ]);

  const posiciones = await Promise.all(
    rutas.map((r) => prisma.posicionGps.findFirst({ where: { rutaId: r.id }, orderBy: { registradaEn: 'desc' } })),
  );

  const paradas = rutas.flatMap((r) => r.paradas);
  const entregas = paradas.flatMap((p) => (p.entrega ? [p.entrega] : []));
  const lineas = entregas.flatMap((e) => e.lineas);
  const pedidas = lineas.reduce((acc, l) => acc + l.cantidadPedida, 0);
  const faltantes = lineas.reduce((acc, l) => acc + (l.cantidadPedida - l.cantidadEntregada), 0);

  res.json({
    fecha: hoy,
    zona: empresa.zona,
    kpis: {
      rutasActivas: rutas.filter((r) => r.estado === 'EN_CURSO').length,
      rutasTotales: rutas.length,
      avancePct: paradas.length ? Math.round((paradas.filter((p) => p.estado !== 'PENDIENTE').length / paradas.length) * 100) : 0,
      ventaCentavos: entregas.reduce((acc, e) => acc + aCentavos(e.total), 0),
      devolucionPct: pedidas ? Math.round((faltantes / pedidas) * 1000) / 10 : 0,
    },
    rutas: rutas.map((r, i) => ({
      id: r.id,
      codigo: r.codigo,
      estado: r.estado,
      repartidorId: r.repartidor.id,
      repartidorNombre: r.repartidor.nombre,
      paradas: r.paradas.map((p) => ({
        id: p.id,
        secuencia: p.secuencia,
        estado: p.estado,
        clienteNombre: p.cliente.nombre,
        ubicacion: { lat: p.cliente.lat, lng: p.cliente.lng },
      })),
      posicion: posiciones[i] ? mapPosicion(posiciones[i]!) : null,
    })),
    alertas: alertas.map(mapAlerta),
  });
});

async function alertaAbierta(empresaId: string, id: string) {
  const alerta = await prisma.alerta.findFirst({ where: { id, empresaId } });
  if (!alerta) throw noEncontrado('Alerta');
  if (alerta.estado !== 'ABIERTA') throw conflicto('ALERTA_RESUELTA', 'La alerta ya fue resuelta');
  return alerta;
}

torreRouter.post('/torre/alertas/:id/aprobar', idempotencia, async (req, res) => {
  const s = sesion(req);
  const alerta = await alertaAbierta(s.empresaId, req.params['id'] as string);
  if (!alerta.requiereAprobacion) throw conflicto('NO_REQUIERE_APROBACION', 'Esta alerta no requiere aprobación; usa /resolver');
  const ahora = new Date();
  const actualizada = await prisma.$transaction(async (tx) => {
    if (alerta.corteId) {
      await tx.corte.update({ where: { id: alerta.corteId }, data: { estado: 'APROBADO', resueltoEn: ahora, resueltoPorId: s.usuarioId } });
    }
    return tx.alerta.update({ where: { id: alerta.id }, data: { estado: 'RESUELTA', resueltaEn: ahora, resueltaPorId: s.usuarioId } });
  });
  await replicarAlerta(actualizada);
  res.json(mapAlerta(actualizada));
});

torreRouter.post('/torre/alertas/:id/resolver', idempotencia, async (req, res) => {
  const s = sesion(req);
  const alerta = await alertaAbierta(s.empresaId, req.params['id'] as string);
  if (alerta.requiereAprobacion) throw conflicto('REQUIERE_APROBACION', 'Esta alerta se cierra con /aprobar');
  const actualizada = await prisma.alerta.update({
    where: { id: alerta.id },
    data: { estado: 'RESUELTA', resueltaEn: new Date(), resueltaPorId: s.usuarioId },
  });
  await replicarAlerta(actualizada);
  res.json(mapAlerta(actualizada));
});
