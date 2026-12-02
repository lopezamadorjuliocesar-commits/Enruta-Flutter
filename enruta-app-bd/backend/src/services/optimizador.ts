// backend/src/services/optimizador.ts
// Optimización del orden de visita con OSRM (servicio "trip", perfil de auto).
// OSRM usa la red vial de OpenStreetMap: respeta calles de un solo sentido, vueltas prohibidas
// y accesos, por lo que el orden y las distancias corresponden a recorridos reales en auto.
// Si el servidor OSRM no responde, se calcula un orden APROXIMADO (vecino más cercano + 2-opt
// en línea recta) y se avisa explícitamente que no respeta el sentido de las calles.
// Sin dependencias de Prisma para poder probarse de forma aislada.

export interface Punto {
  lat: number;
  lng: number;
}

export interface ParadaOptimizar {
  /** Identificador libre (ej. id de cliente o índice). */
  clave: string;
  ubicacion: Punto;
}

export interface ResultadoOptimizacion {
  metodo: 'OSRM' | 'APROXIMADO';
  /** Claves en el orden óptimo de visita. */
  orden: string[];
  /** Por parada (en orden): distancia y tiempo de manejo desde la parada anterior (o desde el inicio). */
  tramos: { clave: string; distanciaM: number; duracionS: number }[];
  /** Tramo de regreso al inicio (null si no se pidió regreso). */
  regreso: { distanciaM: number; duracionS: number } | null;
  distanciaTotalM: number;
  duracionManejoS: number;
  /** Trazo para dibujar en el mapa (por calles con OSRM; línea recta en modo aproximado). */
  geometria: Punto[];
  aviso: string | null;
}

export interface OpcionesOptimizacion {
  osrmUrl: string;
  inicio: Punto;
  regresar: boolean;
  timeoutMs?: number;
  /** Para pruebas: implementación de fetch. */
  fetchImpl?: typeof fetch;
}

const VEL_APROX_KMH = 22;

export async function optimizarRuta(paradas: ParadaOptimizar[], op: OpcionesOptimizacion): Promise<ResultadoOptimizacion> {
  if (paradas.length === 0) {
    return { metodo: 'OSRM', orden: [], tramos: [], regreso: null, distanciaTotalM: 0, duracionManejoS: 0, geometria: [op.inicio], aviso: null };
  }
  try {
    return await conOsrm(paradas, op);
  } catch (e) {
    const motivo = e instanceof Error ? e.message : String(e);
    const r = aproximado(paradas, op);
    r.aviso = `No se pudo usar el servidor de ruteo (${motivo}). Orden APROXIMADO en línea recta: no respeta el sentido de las calles.`;
    return r;
  }
}

// ───────── OSRM ─────────
interface OsrmTrip {
  code: string;
  message?: string;
  waypoints?: { waypoint_index: number; trips_index: number }[];
  trips?: { distance: number; duration: number; legs: { distance: number; duration: number }[]; geometry: { type: string; coordinates: [number, number][] } }[];
}

async function conOsrm(paradas: ParadaOptimizar[], op: OpcionesOptimizacion): Promise<ResultadoOptimizacion> {
  const puntos = [op.inicio, ...paradas.map((p) => p.ubicacion)];
  const coords = puntos.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  // roundtrip=true + source=first: sale del inicio, visita todo y vuelve. Si no se pide regreso,
  // se descarta el último tramo (OSRM sólo admite destino libre con viaje redondo).
  const url = `${op.osrmUrl.replace(/\/$/, '')}/trip/v1/driving/${coords}?roundtrip=true&source=first&geometries=geojson&overview=full&steps=false`;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), op.timeoutMs ?? 15_000);
  let cuerpo: OsrmTrip;
  try {
    const resp = await (op.fetchImpl ?? fetch)(url, { signal: ctrl.signal, headers: { 'User-Agent': 'EnRuta/1.0 (proyecto escolar)' } });
    if (!resp.ok) throw new Error(`OSRM respondió HTTP ${resp.status}`);
    cuerpo = (await resp.json()) as OsrmTrip;
  } finally {
    clearTimeout(t);
  }
  if (cuerpo.code !== 'Ok' || !cuerpo.trips?.length || !cuerpo.waypoints) throw new Error(`OSRM: ${cuerpo.code}${cuerpo.message ? ' · ' + cuerpo.message : ''}`);
  if (cuerpo.trips.length > 1) throw new Error('OSRM: hay paradas sin conexión vial entre sí');

  const trip = cuerpo.trips[0]!;
  // waypoints[i] corresponde a puntos[i]; waypoint_index es su posición dentro del viaje.
  const porPosicion: number[] = new Array(puntos.length);
  cuerpo.waypoints.forEach((w, i) => (porPosicion[w.waypoint_index] = i));
  if (porPosicion[0] !== 0) throw new Error('OSRM no inició en la bodega');

  const orden: string[] = [];
  const tramos: ResultadoOptimizacion['tramos'] = [];
  for (let pos = 1; pos < puntos.length; pos++) {
    const parada = paradas[porPosicion[pos]! - 1]!;
    const leg = trip.legs[pos - 1]!;
    orden.push(parada.clave);
    tramos.push({ clave: parada.clave, distanciaM: Math.round(leg.distance), duracionS: Math.round(leg.duration) });
  }
  const ultimo = trip.legs[puntos.length - 1];
  const regreso = op.regresar && ultimo ? { distanciaM: Math.round(ultimo.distance), duracionS: Math.round(ultimo.duration) } : null;
  let geometria = trip.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));
  if (!op.regresar && ultimo) geometria = recortarRegreso(geometria, paradas[porPosicion[puntos.length - 1]! - 1]!.ubicacion);

  return {
    metodo: 'OSRM',
    orden,
    tramos,
    regreso,
    distanciaTotalM: tramos.reduce((a, t2) => a + t2.distanciaM, 0) + (regreso?.distanciaM ?? 0),
    duracionManejoS: tramos.reduce((a, t2) => a + t2.duracionS, 0) + (regreso?.duracionS ?? 0),
    geometria,
    aviso: null,
  };
}

