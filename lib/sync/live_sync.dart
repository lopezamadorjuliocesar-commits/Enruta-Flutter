import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../app/providers.dart';
import '../services/device_link_service.dart';
import '../services/firebase_live_service.dart';
import '../services/remote_auth_service.dart';
import 'pull_controller.dart';
import 'remote_session_guard.dart';

/// ¿Firebase quedó inicializado en el arranque? (`main.dart` lo sobrescribe). Por omisión falso: las pruebas y las
/// compilaciones sin `google-services.json` funcionan igual, solo sin tiempo real.
final firebaseReadyProvider = Provider<bool>((_) => false);

final firebaseLiveServiceProvider = Provider<FirebaseLiveService>((_) => FirebaseLiveService());

class LiveSyncState {
  const LiveSyncState(this.label, {this.active = false});
  final String label;
  final bool active;
}

final liveSyncProvider = NotifierProvider<LiveSyncController, LiveSyncState>(LiveSyncController.new);

/// Tiempo real mientras haya sesión (código de empresa + correo + PIN) o un dispositivo vinculado por QR, y Firebase disponible:
///  · con sesión: escucha `empresas/{id}/usuarios/{uid}` y `empresas/{id}` → descarga ante avisos del panel y cierra la sesión si el
///    administrador cambia el PIN o desactiva al usuario;
///  · solo dispositivo: escucha su documento y FCM (como antes).
/// Además, con sesión comprueba cada 5 min contra el servidor que siga vigente (cubre el caso sin Firebase).
class LiveSyncController extends Notifier<LiveSyncState> {
  String? _key;
  Timer? _timer;

  @override
  LiveSyncState build() {
    final service = ref.read(firebaseLiveServiceProvider); // no se puede usar `ref` dentro de onDispose
    ref.onDispose(() {
      _timer?.cancel();
      unawaited(service.stop());
    });
    ref.listen<RemoteSession?>(remoteSessionProvider, (_, _) => unawaited(_reconcile()));
    ref.listen<RemoteEndpoint?>(remoteEndpointProvider, (_, _) => unawaited(_reconcile()));
    Future.microtask(_reconcile);
    return const LiveSyncState('Sin sesión');
  }

  Future<void> _reconcile() async {
    if (!ref.mounted) return;
    final session = ref.read(remoteSessionProvider);
    final device = ref.read(remoteEndpointProvider);
    final key = session != null ? 'u:${session.token}' : (device != null ? 'd:${device.deviceToken}' : null);
    if (key == _key) return;
    _key = key;
    _timer?.cancel();
    _timer = null;
    final service = ref.read(firebaseLiveServiceProvider);
    if (key == null) {
      await service.stop();
      if (ref.mounted) state = const LiveSyncState('Sin sesión');
      return;
    }
    if (session != null) {
      _timer = Timer.periodic(const Duration(minutes: 5), (_) => unawaited(ref.read(remoteSessionGuardProvider).verify()));
    }
    if (kIsWeb || !ref.read(firebaseReadyProvider)) {
      if (ref.mounted) state = const LiveSyncState('Firebase no disponible en este equipo');
      return;
    }
    try {
      final db = ref.read(dbProvider);
      Future<void> pull(String _) async {
        await ref.read(pullControllerProvider).run();
      }

      if (session != null) {
        final token = await ref.read(remoteAuthServiceProvider).firebaseToken(session);
        if (token == null) {
          if (ref.mounted) state = const LiveSyncState('El servidor no tiene Firebase activo');
          return;
        }
        await service.startUser(session, customToken: token, db: db, onPull: pull, onEnded: () => ref.read(remoteSessionGuardProvider).endNow());
      } else {
        await service.start(device!, db: db, onPull: pull, onRevoked: () => ref.read(remoteEndpointProvider.notifier).clear(db));
      }
      if (ref.mounted) state = const LiveSyncState('Conectado en tiempo real', active: true);
    } on RemoteAuthException catch (e) {
      if (e.sessionEnded) await ref.read(remoteSessionGuardProvider).endNow();
    } on Object {
      if (ref.mounted) state = const LiveSyncState('No se pudo conectar el tiempo real');
    }
  }
}
