'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createConfig } = require('../src/config');
const { createRuntime } = require('../src/runtime');

const silent = { log() {}, warn() {}, error() {}, info() {} };
const PASSWORD = 'Clave-Segura-123';

/** Reloj controlable: las pruebas avanzan el tiempo sin esperar. */
function makeClock(start = '2026-11-17T12:00:00.000Z') {
  let t = Date.parse(start); const clock = () => t;
  clock.advance = (ms) => { t += ms; return t; }; clock.set = (iso) => { t = Date.parse(iso); };
  return clock;
}

/** Cliente HTTP de pruebas. mode 'mobile' → Bearer; mode 'web' → cookie jar (como un navegador). */
class Client {
  constructor(baseUrl, { mode = 'mobile', name = 'cliente' } = {}) { this.baseUrl = baseUrl; this.mode = mode; this.name = name; this.token = null; this.cookie = null; }
  async request(method, url, body, { headers = {}, raw = false, noClientHeader = false } = {}) {
    const h = { ...headers };
    if (!noClientHeader) h['X-EnRuta-Client'] = this.mode;
    if (body !== undefined && !raw) h['Content-Type'] = 'application/json';
    if (this.mode === 'mobile' && this.token) h.Authorization = `Bearer ${this.token}`;
    if (this.mode === 'web' && this.cookie) h.Cookie = this.cookie;
    const res = await fetch(this.baseUrl + url, { method, headers: h, body: body === undefined ? undefined : (raw ? body : JSON.stringify(body)) });
    const set = res.headers.getSetCookie?.() ?? [];
    for (const c of set) { const [pair] = c.split(';'); if (pair.startsWith('enruta_sid=')) this.cookie = pair.endsWith('=') ? null : pair; }
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* binario */ }
    if (json?.token && json?.session) this.token = json.token;   // solo respuestas de login/registro (otras respuestas, p. ej. el QR, también traen `token`)
    return { status: res.status, body: json, text, headers: res.headers, setCookie: set };
  }
  get(url, o) { return this.request('GET', url, undefined, o); }
  post(url, body = {}, o) { return this.request('POST', url, body, o); }
  put(url, body = {}, o) { return this.request('PUT', url, body, o); }
  patch(url, body = {}, o) { return this.request('PATCH', url, body, o); }
  delete(url, o) { return this.request('DELETE', url, undefined, o); }
  /** Un "navegador nuevo" contra el mismo servidor. */
  fork(opts) { return new Client(this.baseUrl, opts); }
}

