'use strict';
// REINICIA los datos demo: borra la BD y ./storage, vuelve a migrar y siembra. Es el ÚNICO comando destructivo (DT-02).
// Detén el backend antes de ejecutarlo.
const fs = require('fs');
const config = require('./_env')();
if (config.production) { console.error('seed:reset está prohibido con NODE_ENV=production.'); process.exit(1); }
if (!process.argv.includes('--yes') && process.env.SEED_RESET_CONFIRM !== '1') {
  console.error(`Este comando BORRA el esquema ${config.dbSchema} de la base de datos y ${config.storageDir}. Confirma con: npm run seed:reset  (incluye --yes) o SEED_RESET_CONFIRM=1.`); process.exit(1);
}
const { openConnection, migrate, Store } = require('../src/db/postgres');
const createRepositories = require('../src/repositories');
const { CATALOG } = require('../src/services/permissions');
const { seedDemo } = require('../src/seed/demo');

(async () => {
  fs.rmSync(config.storageDir, { recursive: true, force: true });
  const conn = await openConnection({ url: config.databaseUrl, schema: config.dbSchema });
  // Borra y recrea el esquema completo (tablas, secuencias, disparadores) antes de migrar.
  await conn.exec(`DROP SCHEMA IF EXISTS "${config.dbSchema}" CASCADE; CREATE SCHEMA "${config.dbSchema}"`);
  await migrate(conn);
  const store = new Store(conn, createRepositories);
  await store.tx((r) => r.permissions.sync(CATALOG));
  const s = await seedDemo(store, { bcryptCost: config.bcryptCost });
  await store.close();
  console.log(`Datos demo restablecidos en el esquema ${config.dbSchema}\nContraseña de todos los usuarios demo: ${s.password}`);
  for (const c of s.companies) console.log(`\n${c.name}\n  ${c.users.join('\n  ')}`);
})().catch((e) => { console.error(e); process.exit(1); });
