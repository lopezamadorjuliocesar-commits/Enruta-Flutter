'use strict';
// Operación desde redes distintas: URLs públicas HTTPS, CORS por origen/comodín y cookie entre dominios (sin IPs de red local).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createConfig, validateConfig, isOriginAllowed } = require('../src/config');

const prod = (extra = {}) => ({ NODE_ENV: 'production', DATA_ENCRYPTION_KEY: 'k'.repeat(32), MAIL_MODE: 'smtp', ...extra });

test('en producción PUBLIC_WEB_URL y PUBLIC_API_URL son obligatorias, HTTPS y no locales', () => {
  assert.match(validateConfig(createConfig(prod())).join('|'), /PUBLIC_WEB_URL[\s\S]*PUBLIC_API_URL/);
  const local = validateConfig(createConfig(prod({ PUBLIC_WEB_URL: 'http://localhost:4200', PUBLIC_API_URL: 'http://api.example.com' }))).join('|');
  assert.match(local, /PUBLIC_WEB_URL debe ser una URL pública HTTPS/); assert.match(local, /PUBLIC_API_URL debe ser una URL pública HTTPS/);
  assert.deepEqual(validateConfig(createConfig(prod({ PUBLIC_WEB_URL: 'https://app.enruta.example', PUBLIC_API_URL: 'https://api.enruta.example', COOKIE_SECURE: 'true' }))), []);
});

test('CORS: la web pública y los CORS_ORIGINS (con comodín de subdominio) pueden llamar; localhost solo en desarrollo', () => {
  const cfg = createConfig(prod({ PUBLIC_WEB_URL: 'https://app.enruta.example/', PUBLIC_API_URL: 'https://api.enruta.example', CORS_ORIGINS: 'https://*.vercel.app, https://panel.otro.mx/' }));
  assert.deepEqual(cfg.corsOrigins.slice(0, 1), ['https://app.enruta.example']);
  for (const ok of [undefined, 'https://app.enruta.example', 'https://enruta-git-x.vercel.app', 'https://panel.otro.mx']) assert.equal(isOriginAllowed(cfg, ok), true, String(ok));
  for (const no of ['http://localhost:4200', 'https://evil.example', 'https://vercel.app', 'https://x.vercel.app.evil.com', 'http://app.enruta.example']) assert.equal(isOriginAllowed(cfg, no), false, no);
  assert.equal(isOriginAllowed(createConfig({}), 'http://localhost:4200'), true, 'desarrollo');
});

test('cookie de sesión: SameSite=None; Secure cuando web y API están en dominios distintos', () => {
  const split = createConfig(prod({ PUBLIC_WEB_URL: 'https://app.enruta.example', PUBLIC_API_URL: 'https://api.otro.example', COOKIE_SECURE: 'true' }));
  assert.equal(split.cookieSameSite, 'none');
  const h = require('../src/middleware/http'); assert.match(h.sessionCookie(split, 'tok', { keep: false }), /SameSite=None; Secure/);
  assert.equal(createConfig(prod({ PUBLIC_WEB_URL: 'https://enruta.example', PUBLIC_API_URL: 'https://enruta.example', COOKIE_SECURE: 'true' })).cookieSameSite, 'lax');
  assert.match(validateConfig({ ...split, cookieSecure: false }).join('|'), /COOKIE_SAMESITE=none exige COOKIE_SECURE/);
});
