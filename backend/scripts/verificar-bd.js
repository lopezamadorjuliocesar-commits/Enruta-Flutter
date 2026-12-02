'use strict';
// backend/scripts/verificar-bd.js — corrobora las conexiones a las bases de datos de EnRuta.
//
//   cd backend && npm run verificar:bd
//
// Comprueba, con las variables de backend/.env:
//   1. PostgreSQL: conexión, migraciones aplicadas y datos sembrados.
//   2. Firebase Admin: que la cuenta de servicio carga y firma Custom Tokens.
//   3. Firebase Authentication: que el servicio responde para tu proyecto.
//   4. Firestore: escribe, lee y borra un documento de diagnóstico (_diagnostico/verificacion).
//   5. Que la configuración WEB de Firebase (FIREBASE_WEB_PROJECT_ID) sea del mismo proyecto que la cuenta de servicio.
// Sale con código 1 si algo falla. No modifica datos de negocio.
const fs = require('fs');
const path = require('path');
const config = require('./_env')();
const { openConnection } = require('../src/db/postgres');
const { createFirebase } = require('../src/integrations/firebase');

const resultados = [];
/** Corta cualquier comprobación que no responda (p. ej. Firestore sin red reintenta durante minutos). */
const conLimite = (p, ms = 15000) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`sin respuesta en ${ms / 1000} s`)), ms))]);
async function revisar(nombre, prueba) {
  try { resultados.push({ nombre, ok: true, detalle: await prueba() }); } catch (e) { resultados.push({ nombre, ok: false, detalle: (e?.message || String(e)).split('\n')[0] }); }
}

async function main() {
  const destino = config.databaseUrl.replace(/\/\/[^@]*@/, '//***@');
  let conn = null;
  await revisar('PostgreSQL: conexión', async () => {
    conn = await conLimite(openConnection({ url: config.databaseUrl, schema: config.dbSchema, logger: { error() {} } }));
    const v = await conLimite(conn.prepare('select version() AS version').get());
    return `${destino} (esquema ${config.dbSchema}) → ${v.version.split(' on ')[0]}`;
  });

  await revisar('PostgreSQL: migraciones', async () => {
    if (!conn) throw new Error('sin conexión');
    const enDisco = fs.readdirSync(path.join(__dirname, '..', 'migrations')).filter((f) => /^\d+_.+\.sql$/.test(f)).map((f) => f.split('_')[0]);
    const existe = await conn.prepare("select 1 x from information_schema.tables where table_schema=current_schema() and table_name='schema_migrations'").get();
    if (!existe) throw new Error('la base está vacía (corre: npm run migrate o npm run seed:reset)');
    const aplicadas = (await conn.prepare('select version from schema_migrations').all()).map((r) => r.version);
    const faltan = enDisco.filter((m) => !aplicadas.includes(m));
    if (faltan.length) throw new Error(`faltan por aplicar: ${faltan.join(', ')} (corre: npm run migrate)`);
    return `${aplicadas.length} aplicadas, al día con backend/migrations`;
  });

  await revisar('PostgreSQL: datos', async () => {
    if (!conn) throw new Error('sin conexión');
    const n = async (t) => (await conn.prepare(`select count(*) n from ${t}`).get()).n;
    const [empresas, usuarios, clientes, rutas] = [await n('companies'), await n('users'), await n('clients'), await n('routes')];
    if (!empresas || !usuarios) throw new Error('la base está vacía (corre: npm run seed:reset)');
    return `${empresas} empresa(s), ${usuarios} usuarios, ${clientes} clientes, ${rutas} rutas`;
  });
  if (conn) await conn.close();

  const fb = createFirebase(config, { logger: { info() {}, warn() {}, error() {} } });
  const sinCredencial = `Firebase no está activo: ${fb.reason || 'desactivado'} (coloca backend/firebase-service-account.json; ver .env.example)`;

  await revisar('Firebase Admin: cuenta de servicio', async () => {
    if (!fb.enabled) throw new Error(sinCredencial);
    const token = await conLimite(fb.auth.createCustomToken('verificacion-enruta', { torre: false }));
    return `proyecto ${fb.projectId} (${fb.clientEmail}); Custom Token firmado (${token.length} caracteres)`;
  });

  await revisar('Firebase Authentication: servicio', async () => {
    if (!fb.enabled) throw new Error(sinCredencial);
    const lista = await conLimite(fb.auth.listUsers(1));
    const emulador = process.env.FIREBASE_AUTH_EMULATOR_HOST;
    return `responde${emulador ? ` (emulador ${emulador})` : ''}; ${lista.users.length ? 'hay usuarios registrados' : 'aún sin usuarios (se crean al iniciar sesión)'}`;
  });

  await revisar('Firestore: escribir / leer / borrar', async () => {
    if (!fb.enabled) throw new Error(sinCredencial);
    const doc = fb.firestore.doc('_diagnostico/verificacion'); const marca = new Date().toISOString();
    await conLimite(doc.set({ marca, origen: 'npm run verificar:bd' }));
    const leido = await conLimite(doc.get());
    if (leido.get('marca') !== marca) throw new Error('el documento leído no coincide con el escrito');
    await conLimite(doc.delete());
    const emulador = process.env.FIRESTORE_EMULATOR_HOST;
    return `ok${emulador ? ` (emulador ${emulador})` : ''}`;
  });

  await revisar('Web ↔ backend: mismo proyecto de Firebase', async () => {
    if (!fb.enabled) throw new Error(sinCredencial);
    const web = config.firebaseWeb.projectId;
    if (web !== fb.projectId) throw new Error(`la web usa ${web} (FIREBASE_WEB_PROJECT_ID) y el backend ${fb.projectId}: los tokens no serían válidos`);
    return `${fb.projectId} en la cuenta de servicio y en la configuración web`;
  });

  console.log('\nVerificación de bases de datos — EnRuta\n');
  for (const r of resultados) console.log(`${r.ok ? '✅' : '❌'} ${r.nombre}\n     ${r.detalle}`);
  const fallos = resultados.filter((r) => !r.ok).length;
  console.log(fallos ? `\n${fallos} comprobación(es) con fallo.\n` : '\nTodo conectado.\n');
  process.exit(fallos ? 1 : 0);
}

// Un socket que se cae a media comprobación no debe tumbar el informe: esa comprobación ya cuenta como fallo por tiempo.
process.on('uncaughtException', (e) => console.warn(`(aviso de red: ${e.message})`));
void main();
