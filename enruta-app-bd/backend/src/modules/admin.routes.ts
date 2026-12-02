// Administración (rol ADMIN): rutas, clientes y catálogo (productos, unidades, motivos).
//   GET    /admin/repartidores
//   GET    /admin/rutas?desde&hasta        · GET /admin/rutas/:id
//   POST   /admin/rutas                    · DELETE /admin/rutas/:id   (sólo rutas sin actividad)
//   GET    /admin/clientes?q&inactivos     · POST · PUT /:id · DELETE /:id (baja lógica)
//   GET    /admin/productos | unidades | motivos   · POST · PUT /:id · DELETE /:id (baja lógica)
import { Router } from 'express';
import { z } from 'zod';
import type { Cliente, Prisma } from '@prisma/client';
import { aCentavos, deCentavos } from '../lib/dinero';
import { conflicto, invalido, noEncontrado } from '../lib/errores';
import { diaADate, hoyEn, instanteEnZona, sumarDias } from '../lib/fechas';
import { mapCliente, mapMotivo, mapProducto, mapRuta, mapUnidad, resumenPedido } from '../lib/mapeos';
import { prisma, type Tx } from '../lib/prisma';
import { requerirRol, sesion } from '../middleware/auth';
import { saldosPorCliente } from '../services/cuentas';
import { siguienteFolio } from '../services/folios';

export const adminRouter = Router();
const soloAdmin = requerirRol('ADMIN');

const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha con formato YYYY-MM-DD');
const horaHHmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora con formato HH:mm');
const idParam = (v: unknown) => z.string().min(1).parse(v);

// ═════════════════════════════ Rutas ═════════════════════════════

adminRouter.get('/admin/repartidores', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const usuarios = await prisma.usuario.findMany({
    where: { empresaId, rol: 'REPARTIDOR', activo: true },
    select: { id: true, nombre: true, usuario: true },
    orderBy: { nombre: 'asc' },
  });
  res.json(usuarios);
});

async function detalleRuta(empresaId: string, rutaId: string) {
  const ruta = await prisma.ruta.findFirst({
    where: { id: rutaId, empresaId },
    include: {
      repartidor: { select: { id: true, nombre: true } },
      unidad: true,
      carga: { include: { producto: true }, orderBy: { producto: { sku: 'asc' } } },
      paradas: {
        orderBy: { secuencia: 'asc' },
        include: {
          cliente: true,
          pedido: { include: { lineas: { include: { producto: true } } } },
          entrega: { select: { folio: true, total: true, estado: true } },
          noEntrega: { include: { motivo: true } },
        },
      },
      corte: { select: { id: true, estado: true } },
    },
  });
  if (!ruta) throw noEncontrado('Ruta');
  return {
    ruta: mapRuta(ruta),
    repartidor: ruta.repartidor,
    unidad: ruta.unidad ? mapUnidad(ruta.unidad) : null,
    corte: ruta.corte,
    eliminable: esEliminable(ruta),
    carga: ruta.carga.map((c) => ({ productoId: c.productoId, sku: c.producto.sku, nombre: c.producto.nombre, cargadas: c.cargadas, contadas: c.contadas })),
    paradas: ruta.paradas.map((p) => ({
      id: p.id,
      secuencia: p.secuencia,
      estado: p.estado,
      etaPlaneada: p.etaPlaneada?.toISOString() ?? null,
      cliente: { id: p.cliente.id, nombre: p.cliente.nombre, direccion: p.cliente.direccion, ubicacion: { lat: p.cliente.lat, lng: p.cliente.lng } },
      pedido: p.pedido
        ? {
            id: p.pedido.id,
            origen: p.pedido.origen,
            folio: p.pedido.folio,
            nota: p.pedido.nota,
            ...resumenPedido(p.pedido.lineas),
            lineas: p.pedido.lineas.map((l) => ({ productoId: l.productoId, sku: l.producto.sku, nombre: l.producto.nombre, cantidad: l.cantidad, precioUnitarioCentavos: aCentavos(l.precioUnitario) })),
          }
        : null,
      entrega: p.entrega ? { folio: p.entrega.folio, estado: p.entrega.estado, totalCentavos: aCentavos(p.entrega.total) } : null,
      noEntrega: p.noEntrega ? { motivo: p.noEntrega.motivo.descripcion } : null,
    })),
  };
}

