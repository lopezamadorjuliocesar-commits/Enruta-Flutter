// GET /catalogos  ·  PUT /configuracion
import { Router } from 'express';
import { z } from 'zod';
import { deCentavos } from '../lib/dinero';
import { mapConfiguracion, mapEmpresa, mapMotivo, mapProducto, mapUnidad } from '../lib/mapeos';
import { prisma } from '../lib/prisma';
import { requerirRol, sesion } from '../middleware/auth';

export const catalogosRouter = Router();

async function configuracionDe(empresaId: string) {
  const [config, modulos, campos] = await Promise.all([
    prisma.configuracionEmpresa.upsert({ where: { empresaId }, create: { empresaId }, update: {} }),
    prisma.moduloEmpresa.findMany({ where: { empresaId }, orderBy: { clave: 'asc' } }),
    prisma.campoEntrega.findMany({ where: { empresaId }, orderBy: { orden: 'asc' } }),
  ]);
  return mapConfiguracion(config, modulos, campos);
}

catalogosRouter.get('/catalogos', async (req, res) => {
  const { empresaId } = sesion(req);
  const [empresa, configuracion, motivos, productos, unidades] = await Promise.all([
    prisma.empresa.findUniqueOrThrow({ where: { id: empresaId } }),
    configuracionDe(empresaId),
    prisma.catalogoMotivo.findMany({ where: { empresaId, activo: true }, orderBy: [{ tipo: 'asc' }, { orden: 'asc' }] }),
    prisma.producto.findMany({ where: { empresaId, activo: true }, orderBy: { sku: 'asc' } }),
    prisma.unidad.findMany({ where: { empresaId, activo: true }, orderBy: { nombre: 'asc' } }),
  ]);
  res.json({
    empresa: mapEmpresa(empresa),
    configuracion,
    motivos: motivos.map(mapMotivo),
    productos: productos.map(mapProducto),
    unidades: unidades.map(mapUnidad),
  });
});

const configSchema = z.object({
  modulos: z.array(z.object({ clave: z.string().min(1), activo: z.boolean() })).default([]),
  camposEntrega: z.array(z.object({ clave: z.string().min(1), obligatorio: z.boolean() })).default([]),
  /** Reglas de operación (opcional). */
  reglas: z
    .object({
      toleranciaEfectivoCentavos: z.number().int().min(0).max(100_000_000),
      maxFotosEntrega: z.number().int().min(1).max(10),
      radioGeocercaMetros: z.number().int().min(10).max(10_000),
      bodega: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).nullable().optional(),
      bodegaDireccion: z.string().trim().max(200).nullable().optional(),
      bodegaCodigoPostal: z.string().trim().regex(/^\d{5}$/, 'Código postal de 5 dígitos').nullable().optional(),
      horaSalida: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
      minutosServicio: z.number().int().min(0).max(240).optional(),
    })
    .optional(),
  /** Datos de marca de la empresa (opcional). El código de empresa no se puede cambiar. */
  empresa: z
    .object({
      nombre: z.string().trim().min(2).max(120),
      zona: z.string().trim().min(2).max(120),
      rfc: z.string().trim().toUpperCase().regex(/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/, 'RFC con formato inválido').nullable().optional(),
      razonSocial: z.string().trim().max(200).nullable().optional(),
      regimenFiscal: z.string().trim().regex(/^\d{3}$/, 'Régimen fiscal: clave de 3 dígitos (ej. 601)').nullable().optional(),
      codigoPostal: z.string().trim().regex(/^\d{5}$/, 'Código postal de 5 dígitos').nullable().optional(),
    })
    .optional(),
});

function reglasDb(r: NonNullable<z.infer<typeof configSchema>['reglas']>) {
  return {
    toleranciaEfectivo: deCentavos(r.toleranciaEfectivoCentavos),
    maxFotosEntrega: r.maxFotosEntrega,
    radioGeocercaMetros: r.radioGeocercaMetros,
    ...(r.bodega !== undefined ? { bodegaLat: r.bodega?.lat ?? null, bodegaLng: r.bodega?.lng ?? null } : {}),
    ...(r.bodegaDireccion !== undefined ? { bodegaDireccion: r.bodegaDireccion || null } : {}),
    ...(r.bodegaCodigoPostal !== undefined ? { bodegaCodigoPostal: r.bodegaCodigoPostal || null } : {}),
    ...(r.horaSalida ? { horaSalida: r.horaSalida } : {}),
    ...(r.minutosServicio !== undefined ? { minutosServicio: r.minutosServicio } : {}),
  };
}

catalogosRouter.put('/configuracion', requerirRol('ADMIN'), async (req, res) => {
  const { empresaId } = sesion(req);
  const body = configSchema.parse(req.body);
  await prisma.$transaction([
    ...(body.reglas
      ? [
          prisma.configuracionEmpresa.upsert({
            where: { empresaId },
            create: { empresaId, ...reglasDb(body.reglas) },
            update: reglasDb(body.reglas),
          }),
        ]
      : []),
    ...(body.empresa ? [prisma.empresa.update({ where: { id: empresaId }, data: body.empresa })] : []),
    ...body.modulos.map((m) =>
      prisma.moduloEmpresa.updateMany({ where: { empresaId, clave: m.clave }, data: { activo: m.activo } }),
    ),
    ...body.camposEntrega.map((c) =>
      prisma.campoEntrega.updateMany({ where: { empresaId, clave: c.clave }, data: { obligatorio: c.obligatorio } }),
    ),
  ]);
  const empresa = await prisma.empresa.findUniqueOrThrow({ where: { id: empresaId } });
  res.json({ configuracion: await configuracionDe(empresaId), empresa: mapEmpresa(empresa) });
});
