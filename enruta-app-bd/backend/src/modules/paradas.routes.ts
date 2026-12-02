// Paradas: detalle, llegada, entrega, no-entrega y contexto de cobro.
//   GET  /paradas/:id
//   POST /paradas/:id/llegada
//   POST /paradas/:id/entrega
//   POST /paradas/:id/no-entrega
//   GET  /paradas/:id/cobro
import { Router, type Request } from 'express';
import { z } from 'zod';
import { aCentavos, deCentavos } from '../lib/dinero';
import { conflicto, invalido, noEncontrado, prohibido } from '../lib/errores';
import { diaADate, distanciaMetros, hoyEn, sumarDias } from '../lib/fechas';
import {
  mapCliente,
  mapDocumento,
  mapEntrega,
  mapNoEntrega,
  mapParada,
  mapPedidoBase,
  mapPedidoLinea,
  mapProducto,
} from '../lib/mapeos';
import { prisma, type Tx } from '../lib/prisma';
import { requerirRol, sesion } from '../middleware/auth';
import { idempotencia } from '../middleware/idempotencia';
import { crearAlerta } from '../services/alertas';
import { cuentaCliente, documentosPendientes } from '../services/cuentas';
import { siguienteFolio } from '../services/folios';

export const paradasRouter = Router();

/** Días de crédito para el vencimiento de una remisión. */
const DIAS_CREDITO = 7;

export async function paradaAccesible(req: Request, paradaId: string) {
  const s = sesion(req);
  const parada = await prisma.parada.findFirst({
    where: { id: paradaId, ruta: { empresaId: s.empresaId } },
    include: { ruta: true, cliente: true },
  });
  if (!parada) throw noEncontrado('Parada');
  if (s.rol === 'REPARTIDOR' && parada.ruta.repartidorId !== s.usuarioId) throw prohibido('La parada pertenece a otra ruta');
  if (s.rol === 'NEGOCIO') throw prohibido();
  return parada;
}

const coordsSchema = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

async function dispositivoId(tx: Tx, empresaId: string, usuarioId: string, codigo: string) {
  const d = await tx.dispositivo.upsert({
    where: { empresaId_codigo: { empresaId, codigo } },
    create: { empresaId, codigo, usuarioId, ultimaSincronizacion: new Date() },
    update: { usuarioId, ultimaSincronizacion: new Date() },
  });
  return d.id;
}

/** Verifica que los archivos subidos sean del usuario, del tipo correcto y estén libres. */
async function validarArchivos(tx: Tx, empresaId: string, usuarioId: string, ids: string[], tipo: 'EVIDENCIA' | 'FIRMA' | 'INCIDENCIA') {
  if (!ids.length) return;
  const archivos = await tx.archivo.findMany({ where: { id: { in: ids }, empresaId } });
  for (const id of ids) {
    const a = archivos.find((x) => x.id === id);
    if (!a) throw invalido('ARCHIVO_INVALIDO', `El archivo ${id} no existe`);
    if (a.subidoPorId !== usuarioId) throw invalido('ARCHIVO_AJENO', `El archivo ${id} fue subido por otro usuario`);
    if (a.tipo !== tipo) throw invalido('ARCHIVO_TIPO', `El archivo ${id} no es de tipo ${tipo}`);
    if (a.entregaId || a.noEntregaId || a.incidenciaId) throw conflicto('ARCHIVO_YA_USADO', `El archivo ${id} ya está asociado a otro registro`);
  }
}

