'use strict';
// Capa de datos sobre PostgreSQL (sustituye a better-sqlite3, ver DECISIONES_TECNICAS §4 y §9).
// Conserva el contrato que usaban los repositorios: conn.prepare(sql).get/all/run(...params),
// ahora asíncrono. Acepta parámetros posicionales `?` o con nombre `@nombre` y los traduce a `$n`.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Client, types } = require('pg');

// BIGINT (centavos, contadores) y NUMERIC (SUM/AVG) se entregan como número, igual que en SQLite.
const parseNumber = (v) => (v === null ? null : Number(v));
const TYPES = {
  getTypeParser(oid, format) {
    if (oid === 20 || oid === 1700) return parseNumber;            // int8, numeric
    return types.getTypeParser(oid, format);
  },
};

/** Traduce `?` y `@nombre` a `$1..$n` sin tocar cadenas, identificadores entre comillas ni comentarios. */
function translate(sql, args) {
  const named = args.length === 1 && args[0] !== null && typeof args[0] === 'object' && !Array.isArray(args[0]) && !Buffer.isBuffer(args[0]);
  const values = []; const byName = new Map(); let pos = 0; let out = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'" || ch === '"') {                                  // literal o identificador
      let j = i + 1;
      while (j < sql.length) { if (sql[j] === ch) { if (sql[j + 1] === ch) { j += 2; continue; } break; } j++; }
      out += sql.slice(i, j + 1); i = j; continue;
    }
    if (ch === '-' && sql[i + 1] === '-') { const j = sql.indexOf('\n', i); const end = j < 0 ? sql.length : j; out += sql.slice(i, end); i = end - 1; continue; }
    if (ch === '?') {
      if (named) throw new Error('Mezcla de parámetros posicionales y con nombre');
      values.push(args[pos++]); out += `$${values.length}`; continue;
    }
    if (ch === '@' && /[A-Za-z_]/.test(sql[i + 1] || '')) {
      let j = i + 1; while (j < sql.length && /\w/.test(sql[j])) j++;
      const name = sql.slice(i + 1, j);
      if (!named) throw new Error(`Falta el objeto de parámetros para @${name}`);
      if (!(name in args[0])) throw new Error(`Falta el parámetro con nombre @${name}`);
      if (!byName.has(name)) { values.push(args[0][name]); byName.set(name, values.length); }
      out += `$${byName.get(name)}`; i = j - 1; continue;
    }
    out += ch;
  }
  if (!named && pos !== args.length && !(pos === 0 && args.length === 0)) throw new Error(`Se esperaban ${pos} parámetros y llegaron ${args.length}`);
  return { text: out, values: values.map(norm) };
}
const norm = (v) => (v === undefined ? null : v === true ? 1 : v === false ? 0 : v);

class PgConnection {
  constructor({ url, schema = 'public', logger = console }) {
    this.url = url; this.schema = schema; this.logger = logger; this.client = null; this.closed = false;
  }
  async connect() {
    if (this.client) return this.client;
    const client = new Client({ connectionString: this.url, types: TYPES, options: `-c search_path="${this.schema}"` });
    client.on('error', (e) => { this.logger.error?.(`[db] conexión perdida: ${e.message}`); if (this.client === client) this.client = null; });
    await client.connect();
    if (this.schema !== 'public') await client.query(`CREATE SCHEMA IF NOT EXISTS "${this.schema}"`);
    this.client = client;
    return client;
  }
  async query(text, values) {
    if (this.closed) throw new Error('La conexión a la base de datos está cerrada');
    const c = await this.connect();
    return c.query({ text, values });
  }
  /** Ejecuta uno o varios enunciados sin parámetros (migraciones, BEGIN/COMMIT). */
  async exec(sql) { if (this.closed) throw new Error('La conexión a la base de datos está cerrada'); return (await this.connect()).query(sql); }
  prepare(sql) {
    return {
      get: async (...a) => { const q = translate(sql, a); return (await this.query(q.text, q.values)).rows[0]; },
      all: async (...a) => { const q = translate(sql, a); return (await this.query(q.text, q.values)).rows; },
      run: async (...a) => { const q = translate(sql, a); const r = await this.query(q.text, q.values); return { changes: r.rowCount ?? 0, rows: r.rows, lastInsertRowid: r.rows?.[0]?.id }; },
    };
  }
  async close() { if (this.closed) return; this.closed = true; const c = this.client; this.client = null; if (c) await c.end().catch(() => {}); }
  /** Borra el esquema completo (solo pruebas). */
  async dropSchema() {
    if (this.schema === 'public') throw new Error('No se borra el esquema public');
    const c = await this.connect(); await c.query(`DROP SCHEMA IF EXISTS "${this.schema}" CASCADE`);
  }
}

