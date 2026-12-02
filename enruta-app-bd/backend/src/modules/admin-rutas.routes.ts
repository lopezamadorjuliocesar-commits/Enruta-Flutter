// Edición avanzada de rutas (ADMIN), optimizador y pedidos solicitados por los negocios.
//   PUT    /admin/rutas/:id            — datos generales y paradas (cualquier estado; ver reglas abajo)
//   POST   /admin/rutas/:id/reabrir    — ruta CERRADA → EN_CURSO (anula su corte)
//   POST   /admin/rutas/optimizar      — orden óptimo por calles reales (OSRM) desde la bodega
//   GET    /admin/pedidos?estado=      — pedidos (por defecto los SOLICITADOS desde la app)
//   DELETE /admin/pedidos/:id          — cancela un pedido solicitado
//
// Reglas de edición (lo cobrado/entregado no se toca):
//  - Datos generales (código, repartidor, unidad, km inicial): en cualquier estado. La fecha sólo si está PLANEADA.
//  - Paradas: se pueden agregar, quitar (sólo pendientes), reordenar y cambiar su pedido (sólo pendientes).
//    Las paradas entregadas o no entregadas se conservan tal cual; sólo cambia su posición.
//  - Ruta CERRADA: primero se reabre (se anula el corte) para modificar sus paradas.
//  - La carga de la unidad se recalcula sólo mientras la ruta está PLANEADA.
import { Router } from 'express';
import { z } from 'zod';
import { aCentavos } from '../lib/dinero';
import { conflicto, invalido, noEncontrado } from '../lib/errores';
import { diaADate, hoyEn, instanteEnZona } from '../lib/fechas';
import { mapPedidoBase } from '../lib/mapeos';
import { prisma } from '../lib/prisma';
import { requerirRol, sesion } from '../middleware/auth';
import { env } from '../config/env';
import { replicarAlerta } from '../services/firestore-sync';
import { optimizarRuta } from '../services/optimizador';
import { crearParadaConPedido, detalleRuta, paradaSchema, preciosVigentes, validarClientes } from './admin.routes';

export const adminRutasRouter = Router();
const soloAdmin = requerirRol('ADMIN');
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const coords = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

// ═════════════════════ PUT /admin/rutas/:id ═════════════════════
const editarSchema = z.object({
  codigo: z.string().trim().toUpperCase().min(1).max(20).optional(),
  fecha: dia.optional(),
  repartidorId: z.string().min(1).optional(),
  unidadId: z.string().min(1).nullable().optional(),
  kmInicial: z.number().int().min(0).max(5_000_000).nullable().optional(),
  /** Lista completa y ordenada de paradas deseadas (existentes con `id` + nuevas sin `id`). */
  paradas: z.array(paradaSchema).min(1).max(200).optional(),
  cargaExtra: z.array(z.object({ productoId: z.string().min(1), cajas: z.number().int().min(0).max(100_000) })).optional(),
});

