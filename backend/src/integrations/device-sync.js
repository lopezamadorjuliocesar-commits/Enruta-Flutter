'use strict';
// Tiempo real hacia los dispositivos móviles, todo derivado de los eventos del bus (PostgreSQL sigue siendo la fuente de verdad):
//  · Firestore  empresas/{id}/dispositivos/{deviceId}  → estado (active|revoked) y `datosVersion`: la app lo escucha en primer plano.
//  · Firestore  empresas/{id}/dispositivos/{deviceId}/posicion/actual → última posición GPS (la torre de control la muestra por dispositivo).
//  · FCM        mensaje de DATOS (sin notificación visible) { type:'pull', reason }: la app solo descarga (`pull`) en segundo plano o al abrir.
// Sin cuenta de servicio de Firebase no se hace nada y el resto del backend funciona igual.

/** Evento del bus → motivo del aviso y destinatarios. */
const RULES = {
  'catalog.changed': { reason: 'catalog', to: 'company' },
  'config.published': { reason: 'config', to: 'company' },
  'route.assigned': { reason: 'route.assigned', to: 'driver' },
  'route.cancelled': { reason: 'route.cancelled', to: 'driver' },
  'device.revoked': { reason: 'device.revoked', to: 'device' },
};

function createDeviceSync({ firebase, store, bus, clock = Date.now, logger = console }) {
  if (!firebase?.enabled) return { enabled: false, off() {}, async handle() { return 'off'; } };
  const now = () => new Date(clock()).toISOString();
  const docOf = (companyId, deviceId) => firebase.firestore.doc(`empresas/${companyId}/dispositivos/${deviceId}`);

  async function targetsOf(evt, rule) {
    return store.read(async (r) => {
      if (rule.to === 'company') return r.pushTargets.company(evt.companyId);
      if (rule.to === 'device') return (await r.pushTargets.device(evt.data?.deviceId)).filter((d) => d.company_id === evt.companyId);
      return evt.userId ? r.pushTargets.driverUser(evt.companyId, evt.userId) : [];
    });
  }

  async function push(devices, rule) {
    const withToken = devices.filter((d) => d.fcm_token);
    if (!withToken.length || !firebase.messaging) return 0;
    let sent = 0;
    // `send` por dispositivo (grupos de 50): `sendEachForMulticast` se queda colgado en algunos entornos con proxy.
    for (let i = 0; i < withToken.length; i += 50) {
      const chunk = withToken.slice(i, i + 50);
      const results = await Promise.all(chunk.map((d) => firebase.messaging.send({ token: d.fcm_token, data: { type: 'pull', reason: rule.reason }, android: { priority: 'high', ttl: 3600 * 1000 } })
        .then(() => ({ success: true }), (error) => ({ success: false, error }))));
      for (const [k, item] of results.entries()) {
        if (item.success) { sent += 1; continue; }
        // Token caducado o app desinstalada: se limpia para no insistir.
        if (/registration-token-not-registered|invalid-registration-token|invalid-argument/.test(item.error?.code || '')) await store.tx((r) => r.pushTargets.clearFcm(chunk[k].id, chunk[k].fcm_token)).catch(() => {});
      }
    }
    return sent;
  }

  async function handle(evt) {
    try {
      if (evt.type === 'device.linked') {
        await firebase.replicate(`el dispositivo ${evt.data.deviceId}`, () => docOf(evt.companyId, evt.data.deviceId).set({ empresaId: evt.companyId, deviceId: evt.data.deviceId, alias: evt.data.alias ?? null, estado: 'active', datosVersion: now(), actualizadoEn: now() }, { merge: true }));
        return 'linked';
      }
      if (evt.type === 'device.position') {
        const d = evt.data;
        await firebase.replicate(`la posición del dispositivo ${d.deviceId}`, () => firebase.firestore.doc(`empresas/${evt.companyId}/dispositivos/${d.deviceId}/posicion/actual`)
          .set({ empresaId: evt.companyId, deviceId: d.deviceId, alias: d.alias ?? null, lat: d.lat, lng: d.lng, accuracyM: d.accuracyM ?? null, speedMps: d.speedMps ?? null, heading: d.heading ?? null, recordedAt: d.recordedAt }));
        return 'position';
      }
      const rule = RULES[evt.type]; if (!rule) return 'ignored';
      const devices = await targetsOf(evt, rule);
      if (evt.type === 'device.revoked') {
        await firebase.replicate(`la revocación de ${evt.data.deviceId}`, () => docOf(evt.companyId, evt.data.deviceId).set({ empresaId: evt.companyId, deviceId: evt.data.deviceId, estado: 'revoked', datosVersion: now(), actualizadoEn: now() }, { merge: true }));
      } else {
        // Teléfonos con sesión de usuario (código de empresa + correo + PIN): escuchan `empresas/{id}` (avisos de empresa) y su `usuarios/{uid}` (avisos propios).
        if (rule.to === 'company') await firebase.replicate(`el aviso a la empresa ${evt.companyId}`, () => firebase.firestore.doc(`empresas/${evt.companyId}`).set({ empresaId: evt.companyId, datosVersion: now(), motivo: rule.reason }, { merge: true }));
        if (rule.to === 'driver' && evt.userId) await firebase.replicate(`el aviso al usuario ${evt.userId}`, () => firebase.firestore.doc(`empresas/${evt.companyId}/usuarios/${evt.userId}`).set({ empresaId: evt.companyId, userId: evt.userId, datosVersion: now(), motivo: rule.reason }, { merge: true }));
        // `datosVersion` cambia → la app que está abierta lo ve por Firestore y descarga; la que no, recibe el FCM.
        await Promise.all(devices.map((d) => firebase.replicate(`el aviso al dispositivo ${d.id}`, () => docOf(evt.companyId, d.id).set({ empresaId: evt.companyId, deviceId: d.id, estado: 'active', datosVersion: now(), motivo: rule.reason, actualizadoEn: now() }, { merge: true }))));
      }
      return { pushed: await push(devices, rule), devices: devices.length };
    } catch (e) { logger.warn?.(`[device-sync] ${evt.type}: ${e.message}`); return 'error'; }
  }

  const off = bus.tap((evt) => { void handle(evt); });
  return { enabled: true, off, handle };
}

module.exports = { createDeviceSync, RULES };