async function openConnection({ url, schema = 'public', logger } = {}) {
  const conn = new PgConnection({ url, schema, logger });
  await conn.connect();
  return conn;
}

/** Aplica migraciones numeradas (solo hacia adelante) verificando checksum de las ya aplicadas. */
async function migrate(conn, dir = path.resolve(__dirname, '..', '..', 'migrations')) {
  await conn.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at TEXT NOT NULL)`);
  const files = fs.readdirSync(dir).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
  const applied = new Map((await conn.prepare('SELECT version, checksum FROM schema_migrations').all()).map((r) => [r.version, r.checksum]));
  const done = [];
  for (const file of files) {
    const version = file.split('_')[0];
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    const checksum = crypto.createHash('sha256').update(sql).digest('hex');
    if (applied.has(version)) {
      if (applied.get(version) !== checksum) throw new Error(`La migración ${file} cambió después de aplicarse. Crea una migración nueva en lugar de editarla.`);
      continue;
    }
    await conn.exec('BEGIN');
    try {
      await conn.exec(sql);
      await conn.prepare('INSERT INTO schema_migrations (version,name,checksum,applied_at) VALUES (?,?,?,?)').run(version, file, checksum, new Date().toISOString());
      await conn.exec('COMMIT');
    } catch (e) { await conn.exec('ROLLBACK').catch(() => {}); throw new Error(`Falló la migración ${file}: ${e.message}`); }
    done.push(file);
  }
  return done;
}

/** Mutex FIFO: una sola conexión compartida; ninguna lectura debe ver una transacción ajena a medias (DT-04). */
class Mutex {
  constructor() { this.tail = Promise.resolve(); }
  async acquire() {
    let release;
    const next = new Promise((r) => { release = r; });
    const prev = this.tail;
    this.tail = prev.then(() => next);
    await prev;
    return release;
  }
}

/**
 * Store: único punto de acceso a datos para servicios.
 *  - read(fn): lectura con exclusión mutua.
 *  - tx(fn):   transacción BEGIN … COMMIT/ROLLBACK.
 * Dentro de `fn` NO se debe volver a llamar a read/tx (interbloqueo). Trabajo lento (bcrypt, red) va FUERA.
 */
class Store {
  constructor(conn, createRepositories) {
    this.conn = conn; this.mutex = new Mutex(); this.createRepositories = createRepositories; this.closed = false;
    /** Observadores de lo que se confirmó en una transacción (p. ej. alertas que se replican en Firestore). */
    this.commitListeners = new Set();
  }
  /** fn(events) se llama tras cada COMMIT con lo que los repositorios anotaron en conn.emitted; devuelve la baja. */
  onCommit(fn) { this.commitListeners.add(fn); return () => this.commitListeners.delete(fn); }
  async read(fn) {
    const release = await this.mutex.acquire();
    try { return await fn(this.createRepositories(this.conn)); } finally { release(); }
  }
  async tx(fn) {
    const release = await this.mutex.acquire();
    try {
      await this.conn.exec('BEGIN');
      this.conn.emitted = [];
      try {
        const out = await fn(this.createRepositories(this.conn));
        await this.conn.exec('COMMIT');
        const emitted = this.conn.emitted; this.conn.emitted = null;
        if (emitted.length) for (const l of this.commitListeners) { try { l(emitted); } catch { /* un observador no rompe la transacción */ } }
        return out;
      } catch (e) { this.conn.emitted = null; try { await this.conn.exec('ROLLBACK'); } catch { /* ya cerrada */ } throw e; }
    } finally { release(); }
  }
  async close() {
    if (this.closed) return; this.closed = true;
    const release = await this.mutex.acquire();
    try { await this.conn.close(); } finally { release(); }
  }
}

module.exports = { openConnection, migrate, Store, Mutex, translate, PgConnection };
