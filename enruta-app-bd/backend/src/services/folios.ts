import type { Tx } from '../lib/prisma';

/** Siguiente folio consecutivo de una serie, dentro de una transacción (ej. "F-8842"). */
export async function siguienteFolio(tx: Tx, empresaId: string, serie: string): Promise<string> {
  const f = await tx.folio.upsert({
    where: { empresaId_serie: { empresaId, serie } },
    create: { empresaId, serie, siguiente: 2 },
    update: { siguiente: { increment: 1 } },
  });
  return `${serie}-${f.siguiente - 1}`;
}