export { detalleRuta };

function esEliminable(r: { estado: string; paradas: { estado: string }[]; corte: unknown }) {
  return r.estado === 'PLANEADA' && !r.corte && r.paradas.every((p) => p.estado === 'PENDIENTE');
}

adminRouter.get('/admin/rutas', soloAdmin, async (req, res) => {
  const s = sesion(req);
  const hoy = hoyEn(s.zonaHoraria);
  const desde = dia.optional().parse(req.query['desde']) ?? sumarDias(hoy, -7);
  const hasta = dia.optional().parse(req.query['hasta']) ?? sumarDias(hoy, 14);
  const rutas = await prisma.ruta.findMany({
    where: { empresaId: s.empresaId, fecha: { gte: diaADate(desde), lte: diaADate(hasta) } },
    include: {
      repartidor: { select: { id: true, nombre: true } },
      unidad: { select: { id: true, nombre: true, placa: true } },
      paradas: { select: { estado: true, entrega: { select: { total: true } } } },
      corte: { select: { id: true, estado: true } },
    },
    orderBy: [{ fecha: 'desc' }, { codigo: 'asc' }],
  });
  res.json({
    desde,
    hasta,
    rutas: rutas.map((r) => ({
      ruta: mapRuta(r),
      repartidor: r.repartidor,
      unidad: r.unidad,
      paradas: r.paradas.length,
      resueltas: r.paradas.filter((p) => p.estado !== 'PENDIENTE').length,
      ventaCentavos: r.paradas.reduce((acc, p) => acc + (p.entrega ? aCentavos(p.entrega.total) : 0), 0),
      corte: r.corte,
      eliminable: esEliminable(r),
    })),
  });
});

adminRouter.get('/admin/rutas/:id', soloAdmin, async (req, res) => {
  res.json(await detalleRuta(sesion(req).empresaId, idParam(req.params['id'])));
});

export const paradaSchema = z.object({
  /** Parada existente (sólo al editar). */
  id: z.string().min(1).optional(),
  clienteId: z.string().min(1),
  eta: horaHHmm.nullable(),
  nota: z.string().trim().max(500).nullable(),
  /** Pedido solicitado desde la app del negocio que se asigna a esta parada. */
  pedidoId: z.string().min(1).nullable().optional(),
  lineas: z.array(z.object({ productoId: z.string().min(1), cantidad: z.number().int().min(1).max(10_000) })).min(1, 'Cada parada necesita al menos un producto'),
});

/** Une productos repetidos de una parada en una sola línea. */
function unirLineas(lineas: { productoId: string; cantidad: number }[]) {
  const m = new Map<string, number>();
  for (const l of lineas) m.set(l.productoId, (m.get(l.productoId) ?? 0) + l.cantidad);
  return [...m.entries()].map(([productoId, cantidad]) => ({ productoId, cantidad }));
}

/** Valida productos activos y devuelve su precio vigente. */
export async function preciosVigentes(tx: Tx, empresaId: string, productoIds: string[]) {
  const ids = [...new Set(productoIds)];
  const productos = await tx.producto.findMany({ where: { id: { in: ids }, empresaId, activo: true } });
  if (productos.length !== ids.length) throw invalido('PRODUCTO_INVALIDO', 'Algún producto no existe o está dado de baja');
  return new Map<string, Prisma.Decimal>(productos.map((p) => [p.id, p.precioCaja]));
}

/**
 * Crea (o toma un pedido solicitado por el negocio) y la parada correspondiente.
 * Precio = precio vigente del producto al momento de programar.
 */
