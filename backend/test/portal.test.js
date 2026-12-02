'use strict';
// Portal web de negocios: registro con aprobación, pedir (y pedir más), Mi cuenta, entregas y aislamiento.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('crypto');
const { startApp, registerCompany, PASSWORD } = require('./helpers');
/** Los pedidos del portal exigen Idempotency-Key (doble clic o reintento no duplican). */
const ik = () => ({ headers: { 'Idempotency-Key': randomUUID() } });

let app; let admin; let products;
test.before(async () => {
  app = await startApp(); admin = await registerCompany(app, { name: 'Distribuidora Portal SA de CV', email: 'admin@portal.mx' });
  products = [(await admin.client.post('/api/products', { sku: 'TOR', name: 'Tortilla', price: 22 })).body, (await admin.client.post('/api/products', { sku: 'PAN', name: 'Pan', price: 9.5 })).body];
});
test.after(async () => { await app.stop(); await app.cleanup(); });

const solicitud = (extra = {}) => ({ distributorRfc: admin.rfc, businessName: 'Abarrotes Doña Mari', contactName: 'María López', email: 'mari@negocio.mx', password: PASSWORD, phone: '8180000000', address: 'Calle 5 #120, Monterrey', lat: 25.68, lng: -100.31, ...extra });

test('registro público: queda pendiente, no entra hasta que el administrador lo aprueba', async () => {
  const pub = app.client();
  assert.equal((await pub.post('/api/portal/register', solicitud({ distributorRfc: 'XXX010101XXX' }))).status, 404);
  assert.equal((await pub.post('/api/portal/register', solicitud({ password: '123' }))).body.code, 'PASSWORD_WEAK');
  const r = await pub.post('/api/portal/register', solicitud()); assert.equal(r.status, 201, r.text); assert.equal(r.body.status, 'PENDING');
  assert.equal((await pub.post('/api/portal/register', solicitud())).body.code, 'EMAIL_ALREADY_REGISTERED');
  assert.equal((await app.client().post('/api/auth/login', { email: 'mari@negocio.mx', password: PASSWORD })).status, 401, 'pendiente: no inicia sesión');

  const pend = (await admin.client.get('/api/portal/pending')).body; assert.equal(pend.length, 1);
  assert.deepEqual([pend[0].name, pend[0].contactName, pend[0].user.email, pend[0].status], ['Abarrotes Doña Mari', 'María López', 'mari@negocio.mx', 'PENDING']);
  await app.rt.queue.idle();
  assert.ok((await admin.client.get('/api/notifications')).body.some((n) => n.title === 'Negocio por aprobar'));
  const ok = await admin.client.post(`/api/clients/${pend[0].id}/portal/approve`); assert.equal(ok.status, 200); assert.equal(ok.body.status, 'ACTIVE');
  assert.equal((await admin.client.post(`/api/clients/${pend[0].id}/portal/approve`)).body.code, 'PORTAL_ALREADY_DECIDED');
  assert.deepEqual((await admin.client.get('/api/portal/pending')).body, []);
});

test('el negocio solo tiene portal.use: pide, pide más, cancela y el personal ve el pedido con origen PORTAL', async () => {
  const neg = app.client(); assert.equal((await neg.post('/api/auth/login', { email: 'mari@negocio.mx', password: PASSWORD })).status, 200);
  assert.deepEqual((await neg.get('/api/session')).body.permissions, ['portal.use']);
  assert.equal((await neg.get('/api/clients')).status, 403, 'no ve el catálogo de clientes del distribuidor');
  assert.equal((await admin.client.get('/api/portal/me')).status, 403, 'el personal no usa el portal');

  await admin.client.post('/api/products', { sku: 'SINP', name: 'Sin precio' });
  const cat = (await neg.get('/api/portal/catalog')).body; assert.deepEqual(cat.map((p) => [p.name, p.priceCents]).sort(), [['Pan', 950], ['Sin precio', null], ['Tortilla', 2200]], 'sin precio no rompe el catálogo');
  const tor = products[0].id; const pan = products[1].id;
  assert.equal((await neg.post('/api/portal/orders', { lines: [] }, ik())).body.code, 'ORDER_EMPTY');
  const o1 = await neg.post('/api/portal/orders', { lines: [{ productId: tor, qty: 2 }], notes: 'Antes de las 9' }, ik()); assert.equal(o1.status, 201, o1.text); assert.equal(o1.body.added, false);
  const o2 = await neg.post('/api/portal/orders', { lines: [{ productId: tor, qty: 3 }, { productId: pan, qty: 1 }] }, ik()); assert.equal(o2.body.added, true, 'pedir más suma al pedido abierto');
  assert.equal(o2.body.order.id, o1.body.order.id);
  assert.deepEqual(o2.body.order.lines.map((l) => [l.product, l.qty]), [['Pan', 1], ['Tortilla', 5]]);
  const staff = (await admin.client.get('/api/orders')).body; assert.equal(staff.length, 1); assert.equal(staff[0].origin, 'PORTAL'); assert.equal(staff[0].clientName, 'Abarrotes Doña Mari');
  assert.equal((await neg.get('/api/portal/orders')).body.length, 1);
  assert.equal((await neg.post(`/api/portal/orders/${o1.body.order.id}/cancel`)).body.status, 'CANCELLED');
  assert.equal((await neg.post('/api/portal/orders', { lines: [{ productId: pan, qty: 4 }] }, ik())).body.added, false, 'tras cancelar, el siguiente pedido es nuevo');
  const key = ik(); const a = await neg.post('/api/portal/orders', { lines: [{ productId: tor, qty: 1 }] }, key); const b = await neg.post('/api/portal/orders', { lines: [{ productId: tor, qty: 1 }] }, key);
  assert.deepEqual(b.body, a.body, 'el reintento con la misma llave no suma dos veces');
  assert.deepEqual((await neg.get('/api/portal/deliveries')).body, { upcoming: [], past: [] });
});

