// POST /auth/login  ·  GET /auth/yo
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env';
import type { Empresa, Usuario } from '@prisma/client';
import { ApiError, conflicto, invalido } from '../lib/errores';
import { crearAlerta } from '../services/alertas';
import { firebaseAuth } from '../lib/firebase-admin';
import { mapEmpresa, mapUsuario } from '../lib/mapeos';
import { prisma } from '../lib/prisma';
import { EMISOR_LOCAL, requerirAuth, sesion } from '../middleware/auth';

export const authRouter = Router();

const loginSchema = z.object({
  empresaCodigo: z.string().trim().toLowerCase().min(1),
  usuario: z.string().trim().toLowerCase().min(1),
  pin: z.string().regex(/^\d{4}$/, 'El PIN debe tener 4 dígitos'),
  dispositivoCodigo: z.string().trim().min(3).max(64),
});

// Bloqueo simple por intentos fallidos (en memoria; para varias instancias usar Redis).
const MAX_INTENTOS = 5;
const BLOQUEO_MS = 5 * 60 * 1000;
const intentos = new Map<string, { fallos: number; hasta: number }>();

authRouter.post('/login', async (req, res) => {
  const body = loginSchema.parse(req.body);
  const llave = `${body.empresaCodigo}:${body.usuario}`;
  const reg = intentos.get(llave);
  if (reg && reg.hasta > Date.now()) {
    throw new ApiError(429, 'DEMASIADOS_INTENTOS', 'Demasiados intentos fallidos. Espera 5 minutos.');
  }

  const empresa = await prisma.empresa.findUnique({ where: { codigo: body.empresaCodigo } });
  const usuario = empresa
    ? await prisma.usuario.findUnique({ where: { empresaId_usuario: { empresaId: empresa.id, usuario: body.usuario } } })
    : null;
  const valido = !!usuario && usuario.activo && (await bcrypt.compare(body.pin, usuario.pinHash));

  if (!empresa || !usuario || !valido) {
    const fallos = (reg?.fallos ?? 0) + 1;
    intentos.set(llave, { fallos, hasta: fallos >= MAX_INTENTOS ? Date.now() + BLOQUEO_MS : 0 });
    throw new ApiError(401, 'CREDENCIALES_INVALIDAS', 'Código de empresa, usuario o PIN incorrectos');
  }
  intentos.delete(llave);
  res.json(await emitirSesion(empresa, usuario, body.dispositivoCodigo));
});

/** Registra el dispositivo y emite el token local (y el Custom Token de Firebase si aplica). */
async function emitirSesion(empresa: Empresa, usuario: Usuario, dispositivoCodigo: string) {
  await prisma.dispositivo.upsert({
    where: { empresaId_codigo: { empresaId: empresa.id, codigo: dispositivoCodigo } },
    create: { empresaId: empresa.id, codigo: dispositivoCodigo, usuarioId: usuario.id, ultimaSincronizacion: new Date() },
    update: { usuarioId: usuario.id, ultimaSincronizacion: new Date() },
  });

  const claims = { empresaId: empresa.id, rol: usuario.rol, clienteId: usuario.clienteId };
  const apiToken = jwt.sign(claims, env.JWT_SECRET, {
    subject: usuario.id,
    issuer: EMISOR_LOCAL,
    expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
  });
  const { exp } = jwt.decode(apiToken) as { exp: number };

  // Custom Token de Firebase (uid = id del usuario; claims para firestore.rules).
  let firebaseCustomToken: string | null = null;
  if (firebaseAuth) {
    try {
      firebaseCustomToken = await firebaseAuth.createCustomToken(usuario.id, claims);
    } catch (e) {
      console.warn('No se pudo generar el Custom Token de Firebase', e);
    }
  }

  return {
    apiToken,
    expiraEn: new Date(exp * 1000).toISOString(),
    firebaseCustomToken,
    usuario: mapUsuario(usuario),
    empresa: mapEmpresa(empresa),
  };
}