export async function crearParadaConPedido(
  tx: Tx,
  args: { empresaId: string; rutaId: string; fecha: string; zonaHoraria: string; secuencia: number; parada: z.infer<typeof paradaSchema>; precio: Map<string, Prisma.Decimal> },
) {
  const { parada: p, precio } = args;
  const lineas = unirLineas(p.lineas).map((l) => ({ ...l, precioUnitario: precio.get(l.productoId)! }));
  let pedidoId: string;
  if (p.pedidoId) {
    const pedido = await tx.pedido.findFirst({ where: { id: p.pedidoId, empresaId: args.empresaId, clienteId: p.clienteId, estado: 'SOLICITADO' } });
    if (!pedido) throw invalido('PEDIDO_INVALIDO', 'El pedido ya no está disponible para asignar (¿cancelado o ya programado?)');
    await tx.pedidoLinea.deleteMany({ where: { pedidoId: pedido.id } });
    await tx.pedido.update({
      where: { id: pedido.id },
      data: { estado: 'PROGRAMADO', fechaCompromiso: diaADate(args.fecha), nota: p.nota || pedido.nota, lineas: { create: lineas } },
    });
    pedidoId = pedido.id;
  } else {
    const pedido = await tx.pedido.create({
      data: {
        empresaId: args.empresaId,
        clienteId: p.clienteId,
        folio: await siguienteFolio(tx, args.empresaId, 'PV'),
        origen: 'PREVENTA',
        estado: 'PROGRAMADO',
        fechaCompromiso: diaADate(args.fecha),
        nota: p.nota || null,
        lineas: { create: lineas },
      },
    });
    pedidoId = pedido.id;
  }
  return tx.parada.create({
    data: {
      rutaId: args.rutaId,
      clienteId: p.clienteId,
      pedidoId,
      secuencia: args.secuencia,
      etaPlaneada: p.eta ? instanteEnZona(args.fecha, p.eta, args.zonaHoraria) : null,
    },
  });
}

/** Clientes activos y aprobados. */
export async function validarClientes(tx: Tx, empresaId: string, ids: string[]) {
  if (new Set(ids).size !== ids.length) throw invalido('CLIENTE_REPETIDO', 'Un cliente no puede aparecer dos veces en la misma ruta');
  const clientes = await tx.cliente.findMany({ where: { id: { in: ids }, empresaId, activo: true }, select: { id: true, nombre: true, registroPendiente: true } });
  if (clientes.length !== new Set(ids).size) throw invalido('CLIENTE_INVALIDO', 'Algún cliente no existe o está dado de baja');
  const pendiente = clientes.find((c) => c.registroPendiente);
  if (pendiente) throw invalido('CLIENTE_SIN_APROBAR', `${pendiente.nombre} aún no está aprobado; apruébalo en Clientes`);
}

const crearRutaSchema = z.object({
  codigo: z.string().trim().toUpperCase().min(1).max(20),
  fecha: dia,
  repartidorId: z.string().min(1),
  unidadId: z.string().min(1).nullable(),
  paradas: z
    .array(
      paradaSchema,
    )
    .min(1, 'La ruta necesita al menos una parada')
    .max(200),
  cargaExtra: z.array(z.object({ productoId: z.string().min(1), cajas: z.number().int().min(0).max(100_000) })).default([]),
});

