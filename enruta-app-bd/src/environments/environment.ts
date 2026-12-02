// src/environments/environment.ts
// Entorno de PRODUCCIÓN (`ng build`). En desarrollo (`ng serve`) Angular lo
// reemplaza por environment.development.ts (ver "fileReplacements" en angular.json).

export const environment = {
  production: true,

  /** URL base de la API REST del backend (carpeta backend/). Cámbiala por tu dominio al desplegar. */
  apiUrl: 'http://localhost:3000/api/v1',

  // ════════════════════════════════════════════════════════════════════════
  // 👇 PEGAR AQUÍ TU OBJETO firebaseConfig DE FIREBASE CONSOLE 👇
  //    Firebase Console → ⚙ Configuración del proyecto → General →
  //    "Tus apps" → App web → "Configuración del SDK" → Config.
  //    Reemplaza los valores "PEGAR_AQUI_..." (no son secretos: la seguridad
  //    la dan firestore.rules y el backend). Mientras sigan como placeholder,
  //    la app funciona sin Firebase (login local + torre por sondeo REST).
  // ════════════════════════════════════════════════════════════════════════
  firebase: {
    apiKey: "AIzaSyAY_p7G11MTM-axfIIzCmk6tmVM4kI1phk",
  authDomain: "enruta-app-f9773.firebaseapp.com",
  projectId: "enruta-app-f9773",
  storageBucket: "enruta-app-f9773.firebasestorage.app",
  messagingSenderId: "107799972398",
  appId: "1:107799972398:web:93c5a28742e951fe0b6dbf"
  },
  // ☝ FIN DEL BLOQUE firebaseConfig ☝
};
