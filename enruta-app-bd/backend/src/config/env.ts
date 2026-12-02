// backend/src/config/env.ts — variables de entorno validadas con Zod.
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

/** Carpeta raíz del backend (contiene package.json, .env y uploads/). */
export const BACKEND_ROOT = path.resolve(__dirname, '..', '..');

dotenv.config({ path: path.join(BACKEND_ROOT, '.env') });

const booleano = z
  .string()
  .optional()
  .transform((v) => (v ?? '').trim().toLowerCase() === 'true');

const esquema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CORS_ORIGIN: z.string().default('http://localhost:4200'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL es obligatoria (ver backend/.env.example)'),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET debe tener al menos 16 caracteres'),
  JWT_EXPIRES_IN: z.string().default('12h'),
  UPLOAD_DIR: z.string().default('./uploads'),
  UPLOAD_MAX_MB: z.coerce.number().positive().default(8),
  GOOGLE_APPLICATION_CREDENTIALS: z.string().default('./firebase-service-account.json'),
  DEV_AUTH_BYPASS: booleano,
  /** Servidor OSRM para optimizar rutas por calles reales (ver docker-compose.yml, perfil "osrm"). */
  OSRM_URL: z.string().url().default('https://router.project-osrm.org'),
});

const parsed = esquema.safeParse(process.env);
if (!parsed.success) {
  console.error('❌ Variables de entorno inválidas:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = {
  ...parsed.data,
  corsOrigins: parsed.data.CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean),
  uploadDirAbs: path.resolve(BACKEND_ROOT, parsed.data.UPLOAD_DIR),
  credencialFirebaseAbs: path.resolve(BACKEND_ROOT, parsed.data.GOOGLE_APPLICATION_CREDENTIALS),
};

if (env.NODE_ENV === 'production' && env.DEV_AUTH_BYPASS) {
  console.warn('⚠️  DEV_AUTH_BYPASS=true en producción: se aceptan tokens locales sin Firebase. Desactívalo.');
}