adminRutasRouter.put('/admin/rutas/:id', soloAdmin, async (req, res) => {
  const s = sesion(req);
  const id = z.string().min(1).parse(req.params['id']);
  const body = editarSchema.parse(req.body);

  await prisma.$transaction(
    async (tx) => {
      const ruta = await tx.ruta.findFirst({
        where: { id, empresaId: s.empresaId },
        include: { paradas: { include: { pedido: true, _count: { select: { cobros: true } } } } },
      });
      if (!ruta) throw noEncontrado('Ruta');
      const fechaStr = (body.fecha ?? ruta.fecha.toISOString().slice(0, 10)) as string;
      const fecha = diaADate(fechaStr);

      // ── Datos generales ──
      if (body.fecha && body.fecha !== ruta.fecha.toISOString().slice(0, 10)) {
        if (ruta.estado !== 'PLANEADA') throw conflicto('FECHA_NO_EDITABLE', 'La fecha sólo se puede cambiar antes de iniciar la ruta');
        if (body.fecha < hoyEn(s.zonaHoraria)) throw invalido('FECHA_PASADA', 'No se puede mover una ruta a una fecha pasada');
      }
      const codigo = body.codigo ?? ruta.codigo;
      if (await tx.ruta.findFirst({ where: { empresaId: s.empresaId, codigo, fecha, id: { not: id } } })) {
        throw conflicto('RUTA_DUPLICADA', `Ya existe la ruta ${codigo} el ${fechaStr}`);
      }
      const repartidorId = body.repartidorId ?? ruta.repartidorId;
      if (body.repartidorId) {
        const rep = await tx.usuario.findFirst({ where: { id: body.repartidorId, empresaId: s.empresaId, rol: 'REPARTIDOR', activo: true } });
        if (!rep) throw invalido('REPARTIDOR_INVALIDO', 'El repartidor no existe o está inactivo');
      }
      if (await tx.ruta.findFirst({ where: { empresaId: s.empresaId, repartidorId, fecha, id: { not: id } } })) {
        throw conflicto('REPARTIDOR_OCUPADO', 'Ese repartidor ya tiene otra ruta ese día');
      }
      const unidadId = body.unidadId !== undefined ? body.unidadId : ruta.unidadId;
      if (unidadId) {
        if (body.unidadId && !(await tx.unidad.findFirst({ where: { id: unidadId, empresaId: s.empresaId, activo: true } }))) {
          throw invalido('UNIDAD_INVALIDA', 'La unidad no existe o está inactiva');
        }
        if (await tx.ruta.findFirst({ where: { empresaId: s.empresaId, unidadId, fecha, id: { not: id } } })) {
          throw conflicto('UNIDAD_OCUPADA', 'Esa unidad ya está asignada a otra ruta ese día');
        }
      }
      await tx.ruta.update({
        where: { id },
        data: { codigo, fecha, repartidorId, unidadId, ...(body.kmInicial !== undefined ? { kmInicial: body.kmInicial } : {}) },
      });

      // ── Paradas ──
      if (body.paradas) {
        if (ruta.estado === 'CERRADA') throw conflicto('RUTA_CERRADA', 'Reabre la ruta para modificar sus paradas (se anulará su corte)');
        const existentes = new Map(ruta.paradas.map((p) => [p.id, p]));
        const pedidas = new Set(body.paradas.flatMap((p) => (p.id ? [p.id] : [])));
        for (const pid of pedidas) if (!existentes.has(pid)) throw invalido('PARADA_INVALIDA', 'Una parada no pertenece a esta ruta');

        // Paradas a quitar: sólo pendientes y sin cobros.
        for (const p of ruta.paradas) {
          if (pedidas.has(p.id)) continue;
          if (p.estado !== 'PENDIENTE') throw conflicto('PARADA_RESUELTA', 'No se pueden quitar paradas ya entregadas o marcadas como no entregadas');
          if (p._count.cobros) throw conflicto('PARADA_CON_COBROS', 'No se puede quitar una parada con cobros registrados');
        }
        await validarClientes(tx, s.empresaId, body.paradas.map((p) => p.clienteId));
        const precio = await preciosVigentes(tx, s.empresaId, [
          ...body.paradas.flatMap((p) => p.lineas.map((l) => l.productoId)),
          ...(body.cargaExtra ?? []).map((c) => c.productoId),
        ]);

        for (const p of ruta.paradas) {
          if (pedidas.has(p.id)) continue;
          await tx.parada.delete({ where: { id: p.id } });
          if (p.pedido?.origen === 'APP_NEGOCIO') await tx.pedido.update({ where: { id: p.pedido.id }, data: { estado: 'SOLICITADO' } });
          else if (p.pedidoId) await tx.pedido.delete({ where: { id: p.pedidoId } });
        }

        // Liberar números de secuencia para reordenar sin chocar con el índice único.
        await tx.parada.updateMany({ where: { rutaId: id }, data: { secuencia: { increment: 10_000 } } });

        for (const [i, p] of body.paradas.entries()) {
          const actual = p.id ? existentes.get(p.id) : undefined;
          if (!actual) {
            await crearParadaConPedido(tx, { empresaId: s.empresaId, rutaId: id, fecha: fechaStr, zonaHoraria: s.zonaHoraria, secuencia: i + 1, parada: p, precio });
            continue;
          }
          if (actual.clienteId !== p.clienteId) throw invalido('CLIENTE_NO_EDITABLE', 'Para cambiar el cliente quita la parada y agrega una nueva');
          if (actual.estado !== 'PENDIENTE') {
            await tx.parada.update({ where: { id: actual.id }, data: { secuencia: i + 1 } });
            continue;
          }
          await tx.parada.update({
            where: { id: actual.id },
            data: { secuencia: i + 1, etaPlaneada: p.eta ? instanteEnZona(fechaStr, p.eta, s.zonaHoraria) : null },
          });
          if (actual.pedidoId) {
            const lineas = new Map<string, number>();
            for (const l of p.lineas) lineas.set(l.productoId, (lineas.get(l.productoId) ?? 0) + l.cantidad);
            await tx.pedidoLinea.deleteMany({ where: { pedidoId: actual.pedidoId } });
            await tx.pedido.update({
              where: { id: actual.pedidoId },
              data: {
                nota: p.nota || null,
                fechaCompromiso: fecha,
                lineas: { create: [...lineas.entries()].map(([productoId, cantidad]) => ({ productoId, cantidad, precioUnitario: precio.get(productoId)! })) },
              },
            });
          }
        }

        // Carga: se recalcula mientras la unidad no ha salido.
        if (ruta.estado === 'PLANEADA') {
          const lineas = await tx.pedidoLinea.findMany({ where: { pedido: { parada: { rutaId: id } } } });
          const carga = new Map<string, number>();
          for (const l of lineas) carga.set(l.productoId, (carga.get(l.productoId) ?? 0) + l.cantidad);
          for (const c of body.cargaExtra ?? []) carga.set(c.productoId, (carga.get(c.productoId) ?? 0) + c.cajas);
          await tx.cargaLinea.deleteMany({ where: { rutaId: id } });
          await tx.cargaLinea.createMany({ data: [...carga.entries()].filter(([, n]) => n > 0).map(([productoId, cargadas]) => ({ rutaId: id, productoId, cargadas })) });
        }
      } else if (body.fecha && ruta.estado === 'PLANEADA') {
        // Sólo cambió la fecha: mover ETAs y pedidos al nuevo día.
        for (const p of ruta.paradas) {
          if (p.etaPlaneada) {
            const hhmm = new Intl.DateTimeFormat('en-GB', { timeZone: s.zonaHoraria, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(p.etaPlaneada);
            await tx.parada.update({ where: { id: p.id }, data: { etaPlaneada: instanteEnZona(fechaStr, hhmm, s.zonaHoraria) } });
          }
          if (p.pedidoId) await tx.pedido.update({ where: { id: p.pedidoId }, data: { fechaCompromiso: fecha } });
        }
      }
    },
    { timeout: 20_000 },
  );

  res.json(await detalleRuta(s.empresaId, id));
});

// ═════════════════════ POST /admin/rutas/:id/reabrir ═════════════════════
adminRutasRouter.post('/admin/rutas/:id/reabrir', soloAdmin, async (req, res) => {
  const s = sesion(req);
  const id = z.string().min(1).parse(req.params['id']);
  const ruta = await prisma.ruta.findFirst({ where: { id, empresaId: s.empresaId }, include: { corte: true } });
  if (!ruta) throw noEncontrado('Ruta');
  if (ruta.estado !== 'CERRADA') throw conflicto('RUTA_NO_CERRADA', 'Sólo se pueden reabrir rutas cerradas');
  const ahora = new Date();
  await prisma.$transaction(async (tx) => {
    if (ruta.corte) {
      await tx.alerta.updateMany({
        where: { corteId: ruta.corte.id },
        data: { corteId: null, estado: 'RESUELTA', resueltaEn: ahora, resueltaPorId: s.usuarioId, requiereAprobacion: false },
      });
      await tx.corte.delete({ where: { id: ruta.corte.id } });
    }
    await tx.ruta.update({ where: { id }, data: { estado: 'EN_CURSO', cerradaEn: null } });
  });
  const alertas = await prisma.alerta.findMany({ where: { rutaId: id } });
  await Promise.all(alertas.map(replicarAlerta));
  res.json(await detalleRuta(s.empresaId, id));
});

// ═════════════════════ POST /admin/rutas/optimizar ═════════════════════
const optimizarSchema = z.object({
  paradas: z.array(z.object({ clave: z.string().min(1).max(100), ubicacion: coords })).min(1).max(90),
  /** Por defecto: la bodega configurada. */
  inicio: coords.optional(),
  regresar: z.boolean().default(true),
});

adminRutasRouter.post('/admin/rutas/optimizar', soloAdmin, async (req, res) => {
  const s = sesion(req);
  const body = optimizarSchema.parse(req.body);
  const config = await prisma.configuracionEmpresa.findUnique({ where: { empresaId: s.empresaId } });
  const inicio = body.inicio ?? (config?.bodegaLat != null && config.bodegaLng != null ? { lat: config.bodegaLat, lng: config.bodegaLng } : null);
  if (!inicio) throw invalido('SIN_BODEGA', 'Marca la ubicación de la bodega en Configuración → Reglas para optimizar rutas');
  const resultado = await optimizarRuta(body.paradas, { osrmUrl: env.OSRM_URL, inicio, regresar: body.regresar });
  res.json({ ...resultado, inicio, horaSalida: config?.horaSalida ?? '08:00', minutosServicio: config?.minutosServicio ?? 10 });
});

// ═════════════════════ Pedidos solicitados ═════════════════════
adminRutasRouter.get('/admin/pedidos', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const estado = z.enum(['SOLICITADO', 'PROGRAMADO', 'CANCELADO']).default('SOLICITADO').parse(req.query['estado'] || undefined);
  const pedidos = await prisma.pedido.findMany({
    where: { empresaId, estado },
    include: { cliente: { select: { id: true, nombre: true, direccion: true } }, lineas: { include: { producto: true } } },
    orderBy: [{ fechaCompromiso: 'asc' }, { creadoEn: 'asc' }],
    take: 300,
  });
  res.json(
    pedidos.map((p) => ({
      ...mapPedidoBase(p),
      cliente: p.cliente,
      lineas: p.lineas.map((l) => ({ productoId: l.productoId, sku: l.producto.sku, nombre: l.producto.nombre, cantidad: l.cantidad, precioUnitarioCentavos: aCentavos(l.precioUnitario) })),
      totalCentavos: p.lineas.reduce((a, l) => a + l.cantidad * aCentavos(l.precioUnitario), 0),
    })),
  );
});

adminRutasRouter.delete('/admin/pedidos/:id', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const r = await prisma.pedido.updateMany({ where: { id: z.string().min(1).parse(req.params['id']), empresaId, estado: 'SOLICITADO' }, data: { estado: 'CANCELADO' } });
  if (!r.count) throw conflicto('PEDIDO_NO_CANCELABLE', 'Sólo se pueden cancelar pedidos solicitados que aún no están en una ruta');
  res.status(204).end();
});
