// backend/src/lib/firebase-admin.ts
// ─────────────────────────────────────────────────────────────────────────────
// Inicialización de Firebase Admin (Authentication + Firestore).
//
// 👉 COLOCA AQUÍ TU ARCHIVO DE CUENTA DE SERVICIO:
//      backend/firebase-service-account.json
//    (Firebase Console → ⚙ Configuración del proyecto → Cuentas de servicio →
//     "Generar nueva clave privada"; renombra el archivo descargado.)
//    La ruta se lee de GOOGLE_APPLICATION_CREDENTIALS en backend/.env
//    (por defecto ./firebase-service-account.json, relativa a backend/).
//    El archivo está en .gitignore: nunca lo subas al repositorio.
//
// Si el archivo no existe, el backend funciona SIN Firebase: el login devuelve
// sólo el token local (válido con DEV_AUTH_BYPASS=true) y no se replica nada
// a Firestore.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { env } from '../config/env';

let app: App | null = null;

function inicializar(): App | null {
  if (getApps().length) return getApps()[0]!;
  const ruta = env.credencialFirebaseAbs;
  if (!fs.existsSync(ruta)) {
    console.warn(`ℹ️  Firebase Admin desactivado: no existe ${ruta}. Coloca ahí firebase-service-account.json para activarlo.`);
    return null;
  }
  try {
    const cuenta = JSON.parse(fs.readFileSync(ruta, 'utf8'));
    const instancia = initializeApp({ credential: cert(cuenta), projectId: cuenta.project_id });
    console.log(`🔥 Firebase Admin inicializado (proyecto ${cuenta.project_id}).`);
    return instancia;
  } catch (e) {
    console.error('❌ No se pudo inicializar Firebase Admin con', ruta, e);
    return null;
  }
}

app = inicializar();

export const firebaseHabilitado = app !== null;
export const firebaseAuth: Auth | null = app ? getAuth(app) : null;
export const firestore: Firestore | null = app ? getFirestore(app) : null;
