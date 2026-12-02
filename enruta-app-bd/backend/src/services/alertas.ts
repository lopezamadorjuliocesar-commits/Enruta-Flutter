import type { Prisma, SeveridadAlerta, TipoAlerta } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { replicarAlerta } from './firestore-sync';

export async function crearAlerta(data: {
  empresaId: string;
  tipo: TipoAlerta;
  severidad: SeveridadAlerta;
  titulo: string;
  detalle: string;
  rutaId?: string | null;
  corteId?: string | null;
  dispositivoId?: string | null;
  requiereAprobacion?: boolean;
}) {
  const alerta = await prisma.alerta.create({ data: data as Prisma.AlertaUncheckedCreateInput });
  await replicarAlerta(alerta);
  return alerta;
}