// ───────── GET /paradas/:id ─────────
paradasRouter.get('/paradas/:id', requerirRol('REPARTIDOR', 'SUPERVISOR', 'ADMIN'), async (req, res) => {
  const s = sesion(req);
  const base = await paradaAccesible(req, req.params['id'] as string);
  const parada = await prisma.parada.findUniqueOrThrow({
    where: { id: base.id },
    include: {
      pedido: { include: { lineas: { include: { producto: true }, orderBy: { producto: { sku: 'asc' } } } } },
      entrega: { include: { lineas: true, archivos: true } },
    },
  });
  const hoy = hoyEn(s.zonaHoraria);

  // Últimas visitas (entregas o no-entregas en paradas anteriores del mismo cliente).
  const anteriores = await prisma.parada.findMany({
    where: { clienteId: base.clienteId, id: { not: base.id }, estado: { not: 'PENDIENTE' } },
    include: { entrega: { select: { estado: true, registradaEn: true } }, noEntrega: { select: { registradaEn: true } } },
    orderBy: { ruta: { fecha: 'desc' } },
    take: 3,
  });

  res.json({
    parada: mapParada(parada),
    ruta: { id: base.ruta.id, codigo: base.ruta.codigo, fecha: base.ruta.fecha.toISOString().slice(0, 10), estado: base.ruta.estado },
    cliente: mapCliente(base.cliente),
    cuenta: await cuentaCliente(prisma, s.empresaId, base.cliente, hoy),
    pedido: parada.pedido
      ? {
          ...mapPedidoBase(parada.pedido),
          lineas: parada.pedido.lineas.map((l) => ({ ...mapPedidoLinea(l), producto: mapProducto(l.producto) })),
        }
      : null,
    visitas: anteriores.map((p) =>
      p.entrega
        ? { fecha: p.entrega.registradaEn.toISOString(), resultado: p.entrega.estado }
        : { fecha: p.noEntrega?.registradaEn.toISOString() ?? null, resultado: 'NO_ENTREGADA' as const },
    ),
    entrega: parada.entrega ? mapEntrega(parada.entrega) : null,
  });
});

// ───────── POST /paradas/:id/llegada ─────────
paradasRouter.post('/paradas/:id/llegada', requerirRol('REPARTIDOR'), idempotencia, async (req, res) => {
  const parada = await paradaAccesible(req, req.params['id'] as string);
  const { registradaEn } = z.object({ registradaEn: z.string().datetime({ offset: true }).optional() }).parse(req.body ?? {});
  const actualizada = parada.llegadaEn
    ? parada
    : await prisma.parada.update({ where: { id: parada.id }, data: { llegadaEn: registradaEn ? new Date(registradaEn) : new Date() } });
  res.json(mapParada(actualizada));
});

// ───────── POST /paradas/:id/entrega ─────────
const entregaSchema = z.object({
  lineas: z
    .array(
      z.object({
        productoId: z.string().min(1),
        cantidadEntregada: z.number().int().min(0),
        motivoFaltanteId: z.string().min(1).nullable(),
      }),
    )
    .min(1),
  receptorNombre: z.string().trim().min(3).max(120),
  firmaArchivoId: z.string().min(1).nullable(),
  fotoArchivoIds: z.array(z.string().min(1)).max(10),
  ubicacion: coordsSchema.nullable(),
  precisionMetros: z.number().min(0).nullable(),
  registradaEn: z.string().datetime({ offset: true }),
  dispositivoCodigo: z.string().min(3).max(64),
});

