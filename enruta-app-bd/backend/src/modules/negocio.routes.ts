// App del negocio receptor.
//   GET  /negocio/resumen
//   GET  /negocio/ultima-entrega
//   POST /incidencias
import { Router } from 'express';
import { z } from 'zod';
import { aCentavos } from '../lib/dinero';
import { invalido, noEncontrado, prohibido } from '../lib/errores';
import { diaADate, hoyEn, sumarDias } from '../lib/fechas';
import { mapClienteResumen, mapIncidencia, mapPedidoBase, mapPosicion, mapProducto, resumenPedido } from '../lib/mapeos';
import { prisma } from '../lib/prisma';
import { requerirRol, sesion } from '../middleware/auth';
import { idempotencia } from '../middleware/idempotencia';
import { crearAlerta } from '../services/alertas';
import { cuentaCliente } from '../services/cuentas';
import { siguienteFolio } from '../services/folios';

export const negocioRouter = Router();

function clienteDeSesion(req: Parameters<typeof sesion>[0]) {
  const s = sesion(req);
  if (!s.clienteId) throw prohibido('El usuario no está ligado a un cliente');
  return { s, clienteId: s.clienteId };
}

negocioRouter.get('/negocio/resumen', requerirRol('NEGOCIO'), async (req, res) => {
  const { s, clienteId } = clienteDeSesion(req);
  const cliente = await prisma.cliente.findFirst({ where: { id: clienteId, empresaId: s.empresaId } });
  if (!cliente) throw noEncontrado('Cliente');
  const hoy = hoyEn(s.zonaHoraria);

  const proxima = await prisma.parada.findFirst({
    where: { clienteId, estado: 'PENDIENTE', ruta: { fecha: diaADate(hoy), estado: { not: 'CERRADA' } } },
    include: { ruta: { include: { repartidor: { select: { nombre: true } } } }, pedido: { include: { lineas: true } } },
    orderBy: { etaPlaneada: 'asc' },
  });
  const posicion = proxima
    ? await prisma.posicionGps.findFirst({ where: { rutaId: proxima.rutaId }, orderBy: { registradaEn: 'desc' } })
    : null;

  const entregas = await prisma.entrega.findMany({
    where: { empresaId: s.empresaId, parada: { clienteId } },
    include: { lineas: true },
    orderBy: { registradaEn: 'desc' },
    take: 10,
  });

  res.json({
    cliente: mapClienteResumen(cliente),
    registroPendiente: cliente.registroPendiente,
    cuenta: await cuentaCliente(prisma, s.empresaId, cliente, hoy),
    proxima: proxima
      ? {
          paradaId: proxima.id,
          rutaCodigo: proxima.ruta.codigo,
          repartidorNombre: proxima.ruta.repartidor.nombre,
          etaPlaneada: proxima.etaPlaneada?.toISOString() ?? null,
          ...(proxima.pedido ? resumenPedido(proxima.pedido.lineas) : { cajas: 0, skus: 0, totalCentavos: 0 }),
          unidad: posicion ? mapPosicion(posicion) : null,
        }
      : null,
    historial: entregas.map((e) => ({
      entregaId: e.id,
      folio: e.folio,
      registradaEn: e.registradaEn.toISOString(),
      estado: e.estado,
      totalCentavos: aCentavos(e.total),
      cajasFaltantes: e.lineas.reduce((acc, l) => acc + (l.cantidadPedida - l.cantidadEntregada), 0),
    })),
  });
});

negocioRouter.get('/negocio/ultima-entrega', requerirRol('NEGOCIO'), async (req, res) => {
  const { s, clienteId } = clienteDeSesion(req);
  const e = await prisma.entrega.findFirst({
    where: { empresaId: s.empresaId, parada: { clienteId } },
    include: { lineas: { include: { producto: true } } },
    orderBy: { registradaEn: 'desc' },
  });
  if (!e) throw noEncontrado('Entrega');
  res.json({
    entregaId: e.id,
    folio: e.folio,
    registradaEn: e.registradaEn.toISOString(),
    receptorNombre: e.receptorNombre,
    lineas: e.lineas
      .filter((l) => l.cantidadEntregada > 0)
      .map((l) => ({ productoId: l.productoId, nombre: l.producto.nombre, cantidadEntregada: l.cantidadEntregada })),
  });
});

