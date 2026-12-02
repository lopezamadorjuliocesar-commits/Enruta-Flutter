// Formateo de fechas para la interfaz (los modelos guardan ISO; aquí se presentan).
const ZONA = 'America/Mexico_City';

export function hora(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: ZONA }).format(new Date(iso));
}

export function diaLargo(diaIso: string | null | undefined): string {
  if (!diaIso) return '';
  const d = new Date(diaIso.length === 10 ? `${diaIso}T12:00:00Z` : diaIso);
  const s = new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long', timeZone: ZONA }).format(d);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function diaCorto(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', timeZone: ZONA }).format(d).replace('.', '');
}

export function fechaHora(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('es-MX', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: ZONA,
  }).format(new Date(iso));
}

/** "hace 3 h 20 min" */
export function hace(iso: string | null | undefined): string {
  if (!iso) return '';
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 1) return 'justo ahora';
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  return `hace ${h} h${min % 60 ? ` ${min % 60} min` : ''}`;
}

/** "YYYY-MM-DD" de hoy + n días (zona de México). */
export function diaMas(n: number): string {
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const d = new Date(`${hoy}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function distancia(m: number | null | undefined): string {
  if (m == null) return '';
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}
