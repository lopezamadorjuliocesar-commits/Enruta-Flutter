'use strict';
// La cookie de sesión debe viajar en XHR cuando la web y la API están en sitios distintos (web local + API en túnel https),
// sin cambiar el comportamiento del mismo sitio ni del HTTP local.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sessionCookie, clearCookie } = require('../src/middleware/http');

const cfg = { cookieSameSite: 'lax', cookieSecure: false };
const req = ({ origin, host = 'api.trycloudflare.com', secure = true } = {}) => ({ secure, get: (h) => ({ origin, host })[h.toLowerCase()] });
const exp = Date.now() + 3600_000;

test('web en otro sitio + API https → SameSite=None; Secure (si no, el navegador descarta la cookie y todo da 401)', () => {
  const c = sessionCookie(cfg, 'tok', { keep: true, expiresAt: exp }, req({ origin: 'http://localhost:4200' }));
  assert.match(c, /SameSite=None/); assert.match(c, /; Secure/); assert.match(c, /HttpOnly/); assert.match(c, /Path=\/api/);
  assert.match(clearCookie(cfg, req({ origin: 'http://localhost:4200' })), /SameSite=None.*Secure/);
});
test('mismo sitio (web servida desde la API/túnel) o petición sin Origin → se respeta la política configurada', () => {
  const same = sessionCookie(cfg, 'tok', { keep: false }, req({ origin: 'https://api.trycloudflare.com' }));
  assert.match(same, /SameSite=Lax/); assert.doesNotMatch(same, /Secure/);
  const none = sessionCookie(cfg, 'tok', { keep: false }, req({}));
  assert.match(none, /SameSite=Lax/);
  assert.match(sessionCookie(cfg, 'tok', { keep: false }), /SameSite=Lax/);
});
test('HTTP plano (desarrollo local) no fuerza Secure, que el navegador rechazaría', () => {
  const c = sessionCookie(cfg, 'tok', { keep: false }, req({ origin: 'http://localhost:4200', host: 'localhost:3000', secure: false }));
  assert.match(c, /SameSite=Lax/); assert.doesNotMatch(c, /Secure/);
});
test('SameSite=Strict configurado explícitamente no se debilita', () => {
  assert.match(sessionCookie({ ...cfg, cookieSameSite: 'strict' }, 'tok', { keep: false }, req({ origin: 'http://localhost:4200' })), /SameSite=Strict/);
});
