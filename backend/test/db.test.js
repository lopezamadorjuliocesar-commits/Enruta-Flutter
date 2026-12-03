'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawnSync } = require('child_process');
const { migrate, Store, translate } = require('../src/db/postgres');
const createRepositories = require('../src/repositories');
const { startApp, registerCompany, PASSWORD, testSchema, dropSchema, openTestConnection, TEST_DB_URL } = require('./helpers');

const BACKEND = path.resolve(__dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'enruta-db-'));

test('las migraciones se aplican una sola vez y verifican el checksum', async () => {
  const dir = tmp(); const mig = path.join(dir, 'migrations'); fs.mkdirSync(mig);
  const schema = testSchema('mig'); const conn = await openTestConnection(schema);
  try {
    fs.writeFileSync(path.join(mig, '001_a.sql'), 'CREATE TABLE a (id BIGINT PRIMARY KEY);');
    assert.deepEqual(await migrate(conn, mig), ['001_a.sql']); assert.deepEqual(await migrate(conn, mig), []);
    fs.writeFileSync(path.join(mig, '002_b.sql'), 'CREATE TABLE b (id BIGINT PRIMARY KEY);');
    assert.deepEqual(await migrate(conn, mig), ['002_b.sql']);
    fs.writeFileSync(path.join(mig, '001_a.sql'), 'CREATE TABLE a (id BIGINT PRIMARY KEY, extra TEXT);');
    await assert.rejects(migrate(conn, mig), /cambió después de aplicarse/);
    fs.writeFileSync(path.join(mig, '001_a.sql'), 'CREATE TABLE a (id BIGINT PRIMARY KEY);');
    fs.writeFileSync(path.join(mig, '003_c.sql'), 'CREATE TABLE c (id BIGINT PRIMARY KEY); SELEC roto;');
    await assert.rejects(migrate(conn, mig), /Falló la migración 003_c/);
    assert.equal(await conn.prepare("SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='c'").get(), undefined);   // la migración fallida hizo rollback
  } finally { await conn.close(); await dropSchema(schema); fs.rmSync(dir, { recursive: true }); }
});

test('el esquema real aplica limpio y hace cumplir las claves foráneas', async () => {
  const schema = testSchema('esq'); const conn = await openTestConnection(schema);
  try {
    const applied = await migrate(conn);
    assert.deepEqual(applied, ['001_core.sql', '002_catalog.sql', '003_fiscal.sql', '004_fleet.sql', '005_routes.sql', '006_settings.sql', '007_execution.sql', '008_tracking.sql', '009_pricing.sql', '010_inventory.sql', '011_settlements.sql', '012_portal.sql', '013_operator_profile.sql', '014_cloud_link.sql', '015_device_live.sql', '016_company_code_pin.sql', '017_vehicles.sql']);
    await assert.rejects(conn.prepare("INSERT INTO centers (id,company_id,name,created_at) VALUES ('c','no-existe','x','t')").run(), /foreign key/i);
  } finally { await conn.close(); await dropSchema(schema); }
});

test('los parámetros ? y @nombre se traducen a $n sin tocar literales', () => {
  assert.deepEqual(translate("SELECT * FROM t WHERE a=? AND b='x?@y' AND c=?", [1, 2]), { text: "SELECT * FROM t WHERE a=$1 AND b='x?@y' AND c=$2", values: [1, 2] });
  assert.deepEqual(translate('UPDATE t SET a=@a, b=@b WHERE id=@a', [{ a: 1, b: true, z: 9 }]), { text: 'UPDATE t SET a=$1, b=$2 WHERE id=$1', values: [1, 1] });
  assert.throws(() => translate('SELECT @falta', [{}]), /@falta/);
});