adminRouter.post('/admin/rutas', soloAdmin, async (req, res) => {
  const s = sesion(req);
  const body = crearRutaSchema.parse(req.body);
  if (body.fecha < hoyEn(s.zonaHoraria)) throw invalido('FECHA_PASADA', 'No se pueden crear rutas en fechas pasadas');


  const rutaId = await prisma.$transaction(async (tx) => {
    const fecha = diaADate(body.fecha);
    if (await tx.ruta.findFirst({ where: { empresaId: s.empresaId, codigo: body.codigo, fecha } })) {
      throw conflicto('RUTA_DUPLICADA', `Ya existe la ruta ${body.codigo} el ${body.fecha}`);
    }
    const repartidor = await tx.usuario.findFirst({ where: { id: body.repartidorId, empresaId: s.empresaId, rol: 'REPARTIDOR', activo: true } });
    if (!repartidor) throw invalido('REPARTIDOR_INVALIDO', 'El repartidor no existe o está inactivo');
    if (await tx.ruta.findFirst({ where: { empresaId: s.empresaId, repartidorId: repartidor.id, fecha } })) {
      throw conflicto('REPARTIDOR_OCUPADO', `${repartidor.nombre} ya tiene una ruta asignada el ${body.fecha}`);
    }
    if (body.unidadId) {
      const unidad = await tx.unidad.findFirst({ where: { id: body.unidadId, empresaId: s.empresaId, activo: true } });
      if (!unidad) throw invalido('UNIDAD_INVALIDA', 'La unidad no existe o está inactiva');
      if (await tx.ruta.findFirst({ where: { empresaId: s.empresaId, unidadId: unidad.id, fecha } })) {
        throw conflicto('UNIDAD_OCUPADA', `La unidad ${unidad.placa} ya está asignada a otra ruta el ${body.fecha}`);
      }
    }

    await validarClientes(tx, s.empresaId, body.paradas.map((p) => p.clienteId));
    const precio = await preciosVigentes(tx, s.empresaId, [...body.paradas.flatMap((p) => p.lineas.map((l) => l.productoId)), ...body.cargaExtra.map((c) => c.productoId)]);

    // Carga = suma de lo pedido + excedente indicado por el admin.
    const carga = new Map<string, number>();
    for (const p of body.paradas) for (const l of p.lineas) carga.set(l.productoId, (carga.get(l.productoId) ?? 0) + l.cantidad);
    for (const c of body.cargaExtra) carga.set(c.productoId, (carga.get(c.productoId) ?? 0) + c.cajas);

    const ruta = await tx.ruta.create({
      data: {
        empresaId: s.empresaId,
        codigo: body.codigo,
        fecha,
        repartidorId: repartidor.id,
        unidadId: body.unidadId,
        carga: { create: [...carga.entries()].filter(([, n]) => n > 0).map(([productoId, cargadas]) => ({ productoId, cargadas })) },
      },
    });

    for (const [i, p] of body.paradas.entries()) {
      await crearParadaConPedido(tx, { empresaId: s.empresaId, rutaId: ruta.id, fecha: body.fecha, zonaHoraria: s.zonaHoraria, secuencia: i + 1, parada: p, precio });
    }
    return ruta.id;
  });

  res.status(201).json(await detalleRuta(s.empresaId, rutaId));
});

adminRouter.delete('/admin/rutas/:id', soloAdmin, async (req, res) => {
  const s = sesion(req);
  const ruta = await prisma.ruta.findFirst({
    where: { id: idParam(req.params['id']), empresaId: s.empresaId },
    include: { paradas: { select: { estado: true, pedidoId: true, pedido: { select: { origen: true } } } }, corte: { select: { id: true } } },
  });
  if (!ruta) throw noEncontrado('Ruta');
  if (!esEliminable(ruta)) {
    throw conflicto('RUTA_CON_ACTIVIDAD', 'Sólo se pueden eliminar rutas que no se han iniciado ni tienen entregas registradas');
  }
  const cobros = await prisma.cobro.count({ where: { parada: { rutaId: ruta.id } } });
  if (cobros > 0) throw conflicto('RUTA_CON_ACTIVIDAD', 'La ruta tiene cobros registrados');

  await prisma.$transaction(async (tx) => {
    await tx.alerta.updateMany({ where: { rutaId: ruta.id }, data: { rutaId: null } });
    await tx.posicionGps.deleteMany({ where: { rutaId: ruta.id } });
    await tx.parada.deleteMany({ where: { rutaId: ruta.id } });
    // Pedidos de preventa se borran; los hechos desde la app vuelven a "por programar".
    const deApp = ruta.paradas.flatMap((p) => (p.pedidoId && p.pedido?.origen === 'APP_NEGOCIO' ? [p.pedidoId] : []));
    const otros = ruta.paradas.flatMap((p) => (p.pedidoId && p.pedido?.origen !== 'APP_NEGOCIO' ? [p.pedidoId] : []));
    if (deApp.length) await tx.pedido.updateMany({ where: { id: { in: deApp } }, data: { estado: 'SOLICITADO' } });
    if (otros.length) await tx.pedido.deleteMany({ where: { id: { in: otros } } });
    await tx.ruta.delete({ where: { id: ruta.id } }); // CargaLinea se borra en cascada
  });
  res.status(204).end();
});

