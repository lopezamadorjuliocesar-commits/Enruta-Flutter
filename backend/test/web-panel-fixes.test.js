'use strict';
// CORS (preflight con x-enruta-background / Idempotency-Key / PUT / PATCH desde Codespaces), cotización sin items, carga de ruta idempotente,
// guardado de producto y QR de vinculación con URL HTTPS pública.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('./helpers');
const { setupField } = require('./field');

let app;
test.before(async () => { app = await startApp(); });
test.after(async () => { await app.stop(); await app.cleanup(); });

const CODESPACES = 'https://congenial-train-6r4xw4xgpqrc4rjr-4200.app.github.dev';
const preflight = (path, method, headers) => fetch(app.baseUrl + path, { method: 'OPTIONS', headers: { Origin: CODESPACES, 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': headers } });

test('CORS: preflight de /api/session con x-enruta-background, y PUT/PATCH con Idempotency-Key, desde *.app.github.dev', async () => {
  for (const [path, method, hdrs] of [['/api/session', 'GET', 'x-enruta-background,x-enruta-client'], ['/api/products/abc', 'PUT', 'content-type,x-enruta-client'], ['/api/products/abc', 'PATCH', 'content-type,x-enruta-client,idempotency-key'], ['/api/routes/abc/load', 'POST', 'content-type,x-enruta-client,idempotency-key']]) {
    const r = await preflight(path, method, hdrs);
    assert.equal(r.status, 204, `${method} ${path}`);
    assert.equal(r.headers.get('access-control-allow-origin'), CODESPACES);
    assert.equal(r.headers.get('access-control-allow-credentials'), 'true');
    const allowH = (r.headers.get('access-control-allow-headers') || '').toLowerCase(); for (const h of hdrs.split(',')) assert.ok(allowH.includes(h), `${h} permitido`);
    assert.ok(/PUT/.test(r.headers.get('access-control-allow-methods')) && /PATCH/.test(r.headers.get('access-control-allow-methods')));
  }
  const evil = await fetch(app.baseUrl + '/api/session', { method: 'OPTIONS', headers: { Origin: 'https://evil.example.com', 'Access-Control-Request-Method': 'GET' } });
  assert.equal(evil.headers.get('access-control-allow-origin'), null, 'un origen no autorizado no recibe CORS');
});

test('cotización: sin items → 200 vacío; separadores flexibles; cantidades inválidas siguen siendo 422', async () => {
  const f = await setupField(app, { name: 'Cotiza SA', start: false }); const a = f.admin.client; const p = f.products[0];
  await a.put(`/api/products/${p.id}`, { price: 10 });
  for (const q of ['', '?items=', '?clientId=&items=', `?clientId=${f.clients[0].id}`]) { const r = await a.get(`/api/pricing/quote${q}`); assert.equal(r.status, 200, q); assert.deepEqual(r.body.lines, []); assert.equal(r.body.totalCents, 0); }
  const ok = await a.get(`/api/pricing/quote?clientId=${f.clients[0].id}&items=${p.id}:2`); assert.equal(ok.status, 200); assert.equal(ok.body.totalCents, 2000);
  assert.equal((await a.get(`/api/pricing/quote?items=${p.id}`)).body.lines[0].qty, 1, 'sin cantidad = 1');
  assert.equal((await a.get(`/api/pricing/quote?items=${p.id}:0`)).status, 422); assert.equal((await a.get(`/api/pricing/quote?items=${p.id}:abc`)).status, 422);
});

test('carga de ruta: con Idempotency-Key el reintento devuelve lo mismo sin volver a descontar; sin clave sigue funcionando', async () => {
  const f = await setupField(app, { name: 'Carga SA' }); const a = f.admin.client; const p = f.products[0];
  await a.post('/api/inventory/adjust', { productId: p.id, set: 50 });
  const h = { 'Idempotency-Key': 'carga-web-0001' };
  const r1 = await a.post(`/api/routes/${f.route.id}/load`, { lines: [{ productId: p.id, qty: 5 }] }, { headers: h }); assert.equal(r1.status, 201, r1.text);
  const r2 = await a.post(`/api/routes/${f.route.id}/load`, { lines: [{ productId: p.id, qty: 5 }] }, { headers: h }); assert.equal(r2.status, 201); assert.equal(r2.headers.get('idempotent-replay'), 'true'); assert.deepEqual(r2.body, r1.body);
  assert.equal((await a.get(`/api/routes/${f.route.id}/load`)).body[0].loaded, 5, 'no se cargó dos veces');
  assert.equal((await a.post(`/api/routes/${f.route.id}/load`, { lines: [{ productId: p.id, qty: 1 }] })).status, 201, 'clientes sin clave siguen funcionando');
});

test('PUT /products/:id guarda con precio numérico, descripción numérica y campos vacíos', async () => {
  const f = await setupField(app, { name: 'Producto SA', start: false }); const a = f.admin.client; const p = f.products[0];
  const r = await a.put(`/api/products/${p.id}`, { name: 'Aceite 900 ml', category: 'Abarrotes', description: '5', price: 5, status: 'ACTIVE' });
  assert.equal(r.status, 200, r.text); assert.equal(r.body.price, 5); assert.equal(r.body.description, '5');
  const r2 = await a.put(`/api/products/${p.id}`, { name: 'Aceite 900 ml', category: null, description: null, price: null, status: 'ACTIVE' }); assert.equal(r2.status, 200); assert.equal(r2.body.price, null);
  assert.equal((await a.patch(`/api/products/${p.id}`, { name: 'x' })).status, 404, 'PATCH no existe como ruta: no debe tumbar el servidor');
});

test('QR de vinculación: la URL HTTPS pública sale del túnel/panel aunque PUBLIC_API_URL no esté configurada', async () => {
  const f = await setupField(app, { name: 'Qr SA', start: false }); const a = f.admin.client;
  const tunnel = { 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'ranked-carried.trycloudflare.com', Origin: CODESPACES };
  const q = await a.post('/api/devices/link-qr', {}, { headers: tunnel }); assert.equal(q.status, 201, q.text);
  assert.equal(q.body.apiUrl, 'https://ranked-carried.trycloudflare.com');
  assert.match(q.body.linkUrl, /^https:\/\/congenial-train-6r4xw4xgpqrc4rjr-4200\.app\.github\.dev\/repartidor\/vincular#t=/);
  assert.ok(q.body.linkUrl.includes(encodeURIComponent('https://ranked-carried.trycloudflare.com')));
  const net = await a.get('/api/system/network', { headers: tunnel }); assert.equal(net.body.publicApiUrl, 'https://ranked-carried.trycloudflare.com');
  const plain = await a.post('/api/devices/link-qr', {}); assert.ok(plain.status === 201); assert.ok(plain.body.apiUrl.startsWith('http://'), 'sin HTTPS disponible se informa el valor configurado (el panel avisa que no es pública)');
});
