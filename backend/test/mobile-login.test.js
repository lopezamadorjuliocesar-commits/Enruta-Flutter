'use strict';
// Código de Empresa + correo + PIN de 4 dígitos: alta del código, PIN por usuario, login móvil, cierre de sesión por cambios del administrador
// y espejo en Firestore (sin el hash del PIN).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, registerCompany, createUser } = require('./helpers');
const { createCompanyDirectory } = require('../src/services/company-directory');
const { generateCompanyCode, normalizeCompanyCode, generatePin, validPin } = require('../src/utils/company-code');

let app; let admin; let code; let driver;
const login = (body, headers = {}) => fetch(app.baseUrl + '/api/mobile/v1/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
const asUser = (token, path) => fetch(app.baseUrl + path, { headers: { Authorization: `Bearer ${token}` } }).then(async (r) => ({ status: r.status, body: await r.json() }));

test.before(async () => {
  app = await startApp();
  admin = await registerCompany(app, { name: 'Código SA', email: 'admin@codigo.mx' });
  code = admin.session.company.code;
  driver = await createUser(app, admin, { email: 'chofer@codigo.mx', name: 'Chofer Uno' });
  const c1 = (await admin.client.post('/api/clients', { name: 'Parada 1', address: 'Calle 1', lat: 19.5, lng: -96.9 })).body; assert.ok(c1.id);
});
test.after(async () => { await app.stop(); await app.cleanup(); });

test('utilidades: código ENR-XXXX sin caracteres ambiguos, normalización flexible y PIN sin patrones triviales', () => {
  for (let i = 0; i < 200; i += 1) assert.match(generateCompanyCode(), /^ENR-[A-HJKMNP-Z2-9]{4}$/);
  assert.equal(normalizeCompanyCode(' enr ab12 '), 'ENR-AB12'); assert.equal(normalizeCompanyCode('ENRAB12'), 'ENR-AB12'); assert.equal(normalizeCompanyCode('x'), null);
  for (let i = 0; i < 300; i += 1) { const p = generatePin(); assert.ok(validPin(p)); assert.ok(!['0000', '1111', '1234', '4321', '9999'].includes(p)); }
  assert.equal(validPin('123'), false); assert.equal(validPin('12a4'), false); assert.equal(validPin(1234), false);
});

test('al registrar la empresa se genera el Código de Empresa (único, en PostgreSQL) y la sesión web lo trae', async () => {
  assert.match(code, /^ENR-[A-Z0-9]{4}$/);
  assert.equal((await admin.client.get('/api/session')).body.company.code, code);
  const row = await app.db.prepare('SELECT code FROM companies').get(); assert.equal(row.code, code);
  const other = await registerCompany(app, { name: 'Otra SA', email: 'admin@otra.mx' }); assert.notEqual(other.session.company.code, code);
});

test('las empresas anteriores a la migración reciben su código al arrancar', async () => {
  const other = await registerCompany(app, { name: 'Antigua SA', email: 'admin@antigua.mx' });
  await app.db.prepare('UPDATE companies SET code=NULL WHERE id=?').run(other.session.company.id);
  assert.equal(await app.rt.directory.assignMissingCodes(), 1);
  assert.match((await app.db.prepare('SELECT code FROM companies WHERE id=?').get(other.session.company.id)).code, /^ENR-/);
});

test('PIN por usuario: el administrador lo asigna (se muestra una vez), solo se guarda su hash y el listado indica hasPin', async () => {
  assert.equal((await admin.client.get('/api/users')).body.find((u) => u.id === driver.user.id).hasPin, false);
  assert.equal((await admin.client.post(`/api/users/${driver.user.id}/pin`, { pin: '12' })).status, 422);
  const gen = (await admin.client.post(`/api/users/${driver.user.id}/pin`, {})).body; assert.ok(validPin(gen.pin));
  const row = await app.db.prepare('SELECT pin_hash, pin_version FROM users WHERE id=?').get(driver.user.id);
  assert.ok(row.pin_hash.startsWith('$2')); assert.ok(!row.pin_hash.includes(gen.pin)); assert.equal(Number(row.pin_version), 1);
  const list = (await admin.client.get('/api/users')).body.find((u) => u.id === driver.user.id);
  assert.equal(list.hasPin, true); assert.ok(!JSON.stringify(list).includes('pin_hash')); assert.ok(!('pin' in list));
  assert.equal((await driver.client.post(`/api/users/${driver.user.id}/pin`, {})).status, 403, 'solo quien administra usuarios');
  assert.equal((await admin.client.post('/api/users/no-existe/pin', {})).status, 404);
});

test('login móvil: código + correo + PIN → sesión Bearer con usuario, rol y empresa; errores genéricos', async () => {
  const pin = (await admin.client.post(`/api/users/${driver.user.id}/pin`, { pin: '4827' })).body.pin; assert.equal(pin, '4827');
  const ok = await login({ companyCode: code.toLowerCase(), email: 'CHOFER@codigo.mx ', pin });
  assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.ok(ok.body.token); assert.equal(ok.body.company.code, code); assert.equal(ok.body.user.email, 'chofer@codigo.mx');
  assert.equal(ok.body.user.role, 'Repartidor'); assert.ok(ok.body.user.permissions.includes('deliveries.execute')); assert.equal(ok.body.company.id, admin.session.company.id); assert.equal(ok.body.firebaseToken, null);
  const s = await asUser(ok.body.token, '/api/mobile/v1/auth/session'); assert.equal(s.status, 200); assert.equal(s.body.user.pinVersion, ok.body.user.pinVersion);
  assert.equal((await asUser(ok.body.token, '/api/session')).status, 200, 'la sesión sirve para el resto de la API');
  const generic = ['Código de empresa, correo o PIN incorrectos'];
  for (const bad of [{ companyCode: code, email: 'chofer@codigo.mx', pin: '0000' }, { companyCode: 'ENR-ZZZZ', email: 'chofer@codigo.mx', pin: pin }, { companyCode: code, email: 'nadie@codigo.mx', pin: pin }, { companyCode: code, email: 'chofer@codigo.mx', pin: '48' }, { companyCode: code, email: 'chofer@codigo.mx', pin: 4827 }, {}]) {
    const r = await login(bad); assert.equal(r.status, 401, JSON.stringify(bad)); assert.equal(r.body.code, 'INVALID_CREDENTIALS'); assert.ok(r.body.error.startsWith(generic[0]));
  }
  // el correo existe, pero en OTRA empresa: no entra con el código de esta
  const otherCo = await registerCompany(app, { name: 'Tercera SA', email: 'admin@tercera.mx' });
  const otherDriver = await createUser(app, otherCo, { email: 'chofer@tercera.mx' }); await otherCo.client.post(`/api/users/${otherDriver.user.id}/pin`, { pin: '5938' });
  assert.equal((await login({ companyCode: code, email: 'chofer@tercera.mx', pin: '5938' })).status, 401);
  assert.equal((await login({ companyCode: otherCo.session.company.code, email: 'chofer@tercera.mx', pin: '5938' })).status, 200);
});

test('el PIN se bloquea tras varios fallos (independiente de la contraseña web) y un PIN nuevo lo libera', async () => {
  const u = await createUser(app, admin, { email: 'bloqueo@codigo.mx' }); await admin.client.post(`/api/users/${u.user.id}/pin`, { pin: '7351' });
  for (let i = 0; i < app.config.maxFailedLogins; i += 1) assert.equal((await login({ companyCode: code, email: 'bloqueo@codigo.mx', pin: '0001' })).status, 401);
  assert.equal((await login({ companyCode: code, email: 'bloqueo@codigo.mx', pin: '7351' })).status, 401, 'bloqueado aunque el PIN sea el correcto');
  assert.equal((await u.client.get('/api/session')).status, 200, 'la sesión web no se afecta');
  await admin.client.post(`/api/users/${u.user.id}/pin`, { pin: '7351' });
  assert.equal((await login({ companyCode: code, email: 'bloqueo@codigo.mx', pin: '7351' })).status, 200);
});

test('si el administrador cambia o quita el PIN, o desactiva al usuario, la sesión móvil se cierra; la web sigue', async () => {
  const mk = async (email, pin) => { const u = await createUser(app, admin, { email }); await admin.client.post(`/api/users/${u.user.id}/pin`, { pin }); return { u, s: (await login({ companyCode: code, email, pin })).body }; };
  const a = await mk('cambio@codigo.mx', '2846');
  assert.equal((await asUser(a.s.token, '/api/mobile/v1/auth/session')).status, 200);
  const nuevo = (await admin.client.post(`/api/users/${a.u.user.id}/pin`, {})).body;
  const r1 = await asUser(a.s.token, '/api/mobile/v1/auth/session'); assert.equal(r1.status, 401); assert.equal(r1.body.code, 'SESSION_REVOKED');
  assert.equal((await a.u.client.get('/api/session')).status, 200, 'la sesión web sigue vigente');
  assert.equal((await login({ companyCode: code, email: 'cambio@codigo.mx', pin: '2846' })).status, 401, 'el PIN viejo ya no sirve');
  const again = (await login({ companyCode: code, email: 'cambio@codigo.mx', pin: nuevo.pin })).body; assert.equal(again.user.pinVersion, 2 + 0);
  await admin.client.delete(`/api/users/${a.u.user.id}/pin`); assert.equal((await asUser(again.token, '/api/mobile/v1/auth/session')).status, 401);
  assert.equal((await login({ companyCode: code, email: 'cambio@codigo.mx', pin: nuevo.pin })).status, 401, 'sin PIN no hay acceso móvil');
  const b = await mk('baja@codigo.mx', '3691');
  await admin.client.patch(`/api/users/${b.u.user.id}/status`, { status: 'INACTIVE' });
  const r2 = await asUser(b.s.token, '/api/mobile/v1/auth/session'); assert.equal(r2.status, 401); assert.equal(r2.body.code, 'USER_INACTIVE');
  assert.equal((await login({ companyCode: code, email: 'baja@codigo.mx', pin: '3691' })).status, 401);
});

test('Custom Token de Firebase de la sesión móvil: apagado sin cuenta de servicio y exige sesión vigente', async () => {
  const s = (await login({ companyCode: code, email: 'chofer@codigo.mx', pin: '4827' })).body;
  const call = (token) => fetch(app.baseUrl + '/api/mobile/v1/auth/firebase-token', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'X-EnRuta-Client': 'mobile' } }).then(async (r) => ({ status: r.status, body: await r.json() }));
  assert.deepEqual((await call(s.token)).body, { enabled: false });
  assert.equal((await call('inventado')).status, 401);
});

