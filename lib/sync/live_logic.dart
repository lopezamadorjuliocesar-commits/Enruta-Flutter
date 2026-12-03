/// Qué debe hacer la app ante una señal en tiempo real (lógica pura, sin Firebase: se prueba sin plugins).
enum LiveSignal { none, pull, revoked }

/// Mensaje FCM de DATOS que envía el backend: `{type: 'pull', reason: …}`. Solo avisa: la app descarga (`pull`) y no navega a ninguna pantalla.
bool isPullMessage(Map<String, Object?> data) => data['type'] == 'pull';

/// Interpreta `empresas/{id}/dispositivos/{deviceId}`: `estado: revoked` → desvincular; `datosVersion` distinto del último visto
/// (o nunca visto) → hay datos nuevos para descargar.
LiveSignal signalFromDeviceDoc(Map<String, Object?>? doc, {required String? lastSeenVersion}) {
  if (doc == null) return LiveSignal.none;
  if (doc['estado'] == 'revoked') return LiveSignal.revoked;
  final v = doc['datosVersion'];
  if (v is String && v.isNotEmpty && v != lastSeenVersion) return LiveSignal.pull;
  return LiveSignal.none;
}

/// Interpreta `empresas/{id}/usuarios/{uid}` (sesión con código de empresa + correo + PIN): usuario desactivado o `pinVersion` distinto
/// del de esta sesión → el acceso terminó (`revoked`); `datosVersion` nuevo → descargar. El documento nunca trae el PIN ni su hash.
LiveSignal signalFromUserDoc(Map<String, Object?>? doc, {required int pinVersion, required String? lastSeenVersion}) {
  if (doc == null) return LiveSignal.none;
  if (doc['activo'] == false) return LiveSignal.revoked;
  final v = doc['pinVersion'];
  if (v is num && v.toInt() != pinVersion) return LiveSignal.revoked;
  final d = doc['datosVersion'];
  if (d is String && d.isNotEmpty && d != lastSeenVersion) return LiveSignal.pull;
  return LiveSignal.none;
}