test('Mi cuenta: el negocio actualiza sus datos y se reflejan para el personal', async () => {
  const neg = app.client(); await neg.post('/api/auth/login', { email: 'mari@negocio.mx', password: PASSWORD });
  assert.equal((await neg.put('/api/portal/me', { address: '' })).body.code, 'FIELD_REQUIRED');
  const up = await neg.put('/api/portal/me', { contactName: 'María L. Pérez', phone: '8181111111', address: 'Av. Juárez 200, Monterrey', rfc: 'lopm800101ab1' }); assert.equal(up.status, 200, up.text);
  const me = (await neg.get('/api/portal/me')).body; assert.deepEqual([me.client.contactName, me.client.address, me.client.rfc, me.user.name, me.user.phone], ['María L. Pérez', 'Av. Juárez 200, Monterrey', 'LOPM800101AB1', 'María L. Pérez', '8181111111']);
  const c = (await admin.client.get('/api/clients')).body.find((x) => x.name === 'Abarrotes Doña Mari'); assert.equal(c.address, 'Av. Juárez 200, Monterrey');
});

test('el administrador rechaza solicitudes y da acceso a clientes existentes', async () => {
  await app.client().post('/api/portal/register', solicitud({ email: 'otro@negocio.mx', businessName: 'Tienda Rechazada' }));
  const p = (await admin.client.get('/api/portal/pending')).body[0];
  assert.equal((await admin.client.post(`/api/clients/${p.id}/portal/reject`, { reason: 'Fuera de zona' })).body.status, 'INACTIVE');
  assert.equal((await app.client().post('/api/auth/login', { email: 'otro@negocio.mx', password: PASSWORD })).status, 401);

  const cli = (await admin.client.post('/api/clients', { name: 'Cremería La Vaca', code: 'C-9' })).body;
  const g = await admin.client.post(`/api/clients/${cli.id}/portal/access`, { email: 'vaca@negocio.mx', password: PASSWORD }); assert.equal(g.status, 201, g.text);
  assert.equal((await admin.client.post(`/api/clients/${cli.id}/portal/access`, { email: 'vaca2@negocio.mx', password: PASSWORD })).body.code, 'PORTAL_ALREADY_GRANTED');
  const v = app.client(); assert.equal((await v.post('/api/auth/login', { email: 'vaca@negocio.mx', password: PASSWORD })).status, 200);
  assert.equal((await v.get('/api/portal/me')).body.client.name, 'Cremería La Vaca');
});

test('aislamiento: otra empresa no ve las solicitudes ni los pedidos de este portal', async () => {
  const other = await registerCompany(app, { name: 'Otra Distribuidora SA', email: 'admin@otra-portal.mx' });
  assert.deepEqual((await other.client.get('/api/portal/pending')).body, []);
  assert.deepEqual((await other.client.get('/api/orders')).body, []);
  const neg = app.client(); await neg.post('/api/auth/login', { email: 'mari@negocio.mx', password: PASSWORD });
  const order = (await admin.client.get('/api/orders')).body[0];
  assert.equal((await other.client.post(`/api/clients/${order.clientId}/portal/approve`)).status, 404);
});