/** URL de PostgreSQL para pruebas: TEST_DATABASE_URL, DATABASE_URL o el contenedor de docker-compose. */
const TEST_DB_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || 'postgresql://enruta:enruta@localhost:5432/enruta';
/** Cada app de prueba vive en su propio esquema (equivale al `:memory:` de SQLite). */
const testSchema = (tag = 't') => `prueba_${tag}_${process.pid}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
async function dropSchema(schema) {
  const { Client: PgClient } = require('pg');
  const c = new PgClient({ connectionString: TEST_DB_URL }); await c.connect();
  try { await c.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); } finally { await c.end(); }
}
/** Conexión directa al esquema de una prueba (para revisar filas en la BD). */
async function openTestConnection(schema) {
  const { openConnection } = require('../src/db/postgres');
  return openConnection({ url: TEST_DB_URL, schema, logger: silent });
}

async function startApp(over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enruta-test-'));
  const ownSchema = !over.dbSchema;
  const dbSchema = over.dbSchema || testSchema();
  const config = createConfig({}, { databaseUrl: TEST_DB_URL, dbSchema, storageDir: path.join(dir, 'storage'), bcryptCost: 4, rateLimit: false, mailMode: 'local', rfcMode: 'local', pacMode: 'local',
    rfcLocalTimeoutMs: 10, queuePollMs: 25, publicWebUrl: 'http://localhost:4200', firebaseEnabled: false, ...over });
  const clock = over.clock || makeClock();
  const rt = await createRuntime(config, { clock, logger: process.env.TEST_LOG ? console : silent, fetchImpl: over.fetchImpl });
  const server = http.createServer(rt.app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    rt, config, clock, dir, baseUrl, server,
    client: (opts) => new Client(baseUrl, opts),
    db: rt.store.conn,
    async stop() { await new Promise((r) => server.close(r)); await rt.close(); if (ownSchema) await dropSchema(dbSchema); },
    async cleanup() { fs.rmSync(dir, { recursive: true, force: true }); await dropSchema(dbSchema); },
  };
}

let rfcCounter = 0;
const nextRfc = () => { rfcCounter += 1; const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; return `${letters[rfcCounter % 24]}${letters[Math.floor(rfcCounter / 24) % 24]}X2001${String(10 + (rfcCounter % 18)).padStart(2, '0')}A${String(rfcCounter % 10)}${letters[rfcCounter % 24]}`; };

/** Alta completa vía API (RFC local → registro). Devuelve el cliente ya autenticado como administrador. */
async function registerCompany(app, { name = 'Empresa Prueba SA de CV', rfc, email, adminName = 'Admin Prueba', password = PASSWORD, mode = 'mobile' } = {}) {
  const c = app.client({ mode });
  rfc = rfc || nextRfc(); email = email || `admin-${rfc.toLowerCase()}@prueba.mx`;
  const v = await c.post('/api/companies/validate-rfc', { rfc, razonSocial: name, codigoPostal: '91000' });
  if (!v.body?.validationToken) throw new Error(`validate-rfc falló: ${v.status} ${v.text}`);
  const r = await c.post('/api/companies/register', { validationToken: v.body.validationToken, rfc, razonSocial: name, adminName, adminEmail: email, password, industry: 'Distribución', country: 'México', timezone: 'America/Mexico_City' });
  if (r.status !== 201) throw new Error(`register falló: ${r.status} ${r.text}`);
  return { client: c, email, password, rfc, session: r.body.session, company: r.body.session.company };
}

/** Crea un usuario con un rol de sistema (por nombre) y devuelve su cliente autenticado. */
async function createUser(app, admin, { role = 'Repartidor', email, name = 'Usuario Prueba', centerIds, password = PASSWORD, mode = 'mobile' } = {}) {
  const roles = (await admin.client.get('/api/roles')).body; const r = roles.find((x) => x.name === role);
  const centers = centerIds || [admin.session.centers[0].id];
  const res = await admin.client.post('/api/users', { name, email, password, roleId: r.id, centerIds: centers });
  if (res.status !== 201) throw new Error(`crear usuario falló: ${res.status} ${res.text}`);
  const c = app.client({ mode }); const l = await c.post('/api/auth/login', { email, password });
  if (l.status !== 200) throw new Error(`login falló: ${l.status} ${l.text}`);
  return { client: c, user: res.body, session: l.body.session, email, password };
}

/** Abre /api/events (SSE) y acumula los eventos recibidos. */
async function openStream(app, client) {
  const ac = new AbortController();
  const res = await fetch(app.baseUrl + '/api/events', { headers: { Authorization: `Bearer ${client.token}` }, signal: ac.signal });
  const events = []; const waiters = []; let buf = '';
  if (res.status === 200) {
    (async () => {
      const dec = new TextDecoder();
      try {
        for await (const chunk of res.body) {
          buf += dec.decode(chunk, { stream: true }); let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const frame = buf.slice(0, i); buf = buf.slice(i + 2); const m = frame.match(/^event: (.+)\ndata: (.+)$/m);
            if (m) { const ev = JSON.parse(m[2]); events.push(ev); for (const w of [...waiters]) if (w.type === ev.type && (!w.pred || w.pred(ev))) { waiters.splice(waiters.indexOf(w), 1); w.resolve(ev); } }
          }
        }
      } catch { /* abortado */ }
    })();
  } else await res.body?.cancel();
  return {
    status: res.status, events,
    waitFor(type, pred, ms = 2500) {
      const found = events.find((e) => e.type === type && (!pred || pred(e))); if (found) return Promise.resolve(found);
      return new Promise((resolve, reject) => { const w = { type, pred, resolve }; waiters.push(w); setTimeout(() => { const i = waiters.indexOf(w); if (i >= 0) { waiters.splice(i, 1); reject(new Error(`no llegó el evento ${type}`)); } }, ms); });
    },
    async quiet(ms = 150) { await new Promise((r) => setTimeout(r, ms)); return events.length; },
    close() { ac.abort(); },
  };
}

module.exports = { openStream, startApp, testSchema, dropSchema, openTestConnection, TEST_DB_URL, registerCompany, createUser, makeClock, Client, PASSWORD, silent };
