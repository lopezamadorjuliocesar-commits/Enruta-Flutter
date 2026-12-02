// backend/src/services/firestore-sync.ts
// Réplica en Firestore de lo que la torre de control necesita en tiempo real:
//   empresas/{empresaId}/alertas/{alertaId}
//   empresas/{empresaId}/posiciones/{usuarioId}   (última posición por repartidor)
// PostgreSQL sigue siendo la fuente de verdad; si Firebase no está configurado esto no hace nada.
import { firestore } from '../lib/firebase-admin';

/**
 * Máximo que una petición espera a Firestore. Si Firestore no responde (sin internet, API sin habilitar),
 * la escritura sigue en segundo plano y la petición responde con lo ya guardado en PostgreSQL;
 * sin este límite el SDK reintenta durante minutos y la app móvil se queda esperando.
 */
const ESPERA_MAX_MS = 3000;

async function replicar(descripcion: string, escritura: Promise<unknown>): Promise<void> {
  let reloj: NodeJS.Timeout | undefined;
  const limite = new Promise<'tiempo'>((r) => { reloj = setTimeout(() => r('tiempo'), ESPERA_MAX_MS); });
  const resultado = escritura.then(
    () => 'ok' as const,
    (e: unknown) => { console.warn(`Firestore: no se pudo replicar ${descripcion}`, e); return 'error' as const; },
  );
  if ((await Promise.race([resultado, limite])) === 'tiempo') {
    console.warn(`Firestore: ${descripcion} tarda más de ${ESPERA_MAX_MS / 1000} s; se termina en segundo plano.`);
  }
  clearTimeout(reloj);
}

export async function replicarAlerta(alerta: {
  id: string;
  empresaId: string;
  tipo: string;
  severidad: string;
  titulo: string;
  detalle: string;
  rutaId: string | null;
  corteId: string | null;
  requiereAprobacion: boolean;
  estado: string;
  creadaEn: Date;
  resueltaEn: Date | null;
}) {
  if (!firestore) return;
  await replicar(
    `la alerta ${alerta.id}`,
    firestore.doc(`empresas/${alerta.empresaId}/alertas/${alerta.id}`).set({
      ...alerta,
      creadaEn: alerta.creadaEn.toISOString(),
      resueltaEn: alerta.resueltaEn ? alerta.resueltaEn.toISOString() : null,
    }),
  );
}

export async function replicarPosicion(p: {
  id: string;
  empresaId: string;
  usuarioId: string;
  rutaId: string | null;
  unidadId: string | null;
  lat: number;
  lng: number;
  precisionMetros: number | null;
  registradaEn: Date;
}) {
  if (!firestore) return;
  await replicar(
    `la posición de ${p.usuarioId}`,
    firestore.doc(`empresas/${p.empresaId}/posiciones/${p.usuarioId}`).set({
      id: p.id,
      empresaId: p.empresaId,
      usuarioId: p.usuarioId,
      rutaId: p.rutaId,
      unidadId: p.unidadId,
      ubicacion: { lat: p.lat, lng: p.lng },
      precisionMetros: p.precisionMetros,
      registradaEn: p.registradaEn.toISOString(),
    }),
  );
}
