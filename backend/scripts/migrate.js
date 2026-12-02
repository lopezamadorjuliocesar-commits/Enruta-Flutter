'use strict';
const config = require('./_env')();
const { openConnection, migrate } = require('../src/db/postgres');
(async () => {
  const conn = await openConnection({ url: config.databaseUrl, schema: config.dbSchema });
  try {
    const applied = await migrate(conn);
    console.log(applied.length ? `Migraciones aplicadas: ${applied.join(', ')}` : 'Base de datos al día (sin migraciones pendientes).', `\nBD: ${config.databaseUrl.replace(/\/\/[^@]*@/, '//***@')} · esquema ${config.dbSchema}`);
  } finally { await conn.close(); }
})().catch((e) => { console.error(e.message || e); process.exit(1); });