/** Corta el trazo en el punto más cercano a la última parada (quita el regreso a la bodega). */
function recortarRegreso(geom: Punto[], ultima: Punto): Punto[] {
  let mejor = geom.length - 1;
  let dMin = Infinity;
  // Se busca desde el final hacia atrás para no cortar en un paso previo por la misma calle.
  for (let i = geom.length - 1; i >= 0; i--) {
    const d = distanciaM(geom[i]!, ultima);
    if (d < dMin) {
      dMin = d;
      mejor = i;
    }
    if (dMin < 15) break;
  }
  return geom.slice(0, mejor + 1);
}

// ───────── Respaldo aproximado ─────────
export function distanciaM(a: Punto, b: Punto): number {
  const R = 6_371_000;
  const rad = (g: number) => (g * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function aproximado(paradas: ParadaOptimizar[], op: Pick<OpcionesOptimizacion, 'inicio' | 'regresar'>): ResultadoOptimizacion {
  const pts = [op.inicio, ...paradas.map((p) => p.ubicacion)];
  const d = (i: number, j: number) => distanciaM(pts[i]!, pts[j]!);
  // Vecino más cercano desde el inicio (índice 0).
  const ruta = [0];
  const pendientes = new Set(paradas.map((_, i) => i + 1));
  while (pendientes.size) {
    const actual = ruta[ruta.length - 1]!;
    let mejor = -1;
    for (const j of pendientes) if (mejor < 0 || d(actual, j) < d(actual, mejor)) mejor = j;
    ruta.push(mejor);
    pendientes.delete(mejor);
  }
  // 2-opt (el inicio fijo en la posición 0; con o sin regreso).
  const costo = (r: number[]) => r.reduce((a, v, k) => (k ? a + d(r[k - 1]!, v) : a), 0) + (op.regresar ? d(r[r.length - 1]!, 0) : 0);
  let mejoro = true;
  let mejorCosto = costo(ruta);
  for (let vueltas = 0; mejoro && vueltas < 50; vueltas++) {
    mejoro = false;
    for (let i = 1; i < ruta.length - 1; i++) {
      for (let k = i + 1; k < ruta.length; k++) {
        const candidata = [...ruta.slice(0, i), ...ruta.slice(i, k + 1).reverse(), ...ruta.slice(k + 1)];
        const c = costo(candidata);
        if (c < mejorCosto - 1e-6) {
          ruta.splice(0, ruta.length, ...candidata);
          mejorCosto = c;
          mejoro = true;
        }
      }
    }
  }
  const seg = (m: number) => Math.round((m / 1000 / VEL_APROX_KMH) * 3600);
  const tramos = ruta.slice(1).map((idx, k) => {
    const m = Math.round(d(ruta[k]!, idx));
    return { clave: paradas[idx - 1]!.clave, distanciaM: m, duracionS: seg(m) };
  });
  const regresoM = op.regresar ? Math.round(d(ruta[ruta.length - 1]!, 0)) : 0;
  const regreso = op.regresar ? { distanciaM: regresoM, duracionS: seg(regresoM) } : null;
  const geometria = [...ruta.map((i) => pts[i]!), ...(op.regresar ? [pts[0]!] : [])];
  return {
    metodo: 'APROXIMADO',
    orden: tramos.map((t) => t.clave),
    tramos,
    regreso,
    distanciaTotalM: tramos.reduce((a, t) => a + t.distanciaM, 0) + regresoM,
    duracionManejoS: tramos.reduce((a, t) => a + t.duracionS, 0) + (regreso?.duracionS ?? 0),
    geometria,
    aviso: null,
  };
}
