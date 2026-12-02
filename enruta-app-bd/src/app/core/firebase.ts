// src/app/core/firebase.ts
// Firebase se usa SOLO para Authentication (identidad) y Firestore (telemetría en vivo de la torre).
// La configuración se lee de src/environments/environment*.ts (bloque "PEGAR AQUÍ TU OBJETO firebaseConfig").
import { EnvironmentProviders } from '@angular/core';
import { initializeApp, provideFirebaseApp } from '@angular/fire/app';
import { getAuth, provideAuth } from '@angular/fire/auth';
import { getFirestore, provideFirestore } from '@angular/fire/firestore';
import { environment } from '../../environments/environment';

/** true cuando ya pegaste tu firebaseConfig real (los placeholders empiezan con "PEGAR_AQUI"). */
export const firebaseConfigurado = !Object.values(environment.firebase).some((v) => String(v).includes('PEGAR_AQUI'));

/** Providers de Firebase (vacío si no está configurado → la app funciona sin Firebase). */
export function proveerFirebase(): EnvironmentProviders[] {
  if (!firebaseConfigurado) return [];
  return [
    provideFirebaseApp(() => initializeApp(environment.firebase)),
    provideAuth(() => getAuth()),
    provideFirestore(() => getFirestore()),
  ];
}
