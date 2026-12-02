// Reportes (SUPERVISOR / ADMIN). Rango ?desde=YYYY-MM-DD&hasta=YYYY-MM-DD (por defecto últimos 7 días, máx. 366).
//   GET /admin/reportes/ventas     — venta por día, ruta, repartidor, producto y cliente
//   GET /admin/reportes/cobranza   — antigüedad de saldos (al día de hoy) y cobros del periodo
//   GET /admin/reportes/entregas   — efectividad, no entregas y faltantes por motivo, incidencias
import { Router, type Request } from 'express';
import { z } from 'zod';
import { aCentavos } from '../lib/dinero';
import { invalido } from '../lib/errores';
import { diaADate, hoyEn, rangoInstantes, sumarDias } from '../lib/fechas';
import { prisma } from '../lib/prisma';
import { requerirRol, sesion } from '../middleware/auth';

export const reportesRouter = Router();
reportesRouter.use('/admin/reportes', requerirRol('SUPERVISOR', 'ADMIN'));

const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

function rango(req: Request) {
  const s = sesion(req);
  const hoy = hoyEn(s.zonaHoraria);
  const hasta = dia.optional().parse(req.query['hasta']) ?? hoy;
  const desde = dia.optional().parse(req.query['desde']) ?? sumarDias(hasta, -6);
  if (desde > hasta) throw invalido('RANGO_INVALIDO', '"desde" no puede ser posterior a "hasta"');
  if (diaADate(hasta).getTime() - diaADate(desde).getTime() > 366 * 86_400_000) throw invalido('RANGO_INVALIDO', 'El rango máximo es de un año');
  return { s, hoy, desde, hasta, instantes: rangoInstantes(desde, hasta, s.zonaHoraria) };
}

/** Agrupa y suma; devuelve las filas ordenadas de mayor a menor por el campo `orden`. */
function agrupar<T, K extends string>(items: T[], clave: (t: T) => K, sumar: (acc: Record<string, number>, t: T) => void, orden: string) {
  const m = new Map<K, Record<string, number>>();
  for (const it of items) {
    const k = clave(it);
    const acc = m.get(k) ?? {};
    sumar(acc, it);
    m.set(k, acc);
  }
  return [...m.entries()]
    .map(([k, v]) => ({ clave: k, n: (campo: string): number => v[campo] ?? 0 }))
    .sort((a, b) => b.n(orden) - a.n(orden));
}
const sumar = (acc: Record<string, number>, campo: string, n: number) => {
  acc[campo] = (acc[campo] ?? 0) + n;
};