// ───────── Registro de negocios desde la app (queda pendiente de aprobación) ─────────
const registroSchema = z.object({
  empresaCodigo: z.string().trim().toLowerCase().min(1),
  usuario: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,30}$/, 'Usuario de 3 a 30 caracteres: letras, números, punto, guion'),
  pin: z.string().regex(/^\d{4}$/, 'El PIN debe tener 4 dígitos'),
  nombre: z.string().trim().min(3).max(120),
  telefono: z.string().trim().min(8).max(20),
  email: z.string().trim().email('Correo inválido').nullable(),
  dispositivoCodigo: z.string().trim().min(3).max(64),
  negocio: z.object({
    nombre: z.string().trim().min(2).max(120),
    direccion: z.string().trim().min(3).max(200),
    colonia: z.string().trim().max(120).default(''),
    codigoPostal: z.string().trim().regex(/^\d{5}$/, 'Código postal de 5 dígitos').nullable(),
    ubicacion: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
  }),
});

// Límite simple por IP: 5 registros por hora (en memoria).
const registrosPorIp = new Map<string, { n: number; desde: number }>();

authRouter.post('/registro-negocio', async (req, res) => {
  const ip = req.ip ?? 'desconocida';
  const r = registrosPorIp.get(ip);
  const ahora = Date.now();
  if (r && ahora - r.desde < 3_600_000 && r.n >= 5) throw new ApiError(429, 'DEMASIADOS_REGISTROS', 'Demasiados registros desde esta conexión; intenta más tarde.');
  const body = registroSchema.parse(req.body);

  const empresa = await prisma.empresa.findUnique({ where: { codigo: body.empresaCodigo } });
  if (!empresa) throw invalido('EMPRESA_INVALIDA', 'El código de empresa no existe');
  if (await prisma.usuario.findUnique({ where: { empresaId_usuario: { empresaId: empresa.id, usuario: body.usuario } } })) {
    throw conflicto('USUARIO_EXISTE', 'Ese usuario ya está en uso; elige otro');
  }

  const usuario = await prisma.$transaction(async (tx) => {
    let n = (await tx.cliente.count({ where: { empresaId: empresa.id } })) + 1;
    let codigo = `C${String(n).padStart(3, '0')}`;
    while (await tx.cliente.findFirst({ where: { empresaId: empresa.id, codigo }, select: { id: true } })) codigo = `C${String(++n).padStart(3, '0')}`;
    const cliente = await tx.cliente.create({
      data: {
        empresaId: empresa.id,
        codigo,
        nombre: body.negocio.nombre,
        direccion: body.negocio.direccion,
        colonia: body.negocio.colonia,
        codigoPostal: body.negocio.codigoPostal,
        lat: body.negocio.ubicacion.lat,
        lng: body.negocio.ubicacion.lng,
        canal: 'Tienda tradicional',
        contactoNombre: body.nombre,
        contactoTelefono: body.telefono,
        email: body.email,
        limiteCredito: 0,
        registroPendiente: true,
      },
    });
    return tx.usuario.create({
      data: {
        empresaId: empresa.id,
        usuario: body.usuario,
        nombre: body.nombre,
        rol: 'NEGOCIO',
        pinHash: await bcrypt.hash(body.pin, 10),
        clienteId: cliente.id,
        telefono: body.telefono,
        email: body.email,
      },
    });
  });
  registrosPorIp.set(ip, r && ahora - r.desde < 3_600_000 ? { n: r.n + 1, desde: r.desde } : { n: 1, desde: ahora });

  await crearAlerta({
    empresaId: empresa.id,
    tipo: 'REGISTRO_NEGOCIO',
    severidad: 'INFO',
    titulo: 'Nuevo negocio registrado',
    detalle: `${body.negocio.nombre} · ${body.negocio.direccion} · pendiente de aprobación`,
  });
  res.status(201).json(await emitirSesion(empresa, usuario, body.dispositivoCodigo));
});

authRouter.get('/yo', requerirAuth, async (req, res) => {
  const s = sesion(req);
  const usuario = await prisma.usuario.findUniqueOrThrow({ where: { id: s.usuarioId }, include: { empresa: true } });
  res.json({ usuario: mapUsuario(usuario), empresa: mapEmpresa(usuario.empresa), origen: s.origen });
});
