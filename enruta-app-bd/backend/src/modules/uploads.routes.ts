// POST /uploads?tipo=EVIDENCIA|FIRMA|INCIDENCIA  (multipart/form-data, campo "archivos")
// Guarda en backend/uploads/{evidencias|firmas|incidencias}/ y registra cada archivo en PostgreSQL.
// Los archivos se sirven en GET /uploads/<subcarpeta>/<archivo> (ver app.ts).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { TipoArchivo } from '@prisma/client';
import { env } from '../config/env';
import { ApiError } from '../lib/errores';
import { mapArchivo } from '../lib/mapeos';
import { prisma } from '../lib/prisma';
import { sesion } from '../middleware/auth';
import { idempotencia } from '../middleware/idempotencia';

export const uploadsRouter = Router();

export const CARPETAS: Record<TipoArchivo, string> = {
  EVIDENCIA: 'evidencias',
  FIRMA: 'firmas',
  INCIDENCIA: 'incidencias',
};

const EXTENSIONES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'image/heif': '.heif',
};

/** Crea backend/uploads/{evidencias,firmas,incidencias} si no existen. */
export function prepararCarpetasUploads() {
  for (const sub of Object.values(CARPETAS)) fs.mkdirSync(path.join(env.uploadDirAbs, sub), { recursive: true });
}

const tipoSchema = z.enum(['EVIDENCIA', 'FIRMA', 'INCIDENCIA']);

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      const tipo = tipoSchema.safeParse(req.query['tipo']);
      if (!tipo.success) return cb(new ApiError(400, 'TIPO_INVALIDO', 'Parámetro ?tipo= debe ser EVIDENCIA, FIRMA o INCIDENCIA'), '');
      cb(null, path.join(env.uploadDirAbs, CARPETAS[tipo.data]));
    },
    filename: (_req, file, cb) => cb(null, `${crypto.randomUUID()}${EXTENSIONES[file.mimetype] ?? ''}`),
  }),
  limits: { fileSize: env.UPLOAD_MAX_MB * 1024 * 1024, files: 5 },
  fileFilter: (_req, file, cb) => {
    if (EXTENSIONES[file.mimetype]) cb(null, true);
    else cb(new ApiError(415, 'TIPO_ARCHIVO_NO_PERMITIDO', `Formato no permitido: ${file.mimetype}`));
  },
});

uploadsRouter.post('/uploads', idempotencia, upload.array('archivos', 5), async (req, res) => {
  const s = sesion(req);
  const tipo = tipoSchema.parse(req.query['tipo']);
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (!files.length) throw new ApiError(400, 'SIN_ARCHIVOS', 'Envía al menos un archivo en el campo "archivos"');

  try {
    const archivos = await prisma.$transaction(
      files.map((f) =>
        prisma.archivo.create({
          data: {
            empresaId: s.empresaId,
            tipo,
            ruta: `/uploads/${CARPETAS[tipo]}/${f.filename}`,
            mime: f.mimetype,
            bytes: f.size,
            subidoPorId: s.usuarioId,
          },
        }),
      ),
    );
    res.status(201).json({ archivos: archivos.map(mapArchivo) });
  } catch (e) {
    for (const f of files) fs.promises.unlink(f.path).catch(() => undefined);
    throw e;
  }
});