paradasRouter.post('/paradas/:id/entrega', requerirRol('REPARTIDOR'), idempotencia, async (req, res) => {
  const s = sesion(req);
  const parada = await paradaAccesible(req, req.params['id'] as string);
  const body = entregaSchema.parse(req.body);
  if (parada.ruta.estado !== 'EN_CURSO') throw conflicto('RUTA_NO_EN_CURSO', 'Inicia la ruta antes de registrar entregas');
  if (parada.estado !== 'PENDIENTE') throw conflicto('PARADA_YA_RESUELTA', 'La parada ya tiene entrega o no-entrega registrada');

  const [config, campos] = await Promise.all([
    prisma.configuracionEmpresa.upsert({ where: { empresaId: s.empresaId }, create: { empresaId: s.empresaId }, update: {} }),
    prisma.campoEntrega.findMany({ where: { empresaId: s.empresaId } }),
  ]);
  const obligatorio = (clave: string) => campos.some((c) => c.clave === clave && c.obligatorio);
  if (obligatorio('FIRMA') && !body.firmaArchivoId) throw invalido('FIRMA_REQUERIDA', 'La firma del receptor es obligatoria');
  if (obligatorio('FOTO') && body.fotoArchivoIds.length === 0) throw invalido('FOTO_REQUERIDA', 'La fotografía de la mercancía es obligatoria');
  if (body.fotoArchivoIds.length > config.maxFotosEntrega) throw invalido('DEMASIADAS_FOTOS', `Máximo ${config.maxFotosEntrega} fotos`);

  const distancia = body.ubicacion
    ? distanciaMetros(body.ubicacion, { lat: parada.cliente.lat, lng: parada.cliente.lng })
    : null;

  const entrega = await prisma.$transaction(async (tx) => {
    const pedido = parada.pedidoId ? await tx.pedido.findUnique({ where: { id: parada.pedidoId }, include: { lineas: true } }) : null;
    if (!pedido) throw invalido('PARADA_SIN_PEDIDO', 'La parada no tiene pedido asociado');

    const motivos = new Set(
      (await tx.catalogoMotivo.findMany({ where: { empresaId: s.empresaId, tipo: 'DIFERENCIA_PRODUCTO', activo: true }, select: { id: true } })).map((m) => m.id),
    );
    const enviadas = new Map(body.lineas.map((l) => [l.productoId, l]));
    for (const id of enviadas.keys()) {
      if (!pedido.lineas.some((l) => l.productoId === id)) throw invalido('PRODUCTO_FUERA_DE_PEDIDO', `El producto ${id} no está en el pedido`);
    }

    const lineas = pedido.lineas.map((pl) => {
      const env = enviadas.get(pl.productoId);
      if (!env) throw invalido('LINEA_FALTANTE', `Falta capturar el producto ${pl.productoId}`);
      if (env.cantidadEntregada > pl.cantidad) throw invalido('EXCEDE_PEDIDO', 'No se puede entregar más de lo pedido');
      const faltan = pl.cantidad - env.cantidadEntregada;
      if (faltan > 0 && !env.motivoFaltanteId) throw invalido('FALTA_MOTIVO', 'Todo faltante exige motivo', { productoId: pl.productoId });
      if (env.motivoFaltanteId && !motivos.has(env.motivoFaltanteId)) throw invalido('MOTIVO_INVALIDO', 'Motivo de faltante inválido');
      return {
        productoId: pl.productoId,
        cantidadPedida: pl.cantidad,
        cantidadEntregada: env.cantidadEntregada,
        precioUnitario: pl.precioUnitario,
        motivoFaltanteId: faltan > 0 ? env.motivoFaltanteId : null,
      };
    });
    const totalCentavos = lineas.reduce((acc, l) => acc + l.cantidadEntregada * aCentavos(l.precioUnitario), 0);
    const parcial = lineas.some((l) => l.cantidadEntregada < l.cantidadPedida);

    await validarArchivos(tx, s.empresaId, s.usuarioId, body.fotoArchivoIds, 'EVIDENCIA');
    if (body.firmaArchivoId) await validarArchivos(tx, s.empresaId, s.usuarioId, [body.firmaArchivoId], 'FIRMA');

    const folio = await siguienteFolio(tx, s.empresaId, 'F');
    const registradaEn = new Date(body.registradaEn);
    const creada = await tx.entrega.create({
      data: {
        empresaId: s.empresaId,
        paradaId: parada.id,
        folio,
        estado: parcial ? 'PARCIAL' : 'COMPLETA',
        total: deCentavos(totalCentavos),
        receptorNombre: body.receptorNombre,
        lat: body.ubicacion?.lat ?? null,
        lng: body.ubicacion?.lng ?? null,
        precisionMetros: body.precisionMetros,
        distanciaClienteMetros: distancia,
        registradaEn,
        dispositivoId: await dispositivoId(tx, s.empresaId, s.usuarioId, body.dispositivoCodigo),
        lineas: { create: lineas },
      },
    });

    const archivoIds = [...body.fotoArchivoIds, ...(body.firmaArchivoId ? [body.firmaArchivoId] : [])];
    if (archivoIds.length) await tx.archivo.updateMany({ where: { id: { in: archivoIds } }, data: { entregaId: creada.id } });

    if (totalCentavos > 0) {
      const dia = hoyEn(s.zonaHoraria, registradaEn);
      await tx.documento.create({
        data: {
          empresaId: s.empresaId,
          clienteId: parada.clienteId,
          entregaId: creada.id,
          tipo: 'REMISION',
          folio,
          fecha: registradaEn,
          vencimiento: diaADate(sumarDias(dia, DIAS_CREDITO)),
          importe: deCentavos(totalCentavos),
          saldo: deCentavos(totalCentavos),
        },
      });
    }

    await tx.parada.update({
      where: { id: parada.id },
      data: { estado: 'ENTREGADA', llegadaEn: parada.llegadaEn ?? registradaEn },
    });

    return tx.entrega.findUniqueOrThrow({ where: { id: creada.id }, include: { lineas: true, archivos: true } });
  });

  if (distancia !== null && distancia > config.radioGeocercaMetros) {
    await crearAlerta({
      empresaId: s.empresaId,
      tipo: 'VISITA_FUERA_DE_SITIO',
      severidad: 'CRITICA',
      titulo: 'Visita fuera de sitio',
      detalle: `${parada.ruta.codigo} · ${parada.cliente.nombre} · ${distancia} m`,
      rutaId: parada.rutaId,
    });
  }

  res.status(201).json(mapEntrega(entrega));
});

