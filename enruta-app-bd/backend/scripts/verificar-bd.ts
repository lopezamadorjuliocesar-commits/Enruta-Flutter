// backend/scripts/verificar-bd.ts — corrobora las conexiones a las bases de datos de EnRuta.
//
//   cd backend && npm run verificar:bd
//
// Comprueba, con las variables de backend/.env:
//   1. PostgreSQL: conexión, migraciones aplicadas y datos sembrados.
//   2. Firebase Admin: que la cuenta de servicio carga y firma Custom Tokens.
//   3. Firebase Authentication: que el servicio responde para tu proyecto.
//   4. Firestore: escribe, lee y borra un documento de diagnóstico (_diagnostico/verificacion).
//   5. Que el proyecto de Firebase del frontend (src/environments) sea el mismo que el del backend.
// Sale con código 1 si algo falla. No modifica datos de negocio.
import fs from 'node:fs';
import path from 'node:path';
import { BACKEND_ROOT, env } from '../src/config/env';
import { firebaseAuth, firebaseHabilitado, firestore } from '../src/lib/firebase-admin';
import { prisma } from '../src/lib/prisma';

type Resultado = { nombre: string; ok: boolean; detalle: string };
const resultados: Resultado[] = [];

/** Corta cualquier comprobación que no responda (p. ej. Firestore sin red reintenta durante minutos). */
function conLimite<T>(p: Promise<T>, ms = 15000): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`sin respuesta en ${ms / 1000} s`)), ms))]);
}

async function revisar(nombre: string, prueba: () => Promise<string>) {
  try {
    resultados.push({ nombre, ok: true, detalle: await prueba() });
  } catch (e) {
    resultados.push({ nombre, ok: false, detalle: e instanceof Error ? e.message.split('\n')[0]! : String(e) });
  }
}

const sinCredencial = 'Firebase Admin no está activo: falta backend/firebase-service-account.json (ver .env.example)';

async function main() {
  const destino = env.DATABASE_URL.replace(/\/\/[^@]*@/, '//***@');

  await revisar('PostgreSQL: conexión', async () => {
    const [v] = await conLimite(prisma.$queryRaw<{ version: string }[]>`select version()`);
    return `${destino} → ${v!.version.split(' on ')[0]}`;
  });

  await revisar('PostgreSQL: migraciones', async () => {
    const enDisco = fs.readdirSync(path.join(BACKEND_ROOT, 'prisma', 'migrations'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    const aplicadas = await conLimite(prisma.$queryRaw<{ migration_name: string }[]>`select migration_name from _prisma_migrations where finished_at is not null and rolled_back_at is null`);
    const faltan = enDisco.filter((m) => !aplicadas.some((a) => a.migration_name === m));
    if (faltan.length) throw new Error(`faltan por aplicar: ${faltan.join(', ')} (corre: npx prisma migrate deploy)`);
    return `${aplicadas.length} aplicadas, al día con prisma/migrations`;
  });

  await revisar('PostgreSQL: datos', async () => {
    const [empresas, usuarios, rutas, clientes] = await conLimite(Promise.all([prisma.empresa.count(), prisma.usuario.count(), prisma.ruta.count(), prisma.cliente.count()]));
    if (!empresas || !usuarios) throw new Error('la base está vacía (corre: npm run db:seed)');
    return `${empresas} empresa(s), ${usuarios} usuarios, ${clientes} clientes, ${rutas} rutas`;
  });

  await revisar('Firebase Admin: cuenta de servicio', async () => {
    if (!firebaseHabilitado || !firebaseAuth) throw new Error(sinCredencial);
    const cuenta = JSON.parse(fs.readFileSync(env.credencialFirebaseAbs, 'utf8')) as { project_id: string; client_email: string };
    const token = await conLimite(firebaseAuth.createCustomToken('verificacion-enruta', { rol: 'ADMIN' }));
    return `proyecto ${cuenta.project_id} (${cuenta.client_email}); Custom Token firmado (${token.length} caracteres)`;
  });

  await revisar('Firebase Authentication: servicio', async () => {
    if (!firebaseAuth) throw new Error(sinCredencial);
    const lista = await conLimite(firebaseAuth.listUsers(1));
    const emulador = process.env['FIREBASE_AUTH_EMULATOR_HOST'];
    return `responde${emulador ? ` (emulador ${emulador})` : ''}; ${lista.users.length ? 'hay usuarios registrados' : 'aún sin usuarios (se crean al iniciar sesión)'}`;
  });

  await revisar('Firestore: escribir / leer / borrar', async () => {
    if (!firestore) throw new Error(sinCredencial);
    const doc = firestore.doc('_diagnostico/verificacion');
    const marca = new Date().toISOString();
    await conLimite(doc.set({ marca, origen: 'npm run verificar:bd' }));
    const leido = await conLimite(doc.get());
    if (leido.get('marca') !== marca) throw new Error('el documento leído no coincide con el escrito');
    await conLimite(doc.delete());
    const emulador = process.env['FIRESTORE_EMULATOR_HOST'];
    return `ok${emulador ? ` (emulador ${emulador})` : ''}`;
  });

  await revisar('Frontend ↔ backend: mismo proyecto de Firebase', async () => {
    if (!fs.existsSync(env.credencialFirebaseAbs)) throw new Error(sinCredencial);
    const delBackend = (JSON.parse(fs.readFileSync(env.credencialFirebaseAbs, 'utf8')) as { project_id: string }).project_id;
    const entornos = ['environment.ts', 'environment.development.ts'].map((f) => path.join(BACKEND_ROOT, '..', 'src', 'environments', f));
    const proyectos = entornos.map((f) => (fs.readFileSync(f, 'utf8').match(/projectId:\s*["']([^"']+)["']/) ?? [])[1] ?? '(sin projectId)');
    const distintos = proyectos.filter((p) => p !== delBackend);
    if (distintos.length) throw new Error(`el frontend usa ${proyectos.join(' / ')} y el backend ${delBackend}: los tokens no serían válidos`);
    return `${delBackend} en backend y en src/environments`;
  });

  console.log('\nVerificación de bases de datos — EnRuta\n');
  for (const r of resultados) console.log(`${r.ok ? '✅' : '❌'} ${r.nombre}\n     ${r.detalle}`);
  const fallos = resultados.filter((r) => !r.ok).length;
  console.log(fallos ? `\n${fallos} comprobación(es) con fallo.\n` : '\nTodo conectado.\n');
  await prisma.$disconnect();
  process.exit(fallos ? 1 : 0);
}

// Un socket que se cae a media comprobación (red inestable, proxy) no debe tumbar el informe: esa comprobación ya cuenta como fallo por tiempo.
process.on('uncaughtException', (e) => console.warn(`(aviso de red: ${e.message})`));
void main();