// ═════════════════════════════ Clientes ═════════════════════════════

const DIAS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'] as const;
const clienteSchema = z.object({
  codigo: z.string().trim().toUpperCase().max(20).nullable().optional(),
  nombre: z.string().trim().min(2).max(120),
  direccion: z.string().trim().min(3).max(200),
  colonia: z.string().trim().max(120).default(''),
  ubicacion: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
  canal: z.string().trim().min(1).max(60).default('Tienda tradicional'),
  diasVisita: z.array(z.enum(DIAS)).default([]),
  horaCierre: horaHHmm.nullable().default(null),
  contactoNombre: z.string().trim().max(120).default(''),
  contactoTelefono: z.string().trim().max(40).default(''),
  limiteCreditoCentavos: z.number().int().min(0).max(1_000_000_000).default(0),
  rfc: z.string().trim().toUpperCase().regex(/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/, 'RFC con formato inválido').nullable().default(null),
  email: z.string().trim().email('Correo inválido').nullable().default(null),
  codigoPostal: z.string().trim().regex(/^\d{5}$/, 'Código postal de 5 dígitos').nullable().default(null),
});

const mapClienteAdmin = (c: Cliente, saldo: number) => ({ ...mapCliente(c), activo: c.activo, saldoCentavos: saldo });

async function siguienteCodigoCliente(tx: Tx, empresaId: string) {
  const n = await tx.cliente.count({ where: { empresaId } });
  for (let i = n + 1; ; i++) {
    const codigo = `C${String(i).padStart(3, '0')}`;
    if (!(await tx.cliente.findFirst({ where: { empresaId, codigo }, select: { id: true } }))) return codigo;
  }
}

adminRouter.get('/admin/clientes', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const q = z.string().trim().max(100).optional().parse(req.query['q']);
  const inactivos = req.query['inactivos'] === 'true';
  const pendientes = req.query['pendientes'] === 'true';
  const clientes = await prisma.cliente.findMany({
    where: {
      empresaId,
      ...(inactivos ? {} : { activo: true }),
      ...(pendientes ? { registroPendiente: true } : {}),
      ...(q
        ? { OR: [{ nombre: { contains: q, mode: 'insensitive' } }, { codigo: { contains: q, mode: 'insensitive' } }, { direccion: { contains: q, mode: 'insensitive' } }] }
        : {}),
    },
    orderBy: [{ registroPendiente: 'desc' }, { activo: 'desc' }, { nombre: 'asc' }],
    take: 500,
  });
  const saldos = await saldosPorCliente(prisma, empresaId, clientes.map((c) => c.id));
  res.json(clientes.map((c) => mapClienteAdmin(c, saldos.get(c.id) ?? 0)));
});

function datosCliente(b: z.infer<typeof clienteSchema>) {
  return {
    nombre: b.nombre,
    direccion: b.direccion,
    colonia: b.colonia,
    lat: b.ubicacion.lat,
    lng: b.ubicacion.lng,
    canal: b.canal,
    diasVisita: b.diasVisita,
    horaCierre: b.horaCierre,
    contactoNombre: b.contactoNombre,
    contactoTelefono: b.contactoTelefono,
    limiteCredito: deCentavos(b.limiteCreditoCentavos),
    rfc: b.rfc,
    email: b.email,
    codigoPostal: b.codigoPostal,
  };
}

