'use strict';
const path = require('path');
const { createConfig, validateConfig, loadEnvFile, BACKEND_ROOT } = require('./config');

loadEnvFile(path.join(BACKEND_ROOT, '.env'));
const config = createConfig(process.env);
const errors = validateConfig(config);
if (errors.length) { console.error('Configuración inválida:\n - ' + errors.join('\n - ')); process.exit(1); }
process.env.PAC_MODE = config.pacMode;

const { createRuntime } = require('./runtime');

(async () => {
  const rt = await createRuntime(config);
  await rt.queue.start();
  const server = rt.app.listen(config.port, config.host, () => {
    console.log(`EnRuta API escuchando en http://${config.host}:${config.port}  (BD: ${config.databaseUrl.replace(/\/\/[^@]*@/, '//***@')}${config.dbSchema !== 'public' ? ` · esquema ${config.dbSchema}` : ''})`);
    console.log(`Modos → RFC: ${rt.adapters.rfc.mode} · correo: ${rt.adapters.mail.mode} · PAC: ${config.pacMode}`);
    if (rt.adapters.rfc.mode === 'idoo' && !['SANDBOX', 'PRODUCTION'].includes(rt.adapters.rfc.environment())) console.warn('AVISO: RFC_MODE=idoo pero IDOO_API_KEY no es una clave idoo_sk_test_/idoo_sk_live_ válida.');
    console.log(`URLs públicas → web: ${config.publicWebUrl || '(sin definir)'} · API: ${config.publicApiUrl || '(sin definir)'} · CORS: ${config.corsOrigins.join(', ') || '(ninguno)'}`);
  });
  const stop = async () => { server.close(); await rt.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
})().catch((e) => {
  console.error('No se pudo iniciar:', e.message || e);
  if (/ECONNREFUSED|password authentication|does not exist/.test(String(e.message))) console.error('¿Está arriba PostgreSQL? Ejecuta `docker compose up -d postgres` en la raíz y revisa DATABASE_URL en backend/.env.');
  process.exit(1);
});