const incidenciaSchema = z.object({
  entregaId: z.string().min(1),
  motivoId: z.string().min(1),
  productoId: z.string().min(1).nullable(),
  cantidad: z.number().int().min(1).max(10_000),
  comentario: z.string().trim().max(1000).nullable(),
  fotoArchivoIds: z.array(z.string().min(1)).min(1, 'La foto de evidencia es obligatoria').max(3),
});

negocioRouter.post('/incidencias', requerirRol('NEGOCIO'), idempotencia, async (req, res) => {
  const { s, clienteId } = clienteDeSesion(req);
  const body = incidenciaSchema.parse(req.body);

  const incidencia = await prisma.$transaction(async (tx) => {
    const entrega = await tx.entrega.findFirst({
      where: { id: body.entregaId, empresaId: s.empresaId, parada: { clienteId } },
      include: { lineas: true, parada: { include: { ruta: true, cliente: true } } },
    });
    if (!entrega) throw noEncontrado('Entrega');
    const motivo = await tx.catalogoMotivo.findFirst({ where: { id: body.motivoId, empresaId: s.empresaId, tipo: 'INCIDENCIA', activo: true } });
    if (!motivo) throw invalido('MOTIVO_INVALIDO', 'Motivo de incidencia inválido');
    if (body.productoId) {
      const linea = entrega.lineas.find((l) => l.productoId === body.productoId);
      if (!linea) throw invalido('PRODUCTO_FUERA_DE_ENTREGA', 'El producto no está en la entrega');
      if (body.cantidad > linea.cantidadEntregada) throw invalido('CANTIDAD_EXCEDE', 'La cantidad supera lo entregado');
    }
    const archivos = await tx.archivo.findMany({ where: { id: { in: body.fotoArchivoIds }, empresaId: s.empresaId } });
    if (
      archivos.length !== body.fotoArchivoIds.length ||
      archivos.some((a) => a.tipo !== 'INCIDENCIA' || a.subidoPorId !== s.usuarioId || a.entregaId || a.noEntregaId || a.incidenciaId)
    ) {
      throw invalido('ARCHIVO_INVALIDO', 'Fotos de incidencia inválidas o ya usadas');
    }
    const creada = await tx.incidencia.create({
      data: {
        empresaId: s.empresaId,
        entregaId: entrega.id,
        clienteId,
        motivoId: motivo.id,
        productoId: body.productoId,
        cantidad: body.cantidad,
        comentario: body.comentario || null,
        reportadaPorId: s.usuarioId,
      },
    });
    await tx.archivo.updateMany({ where: { id: { in: body.fotoArchivoIds } }, data: { incidenciaId: creada.id } });
    return {
      incidencia: await tx.incidencia.findUniqueOrThrow({ where: { id: creada.id }, include: { archivos: true } }),
      alerta: {
        empresaId: s.empresaId,
        tipo: 'INCIDENCIA_CLIENTE' as const,
        severidad: 'ATENCION' as const,
        titulo: `Incidencia: ${motivo.descripcion}`,
        detalle: `${entrega.parada.cliente.nombre} · ${entrega.folio} · ${entrega.parada.ruta.codigo}`,
        rutaId: entrega.parada.rutaId,
      },
    };
  });

  await crearAlerta(incidencia.alerta);
  res.status(201).json(mapIncidencia(incidencia.incidencia));
});

// ───────── Pedir más (pedidos desde la app del negocio) ─────────
//   GET    /negocio/catalogo     — productos disponibles y pedidos del negocio
//   POST   /negocio/pedidos      — nuevo pedido (queda SOLICITADO hasta que el admin lo programe en una ruta)
//   DELETE /negocio/pedidos/:id  — cancelar un pedido aún no programado

async function pedidosDelCliente(empresaId: string, clienteId: string) {
  const pedidos = await prisma.pedido.findMany({
    where: { empresaId, clienteId, origen: 'APP_NEGOCIO', OR: [{ estado: 'SOLICITADO' }, { estado: 'PROGRAMADO', parada: { estado: 'PENDIENTE' } }] },
    include: { lineas: { include: { producto: { select: { nombre: true, sku: true } } } }, parada: { include: { ruta: { select: { codigo: true, fecha: true } } } } },
    orderBy: { creadoEn: 'desc' },
    take: 20,
  });
  return pedidos.map((p) => ({
    ...mapPedidoBase(p),
    lineas: p.lineas.map((l) => ({ productoId: l.productoId, nombre: l.producto.nombre, sku: l.producto.sku, cantidad: l.cantidad, precioUnitarioCentavos: aCentavos(l.precioUnitario) })),
    totalCentavos: p.lineas.reduce((a, l) => a + l.cantidad * aCentavos(l.precioUnitario), 0),
    programadoEn: p.parada ? { rutaCodigo: p.parada.ruta.codigo, fecha: p.parada.ruta.fecha.toISOString().slice(0, 10) } : null,
  }));
}

