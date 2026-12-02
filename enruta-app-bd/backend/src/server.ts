// backend/src/server.ts — punto de entrada.
import { env } from './config/env';
import { crearApp } from './app';
import { prisma } from './lib/prisma';

const app = crearApp();
const server = app.listen(env.PORT, () => {
  console.log(`🚚 EnRuta API escuchando en http://localhost:${env.PORT}/api/v1  (DEV_AUTH_BYPASS=${env.DEV_AUTH_BYPASS})`);
});

async function apagar(senal: string) {
  console.log(`\n${senal} recibido, cerrando…`);
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGINT', () => void apagar('SIGINT'));
process.on('SIGTERM', () => void apagar('SIGTERM'));
