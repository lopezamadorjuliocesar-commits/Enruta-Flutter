import { Prisma } from '@prisma/client';
import { aCentavos } from '../lib/dinero';
import { diaADate } from '../lib/fechas';
import type { Tx } from '../lib/prisma';

/** Documentos con saldo pendiente de un cliente. */
export function documentosPendientes(tx: Tx, empresaId: string, clienteId: string) {
  return tx.documento.findMany({
    where: { empresaId, clienteId, estado: { in: ['PENDIENTE', 'PARCIAL'] }, saldo: { gt: 0 } },
    orderBy: [{ vencimiento: 'asc' }, { fecha: 'asc' }],
  });
}

/** Estado de cuenta: saldo, documentos vencidos y crédito disponible. */
export async function cuentaCliente(tx: Tx, empresaId: string, cliente: { id: string; limiteCredito: Prisma.Decimal }, hoy: string) {
  const docs = await documentosPendientes(tx, empresaId, cliente.id);
  const hoyDate = diaADate(hoy);
  const saldo = docs.reduce((s, d) => s + aCentavos(d.saldo), 0);
  const limite = aCentavos(cliente.limiteCredito);
  return {
    saldoCentavos: saldo,
    documentosVencidos: docs.filter((d) => d.vencimiento && d.vencimiento < hoyDate).length,
    limiteCreditoCentavos: limite,
    disponibleCentavos: Math.max(0, limite - saldo),
  };
}

/** Saldo pendiente por cliente (para listas). */
export async function saldosPorCliente(tx: Tx, empresaId: string, clienteIds: string[]): Promise<Map<string, number>> {
  if (!clienteIds.length) return new Map();
  const filas = await tx.documento.groupBy({
    by: ['clienteId'],
    where: { empresaId, clienteId: { in: clienteIds }, estado: { in: ['PENDIENTE', 'PARCIAL'] } },
    _sum: { saldo: true },
  });
  return new Map(filas.map((f) => [f.clienteId, aCentavos(f._sum.saldo)]));
}
