// POST /posiciones — telemetría GPS del repartidor (historial en PostgreSQL + última posición en Firestore).
import { Router } from 'express';
import { z } from 'zod';
import { invalido } from '../lib/errores';
import { mapPosicion } from '../lib/mapeos';
import { prisma } from '../lib/prisma';
import { requerirRol, sesion } from '../middleware/auth';
import { replicarPosicion } from '../services/firestore-sync';

export const posicionesRouter = Router();

const posicionSchema = z.object({
  rutaId: z.string().min(1).nullable(),
  ubicacion: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
  precisionMetros: z.number().min(0).nullable(),
  registradaEn: z.string().datetime({ offset: true }),
});

posicionesRouter.post('/posiciones', requerirRol('REPARTIDOR'), async (req, res) => {
  const s = sesion(req);
  const body = posicionSchema.parse(req.body);
  const ruta = body.rutaId
    ? await prisma.ruta.findFirst({ where: { id: body.rutaId, empresaId: s.empresaId, repartidorId: s.usuarioId } })
    : null;
  if (body.rutaId && !ruta) throw invalido('RUTA_INVALIDA', 'La ruta no pertenece al repartidor');

  const posicion = await prisma.posicionGps.create({
    data: {
      empresaId: s.empresaId,
      usuarioId: s.usuarioId,
      rutaId: ruta?.id ?? null,
      unidadId: ruta?.unidadId ?? null,
      lat: body.ubicacion.lat,
      lng: body.ubicacion.lng,
      precisionMetros: body.precisionMetros,
      registradaEn: new Date(body.registradaEn),
    },
  });
  await replicarPosicion(posicion);
  res.status(201).json(mapPosicion(posicion));
});