adminRouter.post('/admin/clientes', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const body = clienteSchema.parse(req.body);
  const cliente = await prisma.$transaction(async (tx) => {
    const codigo = body.codigo || (await siguienteCodigoCliente(tx, empresaId));
    if (await tx.cliente.findFirst({ where: { empresaId, codigo } })) throw conflicto('CODIGO_DUPLICADO', `Ya existe un cliente con código ${codigo}`);
    return tx.cliente.create({ data: { empresaId, codigo, ...datosCliente(body) } });
  });
  res.status(201).json(mapClienteAdmin(cliente, 0));
});

adminRouter.put('/admin/clientes/:id', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const id = idParam(req.params['id']);
  const body = clienteSchema.extend({ activo: z.boolean().optional() }).parse(req.body);
  const actual = await prisma.cliente.findFirst({ where: { id, empresaId } });
  if (!actual) throw noEncontrado('Cliente');
  if (body.codigo && body.codigo !== actual.codigo && (await prisma.cliente.findFirst({ where: { empresaId, codigo: body.codigo } }))) {
    throw conflicto('CODIGO_DUPLICADO', `Ya existe un cliente con código ${body.codigo}`);
  }
  const cliente = await prisma.$transaction(async (tx) => {
    const c = await tx.cliente.update({
      where: { id },
      data: { ...datosCliente(body), ...(body.codigo ? { codigo: body.codigo } : {}), ...(body.activo !== undefined ? { activo: body.activo } : {}) },
    });
    if (body.activo === true && !actual.activo) await tx.usuario.updateMany({ where: { clienteId: id }, data: { activo: true } });
    return c;
  });
  const saldos = await saldosPorCliente(prisma, empresaId, [id]);
  res.json(mapClienteAdmin(cliente, saldos.get(id) ?? 0));
});

/** Aprueba un negocio que se registró desde la app. */
adminRouter.post('/admin/clientes/:id/aprobar', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const id = idParam(req.params['id']);
  const r = await prisma.cliente.updateMany({ where: { id, empresaId, registroPendiente: true }, data: { registroPendiente: false, activo: true } });
  if (!r.count) throw conflicto('SIN_REGISTRO_PENDIENTE', 'El cliente no tiene un registro pendiente de aprobación');
  await prisma.usuario.updateMany({ where: { clienteId: id }, data: { activo: true } });
  const c = await prisma.cliente.findUniqueOrThrow({ where: { id } });
  const saldos = await saldosPorCliente(prisma, empresaId, [id]);
  res.json(mapClienteAdmin(c, saldos.get(id) ?? 0));
});

adminRouter.delete('/admin/clientes/:id', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const id = idParam(req.params['id']);
  const cliente = await prisma.cliente.findFirst({ where: { id, empresaId } });
  if (!cliente) throw noEncontrado('Cliente');
  const pendientes = await prisma.parada.count({ where: { clienteId: id, estado: 'PENDIENTE', ruta: { estado: { not: 'CERRADA' } } } });
  if (pendientes) throw conflicto('CLIENTE_CON_VISITAS', `El cliente tiene ${pendientes} visita(s) programada(s); quítalo de esas rutas primero`);
  await prisma.$transaction([
    prisma.cliente.update({ where: { id }, data: { activo: false } }),
    prisma.usuario.updateMany({ where: { clienteId: id }, data: { activo: false } }),
  ]);
  res.status(204).end();
});

// ═════════════════════════════ Catálogo ═════════════════════════════

// ── Productos ──
const productoSchema = z.object({
  sku: z.string().trim().toUpperCase().min(1).max(30),
  nombre: z.string().trim().min(2).max(120),
  precioCajaCentavos: z.number().int().min(0).max(100_000_000),
  claveProdServSat: z.string().trim().regex(/^\d{8}$/, 'Clave SAT de 8 dígitos').nullable().optional(),
  claveUnidadSat: z.string().trim().toUpperCase().min(1).max(5).optional(),
  pesoKgCaja: z.number().min(0).max(10_000).optional(),
});