// ───────── Ventas ─────────
reportesRouter.get('/admin/reportes/ventas', async (req, res) => {
  const { s, desde, hasta, instantes } = rango(req);
  const entregas = await prisma.entrega.findMany({
    where: { empresaId: s.empresaId, registradaEn: instantes },
    include: {
      lineas: { include: { producto: { select: { sku: true, nombre: true } } } },
      parada: { include: { ruta: { include: { repartidor: { select: { nombre: true } } } }, cliente: { select: { nombre: true } } } },
    },
  });
  const venta = (e: (typeof entregas)[number]) => aCentavos(e.total);
  const ventaTotal = entregas.reduce((a, e) => a + venta(e), 0);
  const base = (acc: Record<string, number>, e: (typeof entregas)[number]) => {
    sumar(acc, 'ventaCentavos', venta(e));
    sumar(acc, 'entregas', 1);
  };

  // Serie diaria completa (incluye días sin venta).
  const porDiaMap = new Map(agrupar(entregas, (e) => hoyEn(s.zonaHoraria, e.registradaEn), base, 'ventaCentavos').map((f) => [f.clave, f]));
  const porDia = [];
  for (let d = desde; d <= hasta; d = sumarDias(d, 1)) {
    const f = porDiaMap.get(d);
    porDia.push({ dia: d, ventaCentavos: f?.n('ventaCentavos') ?? 0, entregas: f?.n('entregas') ?? 0 });
  }

  const lineas = entregas.flatMap((e) => e.lineas);
  res.json({
    desde,
    hasta,
    totales: {
      ventaCentavos: ventaTotal,
      entregas: entregas.length,
      cajas: lineas.reduce((a, l) => a + l.cantidadEntregada, 0),
      ticketPromedioCentavos: entregas.length ? Math.round(ventaTotal / entregas.length) : 0,
    },
    porDia,
    porRuta: agrupar(entregas, (e) => e.parada.ruta.codigo, base, 'ventaCentavos').map((f) => ({ ruta: f.clave, ventaCentavos: f.n('ventaCentavos'), entregas: f.n('entregas') })),
    porRepartidor: agrupar(entregas, (e) => e.parada.ruta.repartidor.nombre, base, 'ventaCentavos').map((f) => ({ repartidor: f.clave, ventaCentavos: f.n('ventaCentavos'), entregas: f.n('entregas') })),
    porProducto: agrupar(
      lineas,
      (l) => `${l.producto.sku} · ${l.producto.nombre}`,
      (acc, l) => {
        sumar(acc, 'cajas', l.cantidadEntregada);
        sumar(acc, 'ventaCentavos', l.cantidadEntregada * aCentavos(l.precioUnitario));
      },
      'ventaCentavos',
    ).map((f) => ({ producto: f.clave, cajas: f.n('cajas'), ventaCentavos: f.n('ventaCentavos') })),
    porCliente: agrupar(entregas, (e) => e.parada.cliente.nombre, base, 'ventaCentavos')
      .slice(0, 15)
      .map((f) => ({ cliente: f.clave, ventaCentavos: f.n('ventaCentavos'), entregas: f.n('entregas') })),
  });
});

// ───────── Cobranza ─────────
reportesRouter.get('/admin/reportes/cobranza', async (req, res) => {
  const { s, hoy, desde, hasta, instantes } = rango(req);
  const [docs, cobros] = await Promise.all([
    prisma.documento.findMany({
      where: { empresaId: s.empresaId, estado: { in: ['PENDIENTE', 'PARCIAL'] }, saldo: { gt: 0 } },
      include: { cliente: { select: { id: true, nombre: true, limiteCredito: true } } },
    }),
    prisma.cobro.findMany({ where: { empresaId: s.empresaId, registradoEn: instantes }, select: { forma: true, aplicado: true } }),
  ]);

  const hoyMs = diaADate(hoy).getTime();
  const tramo = (venc: Date | null) => {
    if (!venc || venc.getTime() >= hoyMs) return 'corrienteCentavos';
    const dias = Math.round((hoyMs - venc.getTime()) / 86_400_000);
    return dias <= 7 ? 'vencido1a7Centavos' : dias <= 30 ? 'vencido8a30Centavos' : 'vencidoMas30Centavos';
  };
  const clientes = new Map<string, { cliente: string; limiteCreditoCentavos: number; saldoCentavos: number; corrienteCentavos: number; vencido1a7Centavos: number; vencido8a30Centavos: number; vencidoMas30Centavos: number; documentos: number }>();
  for (const d of docs) {
    const c = clientes.get(d.clienteId) ?? {
      cliente: d.cliente.nombre,
      limiteCreditoCentavos: aCentavos(d.cliente.limiteCredito),
      saldoCentavos: 0, corrienteCentavos: 0, vencido1a7Centavos: 0, vencido8a30Centavos: 0, vencidoMas30Centavos: 0, documentos: 0,
    };
    const saldo = aCentavos(d.saldo);
    c.saldoCentavos += saldo;
    c[tramo(d.vencimiento)] += saldo;
    c.documentos += 1;
    clientes.set(d.clienteId, c);
  }
  const filas = [...clientes.values()].sort((a, b) => b.saldoCentavos - a.saldoCentavos);
  const total = (k: keyof (typeof filas)[number]) => filas.reduce((a, f) => a + (f[k] as number), 0);

  res.json({
    corte: hoy,
    desde,
    hasta,
    totales: {
      saldoCentavos: total('saldoCentavos'),
      corrienteCentavos: total('corrienteCentavos'),
      vencido1a7Centavos: total('vencido1a7Centavos'),
      vencido8a30Centavos: total('vencido8a30Centavos'),
      vencidoMas30Centavos: total('vencidoMas30Centavos'),
      clientesConSaldo: filas.length,
    },
    clientes: filas,
    cobrosPeriodo: agrupar(cobros, (c) => c.forma, (acc, c) => {
      sumar(acc, 'importeCentavos', aCentavos(c.aplicado));
      sumar(acc, 'cobros', 1);
    }, 'importeCentavos').map((f) => ({ forma: f.clave, importeCentavos: f.n('importeCentavos'), cobros: f.n('cobros') })),
  });
});