negocioRouter.get('/negocio/catalogo', requerirRol('NEGOCIO'), async (req, res) => {
  const { s, clienteId } = clienteDeSesion(req);
  const [cliente, productos, pedidos] = await Promise.all([
    prisma.cliente.findFirstOrThrow({ where: { id: clienteId, empresaId: s.empresaId } }),
    prisma.producto.findMany({ where: { empresaId: s.empresaId, activo: true }, orderBy: { sku: 'asc' } }),
    pedidosDelCliente(s.empresaId, clienteId),
  ]);
  res.json({
    puedePedir: cliente.activo && !cliente.registroPendiente,
    motivo: cliente.registroPendiente ? 'Tu registro está en revisión; podrás pedir cuando el distribuidor lo apruebe.' : null,
    productos: productos.map(mapProducto),
    pedidos,
  });
});

const pedidoSchema = z.object({
  fechaDeseada: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  nota: z.string().trim().max(500).nullable(),
  lineas: z.array(z.object({ productoId: z.string().min(1), cantidad: z.number().int().min(1).max(1000) })).min(1, 'Agrega al menos un producto').max(50),
});

negocioRouter.post('/negocio/pedidos', requerirRol('NEGOCIO'), idempotencia, async (req, res) => {
  const { s, clienteId } = clienteDeSesion(req);
  const body = pedidoSchema.parse(req.body);
  const cliente = await prisma.cliente.findFirstOrThrow({ where: { id: clienteId, empresaId: s.empresaId } });
  if (!cliente.activo || cliente.registroPendiente) throw invalido('NEGOCIO_NO_APROBADO', 'Tu registro aún no está aprobado para hacer pedidos');
  const hoy = hoyEn(s.zonaHoraria);
  if (body.fechaDeseada <= hoy || body.fechaDeseada > sumarDias(hoy, 30)) throw invalido('FECHA_INVALIDA', 'Elige una fecha entre mañana y los próximos 30 días');

  const lineas = new Map<string, number>();
  for (const l of body.lineas) lineas.set(l.productoId, (lineas.get(l.productoId) ?? 0) + l.cantidad);
  const productos = await prisma.producto.findMany({ where: { id: { in: [...lineas.keys()] }, empresaId: s.empresaId, activo: true } });
  if (productos.length !== lineas.size) throw invalido('PRODUCTO_INVALIDO', 'Algún producto ya no está disponible');

  const pedido = await prisma.$transaction(async (tx) =>
    tx.pedido.create({
      data: {
        empresaId: s.empresaId,
        clienteId,
        folio: await siguienteFolio(tx, s.empresaId, 'PV'),
        origen: 'APP_NEGOCIO',
        estado: 'SOLICITADO',
        fechaCompromiso: diaADate(body.fechaDeseada),
        nota: body.nota || null,
        lineas: { create: productos.map((p) => ({ productoId: p.id, cantidad: lineas.get(p.id)!, precioUnitario: p.precioCaja })) },
      },
    }),
  );
  const total = productos.reduce((a, p) => a + lineas.get(p.id)! * aCentavos(p.precioCaja), 0);
  await crearAlerta({
    empresaId: s.empresaId,
    tipo: 'PEDIDO_CLIENTE',
    severidad: 'INFO',
    titulo: `Nuevo pedido ${pedido.folio}`,
    detalle: `${cliente.nombre} · para el ${body.fechaDeseada} · ${(total / 100).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' })}`,
  });
  res.status(201).json((await pedidosDelCliente(s.empresaId, clienteId)).find((p) => p.id === pedido.id));
});

negocioRouter.delete('/negocio/pedidos/:id', requerirRol('NEGOCIO'), async (req, res) => {
  const { s, clienteId } = clienteDeSesion(req);
  const r = await prisma.pedido.updateMany({
    where: { id: z.string().min(1).parse(req.params['id']), empresaId: s.empresaId, clienteId, estado: 'SOLICITADO' },
    data: { estado: 'CANCELADO' },
  });
  if (!r.count) throw invalido('PEDIDO_NO_CANCELABLE', 'El pedido ya fue programado en una ruta o no existe');
  res.status(204).end();
});
