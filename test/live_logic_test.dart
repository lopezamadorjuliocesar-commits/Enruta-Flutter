import 'package:enruta/sync/live_logic.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('mensaje FCM de datos: solo `pull` dispara descarga', () {
    expect(isPullMessage({'type': 'pull', 'reason': 'catalog'}), isTrue);
    expect(isPullMessage({'type': 'otra-cosa'}), isFalse);
    expect(isPullMessage({}), isFalse);
  });

  group('documento del dispositivo en Firestore', () {
    test('revocado → desvincular, aunque haya datos nuevos', () {
      expect(signalFromDeviceDoc({'estado': 'revoked', 'datosVersion': 'v2'}, lastSeenVersion: 'v1'), LiveSignal.revoked);
    });
    test('datosVersion nuevo o nunca visto → descargar', () {
      expect(signalFromDeviceDoc({'estado': 'active', 'datosVersion': 'v2'}, lastSeenVersion: 'v1'), LiveSignal.pull);
      expect(signalFromDeviceDoc({'estado': 'active', 'datosVersion': 'v1'}, lastSeenVersion: null), LiveSignal.pull);
    });
    test('misma versión, documento vacío o sin versión → nada', () {
      expect(signalFromDeviceDoc({'estado': 'active', 'datosVersion': 'v1'}, lastSeenVersion: 'v1'), LiveSignal.none);
      expect(signalFromDeviceDoc(null, lastSeenVersion: 'v1'), LiveSignal.none);
      expect(signalFromDeviceDoc({'estado': 'active'}, lastSeenVersion: null), LiveSignal.none);
    });
  });
}
