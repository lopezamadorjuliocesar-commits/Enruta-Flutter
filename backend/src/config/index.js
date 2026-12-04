'use strict';
const fs = require('fs');
const path = require('path');

const BACKEND_ROOT = path.resolve(__dirname, '..', '..');

/** Una variable vacía o solo con espacios cuenta como NO definida (DT-32). */
function envStr(env, name, fallback) {
  const v = env[name];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : fallback;
}
function envInt(env, name, fallback) {
  const n = Number(envStr(env, name, ''));
  return Number.isFinite(n) && envStr(env, name, '') !== '' ? n : fallback;
}
function envBool(env, name, fallback) {
  const v = envStr(env, name, '');
  if (v === '') return fallback;
  return ['1', 'true', 'yes', 'si', 'sí', 'on'].includes(v.toLowerCase());
}

/**
 * Carga un archivo .env rellenando SOLO variables ausentes o vacías: nunca pisa un valor real
 * que ya venga del entorno, y un valor vacío del entorno (p. ej. `IDOO_API_KEY=` heredado de
 * docker-compose) no impide usar el del archivo (DT-32).
 */
function loadEnvFile(file, env = process.env) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  let parsed = {};
  try { parsed = require('dotenv').parse(text); } catch { return []; }
  const applied = [];
  for (const [k, v] of Object.entries(parsed)) {
    if (typeof env[k] !== 'string' || env[k].trim() === '') { if (v !== '') { env[k] = v; applied.push(k); } }
  }
  return applied;
}

// Token público de Mapbox (pk.*): es público por diseño, ya estaba en el repositorio. Restringirlo por URL en Mapbox.
const DEFAULT_MAPBOX_PUBLIC_TOKEN = 'pk.eyJ1IjoianVsaW9jZXNhcmxvcGV6YW1kb3IiLCJhIjoiY213YjVxcXNjMDA2czMwb2NpZTMwcDU3cSJ9.PQmJ73qmNNfrAxLN8X6tRw';
const DEV_ENCRYPTION_KEY = 'enruta-dev-only-encryption-key-change-me';
// Configuración WEB de Firebase (pública por diseño: la seguridad la dan firestore.rules y el backend). Proyecto enruta-app-f9773.
// Para usar otro proyecto, define las variables FIREBASE_WEB_* en backend/.env (Firebase Console → Configuración → Tus apps → Web).
const DEFAULT_FIREBASE_WEB = {
  apiKey: 'AIzaSyAY_p7G11MTM-axfIIzCmk6tmVM4kI1phk', authDomain: 'enruta-app-f9773.firebaseapp.com', projectId: 'enruta-app-f9773',
  storageBucket: 'enruta-app-f9773.firebasestorage.app', messagingSenderId: '107799972398', appId: '1:107799972398:web:93c5a28742e951fe0b6dbf',
};