test('la sesión móvil descarga catálogo y clientes de SU empresa (pull) sin necesidad de dispositivo vinculado', async () => {
  const s = (await login({ companyCode: code, email: 'chofer@codigo.mx', pin: '4827' })).body;
  const pull = await asUser(s.token, '/api/v1/sync/pull'); assert.equal(pull.status, 200); assert.equal(pull.body.full, true);
  assert.equal(pull.body.company.id, admin.session.company.id); assert.ok(pull.body.clients.some((c) => c.name === 'Parada 1')); assert.equal(pull.body.device.id, null);
  assert.equal((await asUser('inventado', '/api/v1/sync/pull')).status, 401);
});

test('espejo en Firestore tras el COMMIT: empresas/{id}, codigos_empresa/{código} y usuarios/{uid} (sin hash del PIN)', async () => {
  const docs = new Map();
  const fb = { enabled: true, async replicate(_d, fn) { await fn(); return 'ok'; }, firestore: { doc: (p) => ({ set: async (d, o) => { docs.set(p, o?.merge ? { ...(docs.get(p) || {}), ...d } : d); } }) } };
  const dir = createCompanyDirectory({ store: app.rt.store, firebase: fb, auth: app.rt.services.auth, clock: app.clock, logger: console });
  try {
    const co = await registerCompany(app, { name: 'Espejo SA', email: 'admin@espejo.mx' }); const id = co.session.company.id; const c = co.session.company.code;
    const ch = await createUser(app, co, { email: 'chofer@espejo.mx' }); await co.client.post(`/api/users/${ch.user.id}/pin`, { pin: '6204' });
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual([docs.get(`empresas/${id}`).codigo, docs.get(`empresas/${id}`).estado], [c, 'ACTIVE']);
    assert.deepEqual(docs.get(`codigos_empresa/${c}`).companyId, id); assert.equal(docs.get(`codigos_empresa/${c}`).activo, true);
    const u = docs.get(`empresas/${id}/usuarios/${ch.user.id}`);
    assert.deepEqual([u.correo, u.companyCode, u.activo, u.pinHabilitado, u.rol], ['chofer@espejo.mx', c, true, true, 'Repartidor']); assert.ok(u.pinVersion >= 1);
    assert.ok(!JSON.stringify([...docs.values()]).match(/\$2[aby]\$|6204|pin_hash/), 'el PIN y su hash nunca se replican');
    const v = u.pinVersion; await co.client.patch(`/api/users/${ch.user.id}/status`, { status: 'INACTIVE' }); await new Promise((r) => setTimeout(r, 300));
    const u2 = docs.get(`empresas/${id}/usuarios/${ch.user.id}`); assert.equal(u2.activo, false); assert.ok(u2.pinVersion > v);
    assert.deepEqual(await dir.syncAll().then((r) => r.companies >= 1), true);
  } finally { dir.off(); }
});

