/**
 * Configuración PÚBLICA del cliente. No contiene claves ni tokens:
 *  - La API se resuelve en tiempo de ejecución desde `public/enruta-config.js` (`window.ENRUTA_CONFIG.apiUrl`, p. ej. https://api.tu-dominio.com),
 *    sin recompilar y sin IPs de red local. Vacío ⇒ misma URL que sirve la web (`/api`; en desarrollo, con el proxy de `ng serve`: proxy.conf.js).
 *  - El token público de Mapbox y las URLs públicas para el QR las entrega el backend (`/api/system/*`) y se cargan al iniciar (ver NetworkInfo).
 */
declare global { interface Window { ENRUTA_CONFIG?: { apiUrl?: string } } }

/** Origen público de la API ('' = mismo origen). Acepta la URL con o sin el sufijo `/api`. */
function resolveApiOrigin(): string {
  const raw = typeof window !== 'undefined' ? window.ENRUTA_CONFIG?.apiUrl : undefined;
  return typeof raw === 'string' ? raw.trim().replace(/\/+$/, '').replace(/\/api$/i, '') : '';
}
export const API_ORIGIN = resolveApiOrigin();
export const API_BASE = `${API_ORIGIN}/api`;

/** Versión de la app del repartidor que se informa al servidor (X-Client-Version); el servidor puede exigir una mínima (426). */
export const CLIENT_VERSION = '1.0.0';
