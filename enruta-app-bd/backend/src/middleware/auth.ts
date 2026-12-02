// backend/src/middleware/auth.ts
// Autenticación por "Authorization: Bearer <token>".
//  - Firebase ID Token (si firebase-admin está configurado).
//  - Token local del backend (JWT) SOLO si DEV_AUTH_BYPASS=true.
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { Rol } from '@prisma/client';
import { env } from '../config/env';
import { ApiError, prohibido } from '../lib/errores';
import { firebaseAuth } from '../lib/firebase-admin';
import { prisma } from '../lib/prisma';
import type { Sesion } from '../lib/tipos';

export const EMISOR_LOCAL = 'enruta-api';

interface ClaimsLocales {
  sub: string;
  empresaId: string;
  rol: Rol;
}

async function identificar(token: string): Promise<{ usuarioId: string; empresaId: string; origen: Sesion['origen'] } | null> {
  if (env.DEV_AUTH_BYPASS) {
    try {
      const c = jwt.verify(token, env.JWT_SECRET, { issuer: EMISOR_LOCAL }) as ClaimsLocales;
      return { usuarioId: c.sub, empresaId: c.empresaId, origen: 'local' };
    } catch {
      /* no es un token local válido: probar Firebase */
    }
  }
  if (firebaseAuth) {
    try {
      const d = await firebaseAuth.verifyIdToken(token);
      const empresaId = typeof d['empresaId'] === 'string' ? d['empresaId'] : null;
      if (!empresaId) return null;
      return { usuarioId: d.uid, empresaId, origen: 'firebase' };
    } catch {
      return null;
    }
  }
  return null;
}

export async function requerirAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.header('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) throw new ApiError(401, 'NO_AUTENTICADO', 'Falta el encabezado Authorization: Bearer <token>');

  const id = await identificar(token);
  if (!id) {
    const pista = env.DEV_AUTH_BYPASS ? '' : ' (DEV_AUTH_BYPASS=false: se requiere un ID Token de Firebase)';
    throw new ApiError(401, 'TOKEN_INVALIDO', `Token inválido o vencido${pista}`);
  }

  const usuario = await prisma.usuario.findFirst({
    where: { id: id.usuarioId, empresaId: id.empresaId, activo: true },
    include: { empresa: { select: { zonaHoraria: true } } },
  });
  if (!usuario) throw new ApiError(401, 'USUARIO_INACTIVO', 'El usuario no existe o está inactivo');

  req.sesion = {
    usuarioId: usuario.id,
    empresaId: usuario.empresaId,
    rol: usuario.rol,
    clienteId: usuario.clienteId,
    nombre: usuario.nombre,
    zonaHoraria: usuario.empresa.zonaHoraria,
    origen: id.origen,
  };
  next();
}

/** Restringe la ruta a ciertos roles. Usar después de requerirAuth. */
export function requerirRol(...roles: Rol[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.sesion || !roles.includes(req.sesion.rol)) throw prohibido(`Requiere rol: ${roles.join(' o ')}`);
    next();
  };
}

/** Obtiene la sesión (lanza 401 si falta). */
export function sesion(req: Request): Sesion {
  if (!req.sesion) throw new ApiError(401, 'NO_AUTENTICADO', 'Sesión requerida');
  return req.sesion;
}