adminRouter.get('/admin/productos', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const productos = await prisma.producto.findMany({ where: { empresaId }, orderBy: [{ activo: 'desc' }, { sku: 'asc' }] });
  res.json(productos.map((p) => ({ ...mapProducto(p), activo: p.activo })));
});

adminRouter.post('/admin/productos', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const b = productoSchema.parse(req.body);
  if (await prisma.producto.findFirst({ where: { empresaId, sku: b.sku } })) throw conflicto('SKU_DUPLICADO', `Ya existe el SKU ${b.sku}`);
  const p = await prisma.producto.create({
    data: {
      empresaId, sku: b.sku, nombre: b.nombre, precioCaja: deCentavos(b.precioCajaCentavos),
      claveProdServSat: b.claveProdServSat ?? null, claveUnidadSat: b.claveUnidadSat ?? 'XBX', pesoKgCaja: b.pesoKgCaja ?? 0,
    },
  });
  res.status(201).json({ ...mapProducto(p), activo: p.activo });
});

adminRouter.put('/admin/productos/:id', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const id = idParam(req.params['id']);
  const b = productoSchema.partial().extend({ activo: z.boolean().optional() }).parse(req.body);
  const actual = await prisma.producto.findFirst({ where: { id, empresaId } });
  if (!actual) throw noEncontrado('Producto');
  if (b.sku && b.sku !== actual.sku && (await prisma.producto.findFirst({ where: { empresaId, sku: b.sku } }))) {
    throw conflicto('SKU_DUPLICADO', `Ya existe el SKU ${b.sku}`);
  }
  // Cambiar el precio no altera pedidos existentes (cada línea guarda su precio).
  const p = await prisma.producto.update({
    where: { id },
    data: {
      ...(b.sku ? { sku: b.sku } : {}),
      ...(b.nombre ? { nombre: b.nombre } : {}),
      ...(b.precioCajaCentavos !== undefined ? { precioCaja: deCentavos(b.precioCajaCentavos) } : {}),
      ...(b.activo !== undefined ? { activo: b.activo } : {}),
      ...(b.claveProdServSat !== undefined ? { claveProdServSat: b.claveProdServSat } : {}),
      ...(b.claveUnidadSat !== undefined ? { claveUnidadSat: b.claveUnidadSat } : {}),
      ...(b.pesoKgCaja !== undefined ? { pesoKgCaja: b.pesoKgCaja } : {}),
    },
  });
  res.json({ ...mapProducto(p), activo: p.activo });
});

adminRouter.delete('/admin/productos/:id', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const r = await prisma.producto.updateMany({ where: { id: idParam(req.params['id']), empresaId }, data: { activo: false } });
  if (!r.count) throw noEncontrado('Producto');
  res.status(204).end();
});

// ── Unidades ──
const unidadSchema = z.object({
  nombre: z.string().trim().min(2).max(80),
  placa: z.string().trim().toUpperCase().min(2).max(20),
  kilometraje: z.number().int().min(0).max(5_000_000),
  permisoSict: z.string().trim().toUpperCase().max(10).nullable().optional(),
  numPermisoSict: z.string().trim().max(50).nullable().optional(),
  configVehicular: z.string().trim().toUpperCase().max(10).nullable().optional(),
  pesoBrutoVehicularTon: z.number().min(0).max(200).nullable().optional(),
  anioModelo: z.number().int().min(1950).max(2100).nullable().optional(),
  aseguradoraRespCivil: z.string().trim().max(120).nullable().optional(),
  polizaRespCivil: z.string().trim().max(60).nullable().optional(),
  polizaVigencia: dia.nullable().optional(),
});
const unidadDb = <T extends { polizaVigencia?: string | null }>(b: T) => ({
  ...b,
  ...(b.polizaVigencia !== undefined ? { polizaVigencia: b.polizaVigencia ? diaADate(b.polizaVigencia) : null } : {}),
});

adminRouter.get('/admin/unidades', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const unidades = await prisma.unidad.findMany({ where: { empresaId }, orderBy: [{ activo: 'desc' }, { nombre: 'asc' }] });
  res.json(unidades.map((u) => ({ ...mapUnidad(u), activo: u.activo })));
});