test('vehículos: ficha completa, conductor y dispositivo enlazados, y espejo en Firestore (empresas/{id}/vehiculos)', async () => {
  const docs = new Map();
  const fb = { enabled: true, async replicate(_d, fn) { await fn(); return 'ok'; }, firestore: { doc: (p) => ({ set: async (d) => { docs.set(p, d); }, delete: async () => { docs.delete(p); } }) } };
  const dir = createCompanyDirectory({ store: app.rt.store, firebase: fb, auth: app.rt.services.auth, clock: app.clock, logger: console });
  try {
    const co = await registerCompany(app, { name: 'Flota SA', email: 'admin@flota.mx' }); const id = co.session.company.id;
    const drv = (await co.client.post('/api/drivers', { name: 'Juan Chofer', email: 'juan@flota.mx' })).body;
    assert.equal((await co.client.post('/api/vehicles', { plate: 'abc-123', year: 1800 })).status, 422);
    assert.equal((await co.client.post('/api/vehicles', { plate: 'abc-123', kind: 'Nave' })).status, 422);
    const v = (await co.client.post('/api/vehicles', { plate: 'abc-123', brand: 'Nissan', model: 'NP300', year: 2022, kind: 'Camioneta', capacity_kg: 1200, capacity_m3: 8.5, economic_number: 'E-07', status: 'Activo', driver_id: drv.id })).body;
    assert.deepEqual([v.plate, v.brand, v.year, v.capacity_kg, v.economic_number, v.driver_name, v.status], ['ABC-123', 'Nissan', 22 * 0 + 2022, 1200, 'E-07', 'Juan Chofer', 'Activo']);
    assert.equal((await co.client.post('/api/vehicles', { plate: 'zzz-999', economic_number: 'e-07' })).status, 409, 'número económico único');
    assert.equal((await co.client.post('/api/vehicles', { plate: 'ABC-123' })).status, 409, 'placa única');
    // dispositivo enlazado al vehículo
    const dev = (await co.client.post('/api/devices', { alias: 'Pixel flota', imei_serial: 'FLOTA-0001', vehicle_id: v.id })).body;
    const got = (await co.client.get(`/api/vehicles/${v.id}`)).body; assert.deepEqual([got.device_id, got.device_alias], [dev.id, 'Pixel flota']);
    await new Promise((r) => setTimeout(r, 300));
    const doc = docs.get(`empresas/${id}/vehiculos/${v.id}`);
    assert.deepEqual([doc.placa, doc.marca, doc.modelo, doc.anio, doc.tipo, doc.capacidadKg, doc.numeroEconomico, doc.conductor, doc.dispositivo, doc.estado], ['ABC-123', 'Nissan', 'NP300', 2022, 'Camioneta', 1200, 'E-07', 'Juan Chofer', 'Pixel flota', 'Activo']);
    assert.equal((await co.client.put(`/api/vehicles/${v.id}`, { plate: 'ABC-123', status: 'Mantenimiento', brand: 'Nissan', model: 'NP300', driver_id: drv.id })).body.status, 'Mantenimiento');
    await new Promise((r) => setTimeout(r, 300)); assert.equal(docs.get(`empresas/${id}/vehiculos/${v.id}`).estado, 'Mantenimiento');
    // la torre ve el vehículo del teléfono: la posición trae placa, vehículo, conductor y estado
    await app.db.prepare('UPDATE devices SET driver_id=? WHERE id=?').run(drv.id, dev.id);
    const q = (await co.client.post('/api/devices/link-qr')).body; void q;
    await app.db.prepare('INSERT INTO device_positions (device_id,company_id,lat,lng,recorded_at,received_at) VALUES (?,?,?,?,?,?)').run(dev.id, id, 19.5, -96.9, '2026-11-17T12:00:00.000Z', '2026-11-17T12:00:00.000Z');
    const pos = (await co.client.get('/api/devices/positions')).body[0]; assert.deepEqual([pos.plate, pos.vehicle, pos.driver, pos.vehicleStatus], ['ABC-123', 'Nissan NP300', 'Juan Chofer', 'Mantenimiento']);
    // borrar vehículo → desaparece del espejo
    assert.equal((await co.client.delete(`/api/vehicles/${v.id}`)).status, 204); await new Promise((r) => setTimeout(r, 300));
    assert.equal(docs.has(`empresas/${id}/vehiculos/${v.id}`), false);
  } finally { dir.off(); }
});