test('las transacciones hacen rollback y las lecturas nunca ven una transacción ajena a medias', async () => {
  const schema = testSchema('tx'); const conn = await openTestConnection(schema); await migrate(conn); const store = new Store(conn, createRepositories);
  test.after(async () => { await store.close(); await dropSchema(schema); });
  const company = { id: 'co1', rfc: 'AAA200101AA1', legalName: 'X', fiscalStatus: 'PENDING' };
  await assert.rejects(store.tx(async (r) => { await r.companies.create(company); throw new Error('falla a medias'); }), /falla a medias/);
  assert.equal(await store.read((r) => r.companies.get('co1')), undefined);
  let seenDuringTx = 'sin-leer';
  const writer = store.tx(async (r) => { await r.companies.create(company); await new Promise((x) => setTimeout(x, 30)); });
  const reader = store.read(async (r) => { seenDuringTx = await r.companies.get('co1'); });   // espera su turno: ve el resultado final, no el intermedio
  await Promise.all([writer, reader]); assert.equal(seenDuringTx.id, 'co1');
});

test('seed:reset exige confirmación, no corre en producción y repone los datos demo', async () => {
  const dir = tmp(); const schema = testSchema('seed');
  const env = { ...process.env, DATABASE_URL: TEST_DB_URL, DB_SCHEMA: schema, STORAGE_DIR: path.join(dir, 'st'), BCRYPT_COST: '4' };
  const run = (args, extra = {}) => spawnSync(process.execPath, [path.join(BACKEND, 'scripts', 'seed-reset.js'), ...args], { env: { ...env, ...extra }, encoding: 'utf8' });
  const exists = async () => { const c = await openTestConnection('public'); try { return !!(await c.prepare('SELECT 1 x FROM information_schema.schemata WHERE schema_name=?').get(schema)); } finally { await c.close(); } };
  try {
    let r = run([]); assert.equal(r.status, 1); assert.match(r.stderr, /BORRA/); assert.equal(await exists(), false);
    r = run(['--yes'], { NODE_ENV: 'production', DATA_ENCRYPTION_KEY: 'k'.repeat(32), MAIL_MODE: 'smtp', PUBLIC_WEB_URL: 'https://app.enruta.example', PUBLIC_API_URL: 'https://api.enruta.example' }); assert.equal(r.status, 1); assert.match(r.stderr, /prohibido/);
    r = run(['--yes']); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /demo@enruta\.mx/);
    const conn = await openTestConnection(schema);
    assert.equal((await conn.prepare('SELECT COUNT(*) n FROM companies').get()).n, 2);
    assert.equal((await conn.prepare('SELECT COUNT(*) n FROM users').get()).n, 7);
    await conn.prepare("UPDATE users SET name='Cambiado' WHERE email='demo@enruta.mx'").run(); await conn.close();
    r = run(['--yes']); assert.equal(r.status, 0, r.stderr);                       // reinicia: revierte el cambio
    const c2 = await openTestConnection(schema); assert.equal((await c2.prepare("SELECT name FROM users WHERE email='demo@enruta.mx'").get()).name, 'Administrador de prueba'); await c2.close();
  } finally { await dropSchema(schema); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('migrate NO borra datos: arrancar de nuevo conserva todo (escenario 16, backend)', async () => {
  const dbSchema = testSchema('persist');
  let app = await startApp({ dbSchema });
  const admin = await registerCompany(app, { name: 'Persistente SA', email: 'p@persistente.mx' });
  const created = await admin.client.post('/api/clients', { name: 'Cliente persistente', code: 'P-1' }); assert.equal(created.status, 201);
  await app.stop();
  app = await startApp({ dbSchema });                                             // "reinicio del backend"
  const c = app.client(); const login = await c.post('/api/auth/login', { email: 'p@persistente.mx', password: PASSWORD });
  assert.equal(login.status, 200);
  const clients = await c.get('/api/clients'); assert.deepEqual(clients.body.map((x) => x.name), ['Cliente persistente']);
  // La sesión anterior (token) también sigue válida tras el reinicio: las sesiones viven en BD, no en memoria.
  const old = app.client(); old.token = admin.client.token; assert.equal((await old.get('/api/session')).status, 200);
  await app.stop(); await app.cleanup();
});