// ───────── Entregas / efectividad ─────────
reportesRouter.get('/admin/reportes/entregas', async (req, res) => {
  const { s, desde, hasta, instantes } = rango(req);
  const [paradas, incidencias] = await Promise.all([
    prisma.parada.findMany({
      where: { ruta: { empresaId: s.empresaId, fecha: { gte: diaADate(desde), lte: diaADate(hasta) } } },
      include: {
        ruta: { select: { codigo: true } },
        entrega: { include: { lineas: { include: { motivoFaltante: { select: { descripcion: true } } } } } },
        noEntrega: { include: { motivo: { select: { descripcion: true } } } },
      },
    }),
    prisma.incidencia.findMany({ where: { empresaId: s.empresaId, creadaEn: instantes }, include: { motivo: { select: { descripcion: true } } } }),
  ]);

  const completas = paradas.filter((p) => p.entrega?.estado === 'COMPLETA').length;
  const parciales = paradas.filter((p) => p.entrega?.estado === 'PARCIAL').length;
  const noEntregadas = paradas.filter((p) => p.estado === 'NO_ENTREGADA').length;
  const pendientes = paradas.filter((p) => p.estado === 'PENDIENTE').length;
  const resueltas = paradas.length - pendientes;
  const lineas = paradas.flatMap((p) => p.entrega?.lineas ?? []);
  const pedidas = lineas.reduce((a, l) => a + l.cantidadPedida, 0);
  const faltantes = lineas.filter((l) => l.cantidadEntregada < l.cantidadPedida);

  res.json({
    desde,
    hasta,
    totales: {
      paradas: paradas.length,
      completas,
      parciales,
      noEntregadas,
      pendientes,
      efectividadPct: resueltas ? Math.round(((completas + parciales) / resueltas) * 1000) / 10 : 0,
      cajasPedidas: pedidas,
      cajasFaltantes: faltantes.reduce((a, l) => a + l.cantidadPedida - l.cantidadEntregada, 0),
      incidencias: incidencias.length,
    },
    porRuta: agrupar(paradas, (p) => p.ruta.codigo, (acc, p) => {
      sumar(acc, 'paradas', 1);
      if (p.estado === 'ENTREGADA') sumar(acc, 'entregadas', 1);
      if (p.estado === 'NO_ENTREGADA') sumar(acc, 'noEntregadas', 1);
    }, 'paradas').map((f) => ({ ruta: f.clave, paradas: f.n('paradas'), entregadas: f.n('entregadas'), noEntregadas: f.n('noEntregadas') })),
    noEntregaPorMotivo: agrupar(paradas.filter((p) => p.noEntrega), (p) => p.noEntrega!.motivo.descripcion, (acc) => sumar(acc, 'casos', 1), 'casos').map((f) => ({ motivo: f.clave, casos: f.n('casos') })),
    faltantesPorMotivo: agrupar(faltantes, (l) => l.motivoFaltante?.descripcion ?? 'Sin motivo', (acc, l) => sumar(acc, 'cajas', l.cantidadPedida - l.cantidadEntregada), 'cajas').map((f) => ({ motivo: f.clave, cajas: f.n('cajas') })),
    incidenciasPorMotivo: agrupar(incidencias, (i) => i.motivo.descripcion, (acc) => sumar(acc, 'casos', 1), 'casos').map((f) => ({ motivo: f.clave, casos: f.n('casos') })),
  });
});
