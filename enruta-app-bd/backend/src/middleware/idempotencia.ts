// backend/src/middleware/idempotencia.ts
// Soporte del encabezado "Idempotency-Key" para escrituras (cola offline del frontend).
//  - Misma clave + mismo cuerpo  → se devuelve la respuesta guardada (Idempotent-Replayed: true).
//  - Misma clave + cuerpo distinto → 422 IDEMPOTENCY_KEY_REUTILIZADA.
//  - Petición original aún en proceso → 409 IDEMPOTENCIA_EN_PROCESO (reintentar después).
// Sólo se guardan respuestas 2xx: un error permite reintentar con la misma clave.
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { ApiError, conflicto, invalido } from '../lib/errores';
import { prisma } from '../lib/prisma';
import { sesion } from './auth';

const EN_PROCESO_VENCE_MS = 2 * 60 * 1000;

export async function idempotencia(req: Request, res: Response, next: NextFunction) {
  const clave = req.header('idempotency-key')?.trim();
  if (!clave) return next();
  if (clave.length > 200) throw invalido('IDEMPOTENCY_KEY_INVALIDA', 'Idempotency-Key admite máximo 200 caracteres');

  const s = sesion(req);
  const ruta = req.originalUrl.split('?')[0]!;
  // Multipart (uploads): no se puede leer el cuerpo antes de multer; se usa sólo método + ruta + query.
  const cuerpo = req.is('application/json') ? JSON.stringify(req.body ?? null) : req.originalUrl;
  const hashCuerpo = crypto.createHash('sha256').update(`${req.method} ${ruta}\n${cuerpo}`).digest('hex');
  const id = { empresaId_clave: { empresaId: s.empresaId, clave } };

  const previo = await prisma.idempotencyRecord.findUnique({ where: id });
  if (previo) {
    if (previo.hashCuerpo !== hashCuerpo || previo.usuarioId !== s.usuarioId) {
      throw invalido('IDEMPOTENCY_KEY_REUTILIZADA', 'La Idempotency-Key ya se usó con otra petición');
    }
    if (previo.statusCode !== null) {
      res.setHeader('Idempotent-Replayed', 'true');
      res.status(previo.statusCode).json(previo.respuesta);
      return;
    }
    if (Date.now() - previo.creadoEn.getTime() < EN_PROCESO_VENCE_MS) {
      throw conflicto('IDEMPOTENCIA_EN_PROCESO', 'La operación original aún se está procesando; reintenta en unos segundos');
    }
    await prisma.idempotencyRecord.delete({ where: id }); // registro huérfano: se libera
  }

  try {
    await prisma.idempotencyRecord.create({
      data: { empresaId: s.empresaId, clave, usuarioId: s.usuarioId, metodo: req.method, ruta, hashCuerpo },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw conflicto('IDEMPOTENCIA_EN_PROCESO', 'La operación original aún se está procesando; reintenta en unos segundos');
    }
    throw e;
  }

  const jsonOriginal = res.json.bind(res);
  res.json = (body: unknown) => {
    const exito = res.statusCode >= 200 && res.statusCode < 300;
    const guardar = exito
      ? prisma.idempotencyRecord.update({
          where: id,
          data: { statusCode: res.statusCode, respuesta: (body ?? null) as Prisma.InputJsonValue },
        })
      : prisma.idempotencyRecord.delete({ where: id });
    guardar.catch((e: unknown) => console.error('No se pudo guardar el registro de idempotencia', e));
    return jsonOriginal(body);
  };

  res.on('close', () => {
    // Si la conexión se cerró sin responder JSON, liberar la clave.
    if (!res.headersSent) prisma.idempotencyRecord.delete({ where: id }).catch(() => undefined);
  });

  next();
}

export function exigirIdempotencia(req: Request) {
  if (!req.header('idempotency-key')) throw new ApiError(400, 'FALTA_IDEMPOTENCY_KEY', 'Esta operación requiere Idempotency-Key');
}