function createConfig(env = process.env, overrides = {}) {
  const nodeEnv = envStr(env, 'NODE_ENV', 'development');
  const production = nodeEnv === 'production';
  const idooApiKey = envStr(env, 'IDOO_API_KEY', '');
  // URLs PÚBLICAS (HTTPS) con las que web, móvil y QR se encuentran desde redes distintas. Solo en desarrollo hay un valor por omisión.
  const publicWebUrl = envStr(env, 'PUBLIC_WEB_URL', production ? '' : 'http://localhost:4200').replace(/\/+$/, '');
  const publicApiUrl = envStr(env, 'PUBLIC_API_URL', production ? '' : 'http://localhost:3000').replace(/\/+$/, '');
  const cookieSecure = envBool(env, 'COOKIE_SECURE', false);
  // Web y API en dominios distintos (p. ej. Vercel + Render): la cookie de sesión necesita SameSite=None; Secure.
  const crossOrigin = !!publicWebUrl && !!publicApiUrl && originOf(publicWebUrl) !== originOf(publicApiUrl);
  const sameSite = envStr(env, 'COOKIE_SAMESITE', '').toLowerCase();
  const cfg = {
    nodeEnv, production,
    host: envStr(env, 'HOST', '0.0.0.0'),
    port: envInt(env, 'PORT', 3000),
    databaseUrl: envStr(env, 'DATABASE_URL', 'postgresql://enruta:enruta@localhost:5432/enruta'),
    dbSchema: envStr(env, 'DB_SCHEMA', 'public'),
    storageDir: envStr(env, 'STORAGE_DIR', path.join(BACKEND_ROOT, 'storage')),
    publicWebUrl,
    publicApiUrl,
    // Orígenes web autorizados (CORS): la web pública, los de CORS_ORIGINS (coma; admite comodín de subdominio: https://*.vercel.app) y, solo en desarrollo, localhost.
    corsOrigins: [...new Set([originOf(publicWebUrl), ...(production ? [] : ['http://localhost:4200', 'http://127.0.0.1:4200', 'https://*.app.github.dev']), ...envStr(env, 'CORS_ORIGINS', '').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean)].filter(Boolean))],
    cookieSecure,
    cookieSameSite: ['lax', 'strict', 'none'].includes(sameSite) ? sameSite : (crossOrigin && cookieSecure ? 'none' : 'lax'),
    sessionIdleMinutes: envInt(env, 'SESSION_IDLE_MINUTES', 12 * 60),
    sessionMaxDays: envInt(env, 'SESSION_MAX_DAYS', 7),
    sessionShortHours: envInt(env, 'SESSION_SHORT_HOURS', 12),
    bcryptCost: envInt(env, 'BCRYPT_COST', 12),
    maxFailedLogins: envInt(env, 'MAX_FAILED_LOGINS', 5),
    lockMinutes: envInt(env, 'LOCK_MINUTES', 15),
    resetTokenMinutes: envInt(env, 'RESET_TOKEN_MINUTES', 15),
    resetCooldownSeconds: envInt(env, 'RESET_COOLDOWN_SECONDS', 60),
    mfaChallengeMinutes: 5,
    rateLimit: envBool(env, 'RATE_LIMIT', true),
    loginIpMax: envInt(env, 'LOGIN_MAX_PER_IP_15MIN', 20),
    dataEncryptionKey: envStr(env, 'DATA_ENCRYPTION_KEY', production ? '' : DEV_ENCRYPTION_KEY),
    mailMode: envStr(env, 'MAIL_MODE', production ? 'smtp' : 'local').toLowerCase(),
    mailFrom: envStr(env, 'MAIL_FROM', envStr(env, 'SMTP_USER', 'EnRuta <no-reply@enruta.local>')),
    smtp: { host: envStr(env, 'SMTP_HOST', ''), port: envInt(env, 'SMTP_PORT', 587), user: envStr(env, 'SMTP_USER', ''), pass: envStr(env, 'SMTP_PASS', ''), secure: envStr(env, 'SMTP_SECURE', '') },
    rfcMode: envStr(env, 'RFC_MODE', idooApiKey ? 'idoo' : 'local').toLowerCase(),
    rfcLocalTimeoutMs: envInt(env, 'RFC_LOCAL_TIMEOUT_MS', 300),
    idoo: { apiKey: idooApiKey, baseUrl: envStr(env, 'IDOO_BASE_URL', 'https://idoo.dev/v1/valida-rfc'), timeoutMs: envInt(env, 'IDOO_TIMEOUT_MS', 30000), retries: envInt(env, 'IDOO_MAX_RETRIES', 1) },
    validationTokenMinutes: Math.ceil(envInt(env, 'RFC_VALIDATION_TTL_SECONDS', 1800) / 60),
    pacMode: envStr(env, 'PAC_MODE', 'local').toLowerCase(),
    mapboxPublicToken: envStr(env, 'MAPBOX_PUBLIC_TOKEN', DEFAULT_MAPBOX_PUBLIC_TOKEN),
    backendRoot: BACKEND_ROOT,
    // Firebase (opcional): Auth con Custom Tokens + réplica de GPS y alertas en Firestore. Sin la cuenta de servicio no se usa.
    firebaseEnabled: envBool(env, 'FIREBASE_ENABLED', true),
    firebaseCredentials: envStr(env, 'GOOGLE_APPLICATION_CREDENTIALS', './firebase-service-account.json'),
    firebaseWeb: {
      apiKey: envStr(env, 'FIREBASE_WEB_API_KEY', DEFAULT_FIREBASE_WEB.apiKey), authDomain: envStr(env, 'FIREBASE_WEB_AUTH_DOMAIN', DEFAULT_FIREBASE_WEB.authDomain),
      projectId: envStr(env, 'FIREBASE_WEB_PROJECT_ID', DEFAULT_FIREBASE_WEB.projectId), storageBucket: envStr(env, 'FIREBASE_WEB_STORAGE_BUCKET', DEFAULT_FIREBASE_WEB.storageBucket),
      messagingSenderId: envStr(env, 'FIREBASE_WEB_MESSAGING_SENDER_ID', DEFAULT_FIREBASE_WEB.messagingSenderId), appId: envStr(env, 'FIREBASE_WEB_APP_ID', DEFAULT_FIREBASE_WEB.appId),
    },
    gpsStaleSeconds: envInt(env, 'GPS_STALE_SECONDS', 120),
    gpsOfflineSeconds: envInt(env, 'GPS_OFFLINE_SECONDS', 900),
    simulatorEnabled: envBool(env, 'SIMULATOR_ENABLED', !production),
    simulatorStepSeconds: envInt(env, 'SIMULATOR_STEP_SECONDS', 5),
    queuePollMs: envInt(env, 'QUEUE_POLL_MS', 1000),
    queueLeaseSeconds: envInt(env, 'QUEUE_LEASE_SECONDS', 60),
    queueMaxAttempts: envInt(env, 'QUEUE_MAX_ATTEMPTS', 5),
    ...overrides,
  };
  return cfg;
}

