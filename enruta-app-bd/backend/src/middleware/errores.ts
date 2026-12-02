import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import multer from 'multer';
import { ZodError } from 'zod';
import { ApiError } from '../lib/errores';

export function manejarErrores(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (res.headersSent) return;

  if (err instanceof ApiError) {
    res.status(err.status).json({ error: { codigo: err.codigo, mensaje: err.message, detalles: err.detalles } });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({ error: { codigo: 'VALIDACION', mensaje: 'Datos inválidos', detalles: err.flatten() } });
    return;
  }
  if (err instanceof multer.MulterError) {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    res.status(status).json({ error: { codigo: `ARCHIVO_${err.code}`, mensaje: err.message } });
    return;
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      res.status(409).json({ error: { codigo: 'DUPLICADO', mensaje: 'El registro ya existe', detalles: err.meta } });
      return;
    }
    if (err.code === 'P2025') {
      res.status(404).json({ error: { codigo: 'NO_ENCONTRADO', mensaje: 'Registro no encontrado' } });
      return;
    }
    if (err.code === 'P2034') {
      res.status(409).json({ error: { codigo: 'CONFLICTO_CONCURRENCIA', mensaje: 'Conflicto de concurrencia, reintenta' } });
      return;
    }
  }
  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({ error: { codigo: 'JSON_INVALIDO', mensaje: 'El cuerpo no es JSON válido' } });
    return;
  }

  console.error(err);
  res.status(500).json({ error: { codigo: 'ERROR_INTERNO', mensaje: 'Error interno del servidor' } });
}