adminRouter.post('/admin/unidades', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const b = unidadSchema.parse(req.body);
  if (await prisma.unidad.findFirst({ where: { empresaId, placa: b.placa } })) throw conflicto('PLACA_DUPLICADA', `Ya existe la unidad ${b.placa}`);
  const u = await prisma.unidad.create({ data: { empresaId, ...unidadDb(b) } });
  res.status(201).json({ ...mapUnidad(u), activo: u.activo });
});

adminRouter.put('/admin/unidades/:id', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const id = idParam(req.params['id']);
  const b = unidadSchema.partial().extend({ activo: z.boolean().optional() }).parse(req.body);
  const actual = await prisma.unidad.findFirst({ where: { id, empresaId } });
  if (!actual) throw noEncontrado('Unidad');
  if (b.placa && b.placa !== actual.placa && (await prisma.unidad.findFirst({ where: { empresaId, placa: b.placa } }))) {
    throw conflicto('PLACA_DUPLICADA', `Ya existe la unidad ${b.placa}`);
  }
  const u = await prisma.unidad.update({ where: { id }, data: unidadDb(b) });
  res.json({ ...mapUnidad(u), activo: u.activo });
});

adminRouter.delete('/admin/unidades/:id', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const id = idParam(req.params['id']);
  const enUso = await prisma.ruta.count({ where: { empresaId, unidadId: id, estado: { not: 'CERRADA' } } });
  if (enUso) throw conflicto('UNIDAD_EN_USO', 'La unidad está asignada a una ruta abierta');
  const r = await prisma.unidad.updateMany({ where: { id, empresaId }, data: { activo: false } });
  if (!r.count) throw noEncontrado('Unidad');
  res.status(204).end();
});

// ── Motivos ──
const motivoSchema = z.object({
  tipo: z.enum(['DIFERENCIA_PRODUCTO', 'NO_ENTREGA', 'INCIDENCIA']),
  descripcion: z.string().trim().min(2).max(120),
  orden: z.number().int().min(0).max(1000).default(100),
});
const claveDe = (texto: string) =>
  texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 40) || 'MOTIVO';

adminRouter.get('/admin/motivos', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const motivos = await prisma.catalogoMotivo.findMany({ where: { empresaId }, orderBy: [{ tipo: 'asc' }, { activo: 'desc' }, { orden: 'asc' }] });
  res.json(motivos.map((m) => ({ ...mapMotivo(m), activo: m.activo })));
});

adminRouter.post('/admin/motivos', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const b = motivoSchema.parse(req.body);
  let clave = claveDe(b.descripcion);
  for (let i = 2; await prisma.catalogoMotivo.findFirst({ where: { empresaId, tipo: b.tipo, clave } }); i++) clave = `${claveDe(b.descripcion)}_${i}`;
  const m = await prisma.catalogoMotivo.create({ data: { empresaId, tipo: b.tipo, clave, descripcion: b.descripcion, orden: b.orden } });
  res.status(201).json({ ...mapMotivo(m), activo: m.activo });
});

adminRouter.put('/admin/motivos/:id', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const id = idParam(req.params['id']);
  const b = motivoSchema.omit({ tipo: true }).partial().extend({ activo: z.boolean().optional() }).parse(req.body);
  const r = await prisma.catalogoMotivo.updateMany({ where: { id, empresaId }, data: b });
  if (!r.count) throw noEncontrado('Motivo');
  const m = await prisma.catalogoMotivo.findUniqueOrThrow({ where: { id } });
  res.json({ ...mapMotivo(m), activo: m.activo });
});

adminRouter.delete('/admin/motivos/:id', soloAdmin, async (req, res) => {
  const { empresaId } = sesion(req);
  const r = await prisma.catalogoMotivo.updateMany({ where: { id: idParam(req.params['id']), empresaId }, data: { activo: false } });
  if (!r.count) throw noEncontrado('Motivo');
  res.status(204).end();
});