// ───────── POST /paradas/:id/no-entrega ─────────
const noEntregaSchema = z.object({
  motivoId: z.string().min(1),
  comentario: z.string().trim().max(1000).nullable(),
  reprogramarPara: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  fotoArchivoIds: z.array(z.string().min(1)).min(1, 'La foto del local es obligatoria').max(3),
  ubicacion: coordsSchema.nullable(),
  precisionMetros: z.number().min(0).nullable(),
  registradaEn: z.string().datetime({ offset: true }),
  dispositivoCodigo: z.string().min(3).max(64),
});

paradasRouter.post('/paradas/:id/no-entrega', requerirRol('REPARTIDOR'), idempotencia, async (req, res) => {
  const s = sesion(req);
  const parada = await paradaAccesible(req, req.params['id'] as string);
  const body = noEntregaSchema.parse(req.body);
  if (parada.ruta.estado !== 'EN_CURSO') throw conflicto('RUTA_NO_EN_CURSO', 'Inicia la ruta antes de registrar visitas');
  if (parada.estado !== 'PENDIENTE') throw conflicto('PARADA_YA_RESUELTA', 'La parada ya tiene entrega o no-entrega registrada');
  if (body.reprogramarPara && body.reprogramarPara <= hoyEn(s.zonaHoraria)) {
    throw invalido('FECHA_REPROGRAMACION', 'La reprogramación debe ser a una fecha futura');
  }

  const noEntrega = await prisma.$transaction(async (tx) => {
    const motivo = await tx.catalogoMotivo.findFirst({ where: { id: body.motivoId, empresaId: s.empresaId, tipo: 'NO_ENTREGA', activo: true } });
    if (!motivo) throw invalido('MOTIVO_INVALIDO', 'Motivo de no entrega inválido');
    await validarArchivos(tx, s.empresaId, s.usuarioId, body.fotoArchivoIds, 'EVIDENCIA');
    await dispositivoId(tx, s.empresaId, s.usuarioId, body.dispositivoCodigo);
    const registradaEn = new Date(body.registradaEn);
    const creada = await tx.noEntrega.create({
      data: {
        paradaId: parada.id,
        motivoId: motivo.id,
        comentario: body.comentario || null,
        reprogramarPara: body.reprogramarPara ? diaADate(body.reprogramarPara) : null,
        lat: body.ubicacion?.lat ?? null,
        lng: body.ubicacion?.lng ?? null,
        precisionMetros: body.precisionMetros,
        registradaEn,
      },
    });
    await tx.archivo.updateMany({ where: { id: { in: body.fotoArchivoIds } }, data: { noEntregaId: creada.id } });
    await tx.parada.update({ where: { id: parada.id }, data: { estado: 'NO_ENTREGADA', llegadaEn: parada.llegadaEn ?? registradaEn } });
    return tx.noEntrega.findUniqueOrThrow({ where: { id: creada.id }, include: { archivos: true } });
  });

  res.status(201).json(mapNoEntrega(noEntrega));
});

// ───────── GET /paradas/:id/cobro ─────────
paradasRouter.get('/paradas/:id/cobro', requerirRol('REPARTIDOR', 'SUPERVISOR', 'ADMIN'), async (req, res) => {
  const s = sesion(req);
  const parada = await paradaAccesible(req, req.params['id'] as string);
  const entrega = await prisma.entrega.findUnique({ where: { paradaId: parada.id }, include: { documento: true } });
  const docs = await documentosPendientes(prisma, s.empresaId, parada.clienteId);
  // Orden de aplicación: primero el documento de la entrega de hoy, luego los más antiguos.
  const docHoy = entrega?.documento?.id;
  docs.sort((a, b) => (a.id === docHoy ? -1 : b.id === docHoy ? 1 : 0));
  res.json({
    parada: mapParada(parada),
    cliente: { id: parada.cliente.id, nombre: parada.cliente.nombre },
    entregaHoy: entrega ? { folio: entrega.folio, totalCentavos: aCentavos(entrega.total) } : null,
    documentos: docs.map(mapDocumento),
    cuenta: await cuentaCliente(prisma, s.empresaId, parada.cliente, hoyEn(s.zonaHoraria)),
  });
});
