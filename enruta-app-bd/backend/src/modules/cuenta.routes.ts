// Mi cuenta (cualquier usuario autenticado).
//   GET /cuenta           — perfil personal (+ datos del negocio para rol NEGOCIO)
//   PUT /cuenta           — actualizar perfil; operadores: RFC, CURP, licencia; negocio: datos del negocio
//   PUT /cuenta/pin       — cambiar PIN
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { ApiError, invalido } from '../lib/errores';
import { diaADate } from '../lib/fechas';
import { mapCliente, mapEmpresa, mapPerfil } from '../lib/mapeos';
import { prisma } from '../lib/prisma';
import { sesion } from '../middleware/auth';

export const cuentaRouter = Router();

const RFC = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;
const CURP = /^[A-Z][AEIOUX][A-Z]{2}\d{6}[HM][A-Z]{2}[B-DF-HJ-NP-TV-Z]{3}[A-Z0-9]\d$/;
const opcional = (s: z.ZodString) => z.union([s, z.literal('')]).nullable().optional().transform((v) => (v ? v : null));

const perfilSchema = z.object({
  nombre: z.string().trim().min(3).max(120),
  email: opcional(z.string().trim().email('Correo inválido')),
  telefono: opcional(z.string().trim().min(8).max(20)),
});
const operadorSchema = perfilSchema.extend({
  rfc: opcional(z.string().trim().toUpperCase().regex(RFC, 'RFC con formato inválido')),
  curp: opcional(z.string().trim().toUpperCase().regex(CURP, 'CURP con formato inválido')),
  domicilio: opcional(z.string().trim().max(200)),
  licenciaNumero: opcional(z.string().trim().max(30)),
  licenciaTipo: opcional(z.string().trim().toUpperCase().max(5)),
  licenciaVigencia: opcional(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha YYYY-MM-DD')),
});
const negocioSchema = perfilSchema.extend({
  negocio: z.object({
    nombre: z.string().trim().min(2).max(120),
    direccion: z.string().trim().min(3).max(200),
    colonia: z.string().trim().max(120),
    codigoPostal: opcional(z.string().trim().regex(/^\d{5}$/, 'Código postal de 5 dígitos')),
    ubicacion: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
    contactoNombre: z.string().trim().max(120),
    contactoTelefono: z.string().trim().max(40),
    horaCierre: opcional(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora HH:mm')),
    rfc: opcional(z.string().trim().toUpperCase().regex(RFC, 'RFC con formato inválido')),
    email: opcional(z.string().trim().email('Correo inválido')),
  }),
});

async function cuenta(usuarioId: string) {
  const u = await prisma.usuario.findUniqueOrThrow({ where: { id: usuarioId }, include: { empresa: true, cliente: true } });
  return { usuario: mapPerfil(u), cliente: u.cliente ? mapCliente(u.cliente) : null, empresa: mapEmpresa(u.empresa) };
}

cuentaRouter.get('/cuenta', async (req, res) => {
  res.json(await cuenta(sesion(req).usuarioId));
});

cuentaRouter.put('/cuenta', async (req, res) => {
  const s = sesion(req);
  if (s.rol === 'REPARTIDOR') {
    const b = operadorSchema.parse(req.body);
    await prisma.usuario.update({
      where: { id: s.usuarioId },
      data: { ...b, licenciaVigencia: b.licenciaVigencia ? diaADate(b.licenciaVigencia) : null },
    });
  } else if (s.rol === 'NEGOCIO') {
    const b = negocioSchema.parse(req.body);
    if (!s.clienteId) throw invalido('SIN_NEGOCIO', 'El usuario no está ligado a un negocio');
    const n = b.negocio;
    await prisma.$transaction([
      prisma.usuario.update({ where: { id: s.usuarioId }, data: { nombre: b.nombre, email: b.email, telefono: b.telefono } }),
      prisma.cliente.update({
        where: { id: s.clienteId },
        data: {
          nombre: n.nombre, direccion: n.direccion, colonia: n.colonia, codigoPostal: n.codigoPostal, lat: n.ubicacion.lat, lng: n.ubicacion.lng,
          contactoNombre: n.contactoNombre, contactoTelefono: n.contactoTelefono, horaCierre: n.horaCierre, rfc: n.rfc, email: n.email,
        },
      }),
    ]);
  } else {
    const b = perfilSchema.parse(req.body);
    await prisma.usuario.update({ where: { id: s.usuarioId }, data: b });
  }
  res.json(await cuenta(s.usuarioId));
});

const pinSchema = z.object({
  pinActual: z.string().regex(/^\d{4}$/),
  pinNuevo: z.string().regex(/^\d{4}$/, 'El PIN nuevo debe tener 4 dígitos'),
});

cuentaRouter.put('/cuenta/pin', async (req, res) => {
  const s = sesion(req);
  const b = pinSchema.parse(req.body);
  const u = await prisma.usuario.findUniqueOrThrow({ where: { id: s.usuarioId } });
  if (!(await bcrypt.compare(b.pinActual, u.pinHash))) throw new ApiError(422, 'PIN_INCORRECTO', 'El PIN actual no es correcto');
  if (b.pinActual === b.pinNuevo) throw invalido('PIN_IGUAL', 'El PIN nuevo debe ser distinto al actual');
  await prisma.usuario.update({ where: { id: s.usuarioId }, data: { pinHash: await bcrypt.hash(b.pinNuevo, 10) } });
  res.status(204).end();
});
