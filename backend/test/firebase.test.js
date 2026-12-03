'use strict';
// Firebase: Custom Token con claims y réplica en Firestore de posiciones y alertas. Se usa un SDK falso (sin red).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { createFirebase, replicateBusToFirestore, replicateAlert } = require('../src/integrations/firebase');
const { EventBus } = require('../src/realtime/bus');
const { startApp, registerCompany, silent } = require('./helpers');

function fakeAdmin({ hang = false } = {}) {
  const docs = new Map(); const tokens = [];
  const apps = [];
  return {
    docs, tokens,
    app: { getApps: () => apps, cert: (a) => a, initializeApp: (opts, name) => { const a = { name, opts }; apps.push(a); return a; } },
    auth: { getAuth: () => ({ createCustomToken: async (uid, claims) => { tokens.push({ uid, claims }); return `tok-${uid}`; } }) },
    firestore: { getFirestore: () => ({ doc: (p) => ({ set: (data) => (hang ? new Promise(() => {}) : Promise.resolve(docs.set(p, data))) }) }) },
  };
}
function withAccount() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enruta-fb-'));
  fs.writeFileSync(path.join(dir, 'cuenta.json'), JSON.stringify({ project_id: 'proyecto-prueba', client_email: 'sa@proyecto-prueba.iam.gserviceaccount.com', private_key: 'x' }));
  return { dir, config: { firebaseEnabled: true, backendRoot: dir, firebaseCredentials: './cuenta.json' } };
}

test('sin cuenta de servicio Firebase queda apagado y nada falla', async () => {
  const fb = createFirebase({ firebaseEnabled: true, backendRoot: os.tmpdir(), firebaseCredentials: './no-existe.json' }, { logger: silent });
  assert.equal(fb.enabled, false); assert.match(fb.reason, /no existe/);
  assert.equal(await replicateAlert(fb, { id: 'a', companyId: 'c' }), 'off');
  const bus = new EventBus({ logger: silent }); replicateBusToFirestore(bus, fb)(); assert.equal(bus.taps.size, 0);
});

test('Custom Token con empresa, centros y acceso a la torre; posiciones y alertas se copian a Firestore', async () => {
  const { dir, config } = withAccount(); const admin = fakeAdmin();
  const fb = createFirebase(config, { logger: silent, adminModule: admin });
  assert.equal(fb.enabled, true); assert.equal(fb.projectId, 'proyecto-prueba');
  const ctx = { userId: 'u1', companyId: 'c1', accessibleCenterIds: ['ce1', 'ce2'], can: (p) => p === 'tracking.read' };
  assert.equal(await fb.customToken(ctx), 'tok-u1');
  assert.deepEqual(admin.tokens[0], { uid: 'u1', claims: { empresaId: 'c1', torre: true, centros: ['ce1', 'ce2'] } });

  const bus = new EventBus({ logger: silent }); const off = replicateBusToFirestore(bus, fb);
  bus.publish({ companyId: 'c1', centerId: 'ce1', type: 'position', data: { routeId: 'r1', lat: 25.6, lng: -100.3, source: 'REAL', recordedAt: '2026-12-02T10:00:00.000Z' } });
  bus.publish({ companyId: 'c1', type: 'route.updated', data: { routeId: 'r1' } });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(admin.docs.get('empresas/c1/posiciones/r1'), { empresaId: 'c1', centroId: 'ce1', routeId: 'r1', lat: 25.6, lng: -100.3, source: 'REAL', recordedAt: '2026-12-02T10:00:00.000Z' });
  assert.equal(admin.docs.size, 1, 'solo las posiciones se replican desde el bus');
  off(); assert.equal(bus.taps.size, 0);

  assert.equal(await replicateAlert(fb, { id: 'n1', companyId: 'c1', centerId: null, category: 'Inventario', title: 'Stock bajo', detail: 'Tortilla', createdAt: 't' }), 'ok');
  assert.equal(admin.docs.get('empresas/c1/alertas/n1').titulo, 'Stock bajo');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('si Firestore no responde, la réplica no detiene la petición más de 3 s', { timeout: 10_000 }, async () => {
  const { dir, config } = withAccount();
  const fb = createFirebase(config, { logger: silent, adminModule: fakeAdmin({ hang: true }) });
  const t = Date.now(); assert.equal(await replicateAlert(fb, { id: 'n', companyId: 'c' }), 'timeout'); assert.ok(Date.now() - t < 4000);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('API: sin Firebase el cliente recibe firebase=null y /firebase/token responde enabled:false', async () => {
  const app = await startApp();
  try {
    assert.equal((await app.client().get('/api/system/client-config')).body.firebase, null);
    const admin = await registerCompany(app);
    assert.deepEqual((await admin.client.get('/api/firebase/token')).body, { enabled: false });
    assert.equal((await app.client().get('/api/firebase/token')).status, 401, 'exige sesión');
  } finally { await app.stop(); await app.cleanup(); }
});

test('vinculación QR: el estado pending/linked se replica en Firestore (empresas/{id}/vinculaciones/{jti}) para que la web lo vea desde otra red', async () => {
  const { createFleetService } = require('../src/services/fleet.service');
  const app = await startApp({ publicWebUrl: 'https://app.enruta.example', publicApiUrl: 'https://api.enruta.example' });
  try {
    const admin = await registerCompany(app, { name: 'Vinculo SA', email: 'admin@vinculo.mx' });
    const session = (await admin.client.get('/api/session')).body;
    const { dir, config } = withAccount(); const fake = fakeAdmin();
    const fb = createFirebase(config, { logger: silent, adminModule: fake });
    const fleet = createFleetService({ config: app.config, store: app.rt.store, clock: app.clock, bus: app.rt.bus, firebase: fb });
    const ctx = { companyId: session.company.id, userId: session.user.id, name: 'Admin', email: 'admin@vinculo.mx' };
    const q = await fleet.devices.linkQr(ctx);
    const path = `empresas/${ctx.companyId}/vinculaciones/${q.jti}`;
    assert.equal(fake.docs.get(path).estado, 'pending'); assert.equal(fake.docs.get(path).rol, 'Repartidor'); assert.ok(fake.docs.get(path).expiraEn);
    assert.ok(!JSON.stringify([...fake.docs.values()]).includes(q.token), 'el secreto del QR nunca va a Firebase');
    const out = await fleet.mobileLink({ token: q.token, brand: 'Google', model: 'Pixel 9', os: 'Android' });
    assert.equal(out.apiUrl, 'https://api.enruta.example'); assert.ok(out.deviceToken);
    assert.equal(fake.docs.get(path).estado, 'linked'); assert.equal(fake.docs.get(path).alias, out.device.alias);
    fs.rmSync(dir, { recursive: true, force: true });
  } finally { await app.stop(); await app.cleanup(); }
});
