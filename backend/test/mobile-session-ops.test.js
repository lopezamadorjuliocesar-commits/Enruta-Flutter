'use strict';
// Operación completa del repartidor con la sesión iniciada por código de empresa + correo + PIN (sin vincular el dispositivo por QR):
// ruta, inventario a bordo, entrega/fallida, cobro, corte en vivo y cierre de ruta.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startApp } = require('./helpers');
const { setupField, PNG } = require('./field');

let app; let f; let token;
const call = (method, path, body, { key = crypto.randomUUID(), raw = false, headers = {} } = {}) => fetch(app.baseUrl + path, {
  method, headers: { Authorization: `Bearer ${token}`, 'X-EnRuta-Client': 'mobile', ...(raw ? { 'Content-Type': 'image/png' } : { 'Content-Type': 'application/json' }), ...(method !== 'GET' ? { 'Idempotency-Key': key } : {}), ...headers },
  body: body === undefined ? undefined : (raw ? body : JSON.stringify(body)),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

test.before(async () => {
  app = await startApp();
  f = await setupField(app, { start: false });
  await f.admin.client.post('/api/inventory/adjust', { productId: f.products[0].id, set: 100 });
  await f.admin.client.post(`/api/routes/${f.route.id}/load`, { lines: [{ productId: f.products[0].id, qty: 20 }] });
  await f.admin.client.post(`/api/users/${f.op.user.id}/pin`, { pin: '7351' });
  const code = f.admin.session.company.code;
  token = (await fetch(app.baseUrl + '/api/mobile/v1/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyCode: code, email: f.op.email, pin: '7351' }) }).then((r) => r.json())).token;
  assert.ok(token);
});
test.after(async () => { await app.stop(); await app.cleanup(); });

test('sin dispositivo vinculado: la sesión PIN ve su ruta con paradas, el catálogo con precios y los motivos de incidencia', async () => {
  const routes = await call('GET', '/api/mobile/v1/routes'); assert.equal(routes.status, 200, JSON.stringify(routes.body));
  assert.equal(routes.body.length, 1); assert.equal(routes.body[0].id, f.route.id); assert.deepEqual(routes.body[0].stops.map((s) => s.name), ['Cliente 1', 'Cliente 2']);
  const cat = (await call('GET', '/api/mobile/v1/products')).body; assert.equal(cat.find((p) => p.sku === 'AGU').priceCents, 1000);
  assert.ok((await call('GET', '/api/mobile/v1/incident-reasons')).body.some((x) => x.code === 'CLIENT_CLOSED'));
  assert.equal((await call('GET', '/api/mobile/v1/routes/' + f.route.id + '/load')).body.load[0].remaining, 20);
  // el pull de la sesión PIN trae lo operativo completo: ruta con paradas, inventario a bordo y catálogo con precios
  const pull = (await call('GET', '/api/v1/sync/pull')).body;
  assert.deepEqual(pull.routes.map((r) => r.id), [f.route.id]); assert.equal(pull.routes[0].stops.length, 2);
  assert.deepEqual(pull.inventory.map((i) => [i.routeId, i.load[0].remaining]), [[f.route.id, 20]]);
  assert.equal(pull.catalog.find((p) => p.sku === 'AGU').priceCents, 1000);
  // sin sesión sigue siendo 401; una sesión web (sin PIN) sin dispositivo sigue exigiendo dispositivo
  assert.equal((await fetch(app.baseUrl + '/api/mobile/v1/routes')).status, 401);
  assert.equal((await f.op.client.get('/api/mobile/v1/routes')).body.code, 'DEVICE_REQUIRED');
});

test('jornada completa: iniciar, entregar y cobrar al primer cliente, fallida en el segundo, corte en vivo e inventario a bordo descontado', async () => {
  const id = f.route.id; const A = f.clients[0].id; const B = f.clients[1].id; const agua = f.products[0].id;
  assert.equal((await call('POST', `/api/mobile/v1/routes/${id}/start`, {})).status, 200);
  const va = (await call('POST', `/api/mobile/v1/routes/${id}/stops/${A}/arrive`, { ...f.here(0) })).body; assert.ok(va.id, JSON.stringify(va));
  const d = await call('POST', `/api/mobile/v1/visits/${va.id}/delivery`, { lines: [{ productId: agua, qtyPlanned: 5, qtyDelivered: 5 }] }); assert.equal(d.status, 201, JSON.stringify(d.body)); assert.equal(d.body.status, 'DELIVERED'); assert.equal(d.body.totalCents, 5000);
  assert.equal((await call('POST', `/api/mobile/v1/visits/${va.id}/payments`, { method: 'CASH', amountCents: 5000 })).status, 201);
  assert.equal((await call('POST', `/api/mobile/v1/visits/${va.id}/evidences?kind=signature`, PNG, { raw: true })).status, 201);
  assert.equal((await call('POST', `/api/mobile/v1/visits/${va.id}/close`, {})).body.status, 'CLOSED');
  const mid = (await call('GET', `/api/mobile/v1/routes/${id}/summary`)).body;
  assert.deepEqual([mid.summary.delivered, mid.cashCents, mid.stops.done, mid.stops.pending, mid.load[0].sold, mid.load[0].remaining], [1, 5000, 1, 1, 5, 15], 'el stock a bordo baja con cada entrega');
  // segundo cliente: no entregado con motivo de incidencia
  const vb = (await call('POST', `/api/mobile/v1/routes/${id}/stops/${B}/arrive`, { ...f.here(1) })).body;
  assert.equal((await call('POST', `/api/mobile/v1/visits/${vb.id}/delivery`, { lines: [{ productId: agua, qtyPlanned: 3, qtyDelivered: 0 }] })).status, 422, 'una fallida exige motivo');
  const fail = await call('POST', `/api/mobile/v1/visits/${vb.id}/delivery`, { lines: [{ productId: agua, qtyPlanned: 3, qtyDelivered: 0 }], incidentReason: 'CLIENT_CLOSED' }); assert.equal(fail.body.status, 'FAILED');
  assert.equal((await call('POST', `/api/mobile/v1/visits/${vb.id}/close`, {})).status, 200);
  const end = (await call('GET', `/api/mobile/v1/routes/${id}/summary`)).body; assert.deepEqual([end.summary.delivered, end.summary.failed, end.stops.pending, end.load[0].remaining], [1, 1, 0, 15]);
  // posición GPS en la ruta del servidor → torre de control
  assert.equal((await call('POST', '/api/mobile/v1/positions', { routeId: id, positions: [{ lat: 19.5, lng: -96.9, recordedAt: new Date(app.clock() - 1000).toISOString(), accuracyM: 8 }] })).status, 200);
  // cierre de ruta (corte): lo vendido sale del stock, lo no vendido regresa
  const fin = await call('POST', `/api/mobile/v1/routes/${id}/finish`, {}); assert.equal(fin.body.status, 'COMPLETED'); assert.equal(fin.body.summary.collectedCents, 5000);
  const web = (await f.admin.client.get(`/api/routes/${id}/execution`)).body; assert.ok(JSON.stringify(web).includes('Cliente 1'), 'el panel web ve lo ejecutado desde el teléfono');
  // la liquidación queda abierta en el panel
  assert.ok((await f.admin.client.get('/api/settlements')).body.some((s) => s.routeId === id));
});

test('si el administrador cambia el PIN, la jornada en el teléfono se corta (401) y la ruta no se puede operar', async () => {
  await f.admin.client.post(`/api/users/${f.op.user.id}/pin`, { pin: '2846' });
  const r = await call('GET', '/api/mobile/v1/routes'); assert.equal(r.status, 401); assert.equal(r.body.code, 'SESSION_REVOKED');
});