/** Errores de configuración que impiden arrancar en producción. */
function validateConfig(cfg) {
  const errors = [];
  if (cfg.production && !cfg.dataEncryptionKey) errors.push('Define DATA_ENCRYPTION_KEY en producción.');
  if (cfg.production && cfg.mailMode === 'local') errors.push('MAIL_MODE=local no está permitido en producción.');
  if (!['local', 'smtp'].includes(cfg.mailMode)) errors.push('MAIL_MODE debe ser local o smtp.');
  if (cfg.production) {
    for (const [name, url] of [['PUBLIC_WEB_URL', cfg.publicWebUrl], ['PUBLIC_API_URL', cfg.publicApiUrl]]) {
      if (!url) errors.push(`Define ${name} en producción (URL pública HTTPS).`);
      else if (!/^https:\/\//i.test(url) || isLoopbackUrl(url)) errors.push(`${name} debe ser una URL pública HTTPS (recibido ${url}).`);
    }
  }
  if (cfg.cookieSameSite === 'none' && !cfg.cookieSecure) errors.push('COOKIE_SAMESITE=none exige COOKIE_SECURE=true.');
  if (!['local', 'idoo'].includes(cfg.rfcMode)) errors.push('RFC_MODE debe ser local o idoo.');
  if (!['local', 'sandbox', 'live'].includes(cfg.pacMode)) errors.push('PAC_MODE debe ser local, sandbox o live.');
  return errors;
}

function isLoopbackUrl(url) { return /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:|\/|$)/i.test(url); }
/** Origen (esquema + host + puerto) de una URL; '' si no es válida. */
function originOf(url) { try { return new URL(url).origin; } catch { return ''; } }
/** ¿Puede este origen web llamar a la API (CORS)? Sin `Origin` (móvil, curl) siempre; coincidencia exacta o comodín de subdominio. */
function isOriginAllowed(cfg, origin) {
  if (!origin) return true;
  return cfg.corsOrigins.some((allowed) => {
    if (allowed === origin) return true;
    const m = allowed.match(/^(https?:\/\/)\*\.(.+)$/i);
    return !!m && origin.toLowerCase().startsWith(m[1].toLowerCase()) && origin.toLowerCase().endsWith(`.${m[2].toLowerCase()}`);
  });
}

module.exports = { createConfig, validateConfig, loadEnvFile, envStr, isLoopbackUrl, originOf, isOriginAllowed, BACKEND_ROOT };