test('el pull trae el vehículo asignado al conductor (por su correo) con la ficha completa', async () => {
  const drv = (await admin.client.post('/api/drivers', { name: 'Chofer Uno', email: 'chofer@codigo.mx' })).body;
  await admin.client.post('/api/vehicles', { plate: 'XYZ-777', brand: 'Isuzu', model: 'ELF', year: 2021, kind: 'Camión', capacity_kg: 3500, economic_number: 'E-12', driver_id: drv.id });
  const s = (await login({ companyCode: code, email: 'chofer@codigo.mx', pin: '4827' })).body;
  const v = (await asUser(s.token, '/api/v1/sync/pull')).body.vehicle;
  assert.deepEqual([v.plate, v.brand, v.model, v.year, v.kind, v.capacityKg, v.economicNumber, v.status, v.driver], ['XYZ-777', 'Isuzu', 'ELF', 2021, 'Camión', 3500, 'E-12', 'Activo', 'Chofer Uno']);
});

test('conectividad móvil: /api/v1/health sin sesión (con estado de Firebase), CORS para móvil y pull completo con la sesión PIN', async () => {
  for (const path of ['/api/health', '/api/v1/health', '/api/mobile/v1/health']) {
    const h = await fetch(app.baseUrl + path).then((r) => r.json()); assert.equal(h.ok, true, path); assert.equal(typeof h.firebase.enabled, 'boolean'); assert.ok('publicApiUrl' in h);
  }
  // el móvil no manda Origin (no hay navegador); un origen web no autorizado no recibe cabeceras CORS
  const bad = await fetch(app.baseUrl + '/api/v1/health', { headers: { Origin: 'https://evil.example' } }); assert.equal(bad.headers.get('access-control-allow-origin'), null);
  const l = (await login({ companyCode: code, email: 'chofer@codigo.mx', pin: '4827' })).body;
  assert.equal(l.tokenType, 'Bearer'); assert.ok('firebaseCustomToken' in l && 'firebaseToken' in l);
  const pull = (await asUser(l.token, '/api/v1/sync/pull')).body;
  for (const k of ['vehicle', 'products', 'clients', 'routes', 'inventory', 'catalog']) assert.ok(k in pull, k);
  assert.ok(Array.isArray(pull.routes) && Array.isArray(pull.inventory) && Array.isArray(pull.catalog));
});
