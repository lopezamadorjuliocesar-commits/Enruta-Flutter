'use strict';
// Firebase: SOLO Authentication (Custom Tokens) y Firestore (réplica en tiempo real de GPS y alertas).
// PostgreSQL sigue siendo la fuente de verdad; Firestore es una copia de lectura para la torre de control.
//
// 👉 COLOCA AQUÍ TU CUENTA DE SERVICIO: backend/firebase-service-account.json
//    (Firebase Console → ⚙ Configuración del proyecto → Cuentas de servicio → «Generar nueva clave privada»).
//    La ruta se lee de GOOGLE_APPLICATION_CREDENTIALS (relativa a backend/). El archivo está en .gitignore.
//
// Sin ese archivo el backend funciona igual que antes (sesiones propias + SSE) y aquí no se hace nada.
//
// Documentos que escribe (ver firestore.rules en la raíz):
//   empresas/{companyId}/posiciones/{routeId}   última posición de cada ruta (REAL o SIMULATED)
//   empresas/{companyId}/alertas/{notificationId}
//   empresas/{companyId}/vinculaciones/{jti}                        estado del QR de vinculación
//   empresas/{companyId}/dispositivos/{deviceId}                    estado del dispositivo móvil (active|revoked) y `datosVersion` (avisa que hay datos nuevos)
//   empresas/{companyId}/dispositivos/{deviceId}/posicion/actual    última posición GPS del dispositivo
const fs = require('fs');
const path = require('path');

/** Máximo que una petición espera a Firestore; si tarda más, la escritura sigue en segundo plano. */
const ESPERA_MAX_MS = 3000;

function createFirebase(config, { logger = console, adminModule } = {}) {
  const off = { enabled: false, projectId: null, reason: '', async customToken() { return null; }, async deviceToken() { return null; }, messaging: null, async replicate() { return 'off'; }, firestore: null, auth: null };
  if (!config.firebaseEnabled) return { ...off, reason: 'FIREBASE_ENABLED=false' };
  const file = path.resolve(config.backendRoot, config.firebaseCredentials);
  if (!fs.existsSync(file)) return { ...off, reason: `no existe ${file}` };

  let account;
  try { account = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { logger.error?.(`[firebase] la cuenta de servicio no es JSON válido: ${e.message}`); return { ...off, reason: 'cuenta de servicio inválida' }; }
  const { initializeApp, cert, getApps } = adminModule?.app || require('firebase-admin/app');
  const { getAuth } = adminModule?.auth || require('firebase-admin/auth');
  const { getFirestore } = adminModule?.firestore || require('firebase-admin/firestore');
  const { getMessaging } = adminModule?.messaging || require('firebase-admin/messaging');
  const name = `enruta-${account.project_id}`;
  const app = getApps().find((a) => a.name === name) || initializeApp({ credential: cert(account), projectId: account.project_id }, name);
  const auth = getAuth(app); const firestore = getFirestore(app); const messaging = getMessaging(app);
  logger.info?.(`[firebase] activo (proyecto ${account.project_id})`);

  async function replicate(description, write) {
    let timer;
    const limit = new Promise((r) => { timer = setTimeout(() => r('timeout'), ESPERA_MAX_MS); });
    const result = Promise.resolve().then(write).then(() => 'ok', (e) => { logger.warn?.(`[firebase] no se pudo replicar ${description}: ${e.message}`); return 'error'; });
    const out = await Promise.race([result, limit]); clearTimeout(timer);
    if (out === 'timeout') logger.warn?.(`[firebase] ${description} tarda más de ${ESPERA_MAX_MS / 1000} s; se termina en segundo plano.`);
    return out;
  }

  return {
    enabled: true, projectId: account.project_id, clientEmail: account.client_email, reason: '', auth, firestore, messaging, replicate,
    /** Custom Token del dispositivo móvil: uid = id del dispositivo; solo puede leer su propio documento (ver firestore.rules). */
    async deviceToken(device) { return auth.createCustomToken(device.id, { empresaId: device.companyId, dispositivo: true, deviceId: device.id }); },
    /** Custom Token con los claims que usan firestore.rules. El uid es el id del usuario en PostgreSQL. */
    async customToken(ctx) {
      const centros = ctx.accessibleCenterIds.length > 15 ? ['*'] : ctx.accessibleCenterIds;
      return auth.createCustomToken(ctx.userId, { empresaId: ctx.companyId, torre: ctx.can('tracking.read'), centros });
    },
  };
}

/** Conecta el bus de eventos con Firestore: cada posición publicada se copia como «última posición» de su ruta. */
function replicateBusToFirestore(bus, firebase) {
  if (!firebase.enabled) return () => {};
  return bus.tap((evt) => {
    if (evt.type !== 'position' || !evt.data?.routeId) return;
    const d = evt.data;
    void firebase.replicate(`la posición de la ruta ${d.routeId}`, () => firebase.firestore.doc(`empresas/${evt.companyId}/posiciones/${d.routeId}`).set({
      empresaId: evt.companyId, centroId: evt.centerId ?? null, routeId: d.routeId, lat: d.lat, lng: d.lng, source: d.source, recordedAt: d.recordedAt,
    }));
  });
}

/** Copia una notificación (alerta) recién creada. */
function replicateAlert(firebase, n) {
  if (!firebase.enabled) return Promise.resolve('off');
  return firebase.replicate(`la alerta ${n.id}`, () => firebase.firestore.doc(`empresas/${n.companyId}/alertas/${n.id}`).set({
    empresaId: n.companyId, centroId: n.centerId ?? null, categoria: n.category, titulo: n.title, detalle: n.detail ?? null, creadaEn: n.createdAt,
  }));
}

module.exports = { createFirebase, replicateBusToFirestore, replicateAlert, ESPERA_MAX_MS };
