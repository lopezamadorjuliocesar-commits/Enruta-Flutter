import type { Coordenadas } from './tipos';

/** "YYYY-MM-DD" del día actual en una zona horaria IANA. */
export function hoyEn(zonaHoraria: string, ahora = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zonaHoraria, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ahora);
}

/** "YYYY-MM-DD" → Date a medianoche UTC (formato que Prisma usa para columnas @db.Date). */
export function diaADate(dia: string): Date {
  return new Date(`${dia}T00:00:00.000Z`);
}

/** Date de una columna @db.Date → "YYYY-MM-DD". */
export function dateADia(d: Date | null | undefined): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

export function sumarDias(dia: string, dias: number): string {
  const d = diaADate(dia);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Distancia en metros entre dos coordenadas (Haversine). */
export function distanciaMetros(a: Coordenadas, b: Coordenadas): number {
  const R = 6_371_000;
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

/** Instante UTC de una hora local ("YYYY-MM-DD" + "HH:mm") en una zona IANA. */
export function instanteEnZona(dia: string, hhmm: string, zonaHoraria: string): Date {
  const [y, m, d] = dia.split('-').map(Number) as [number, number, number];
  const [h, mi] = hhmm.split(':').map(Number) as [number, number];
  const supuesto = Date.UTC(y, m - 1, d, h, mi);
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: zonaHoraria, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    })
      .formatToParts(new Date(supuesto))
      .map((p) => [p.type, p.value]),
  );
  const comoUtc = Date.UTC(+partes['year']!, +partes['month']! - 1, +partes['day']!, +partes['hour']!, +partes['minute']!);
  return new Date(supuesto - (comoUtc - supuesto));
}

/** Rango [desde 00:00, hasta+1 00:00) en la zona de la empresa, para filtrar timestamps. */
export function rangoInstantes(desde: string, hasta: string, zonaHoraria: string) {
  return { gte: instanteEnZona(desde, '00:00', zonaHoraria), lt: instanteEnZona(sumarDias(hasta, 1), '00:00', zonaHoraria) };
}
