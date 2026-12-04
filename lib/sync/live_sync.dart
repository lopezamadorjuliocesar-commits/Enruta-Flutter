import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../app/providers.dart';
import '../services/device_link_service.dart';
import '../services/firebase_live_service.dart';
import '../services/remote_auth_service.dart';
import '../features/live/live_providers.dart';
import 'pull_controller.dart';
import 'remote_session_guard.dart';

/// Resultado de `Firebase.initializeApp()` en el arranque (`main.dart` lo sobrescribe con el real). Por omisión «no inicializado»: las pruebas y las
/// compilaciones sin `google-services.json` funcionan igual, solo sin tiempo real, y la pantalla de Sincronización muestra el motivo.
final firebaseInitProvider = Provider<FirebaseInitResult>((_) => const FirebaseInitResult.failed('Firebase no se inicializó en esta ejecución.'));

/// ¿Quedó inicializado Firebase? (derivado del resultado real de arranque).
final firebaseReadyProvider = Provider<bool>((ref) => ref.watch(firebaseInitProvider).ok);

final firebaseLiveServiceProvider = Provider<FirebaseLiveService>((_) => FirebaseLiveService());

class LiveSyncState {
  const LiveSyncState(this.label, {this.phase = FirebasePhase.off, this.detail});
  final String label;
  final FirebasePhase phase;

  /// Motivo exacto del fallo (o de qué se comprobó cuando todo está bien).
  final String? detail;
  bool get active => phase == FirebasePhase.connected;
}

final liveSyncProvider = NotifierProvider<LiveSyncController, LiveSyncState>(LiveSyncController.new);

/// Tiempo real mientras haya sesión (código de empresa + correo + PIN) o un dispositivo vinculado por QR, y Firebase disponible:
///  · con sesión: Custom Token del backend → escucha `empresas/{id}/usuarios/{uid}`, `empresas/{id}` y el documento del dispositivo vinculado;
///    descarga ante avisos del panel y cierra la sesión si el administrador cambia el PIN o desactiva al usuario;
///  · solo dispositivo: escucha su documento y FCM.
/// El estado SIEMPRE refleja lo comprobado (instancia, Auth, lectura y escritura en Firestore) y, si falla, el motivo exacto.
/// Con sesión comprueba además cada 5 min contra el servidor que siga vigente (cubre el caso sin Firebase).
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

  /// Reintenta la conexión (botón «Reintentar» de Sincronización).
  Future<void> retry() async {
    _key = null;
    await _reconcile();
  }

  void _set(FirebaseStatus st) {
    if (!ref.mounted) return;
    state = LiveSyncState(st.summary, phase: st.phase, detail: st.detail);
  }

  Future<void> _reconcile() async {
    if (!ref.mounted) return;
    final session = ref.read(remoteSessionProvider);
    final device = ref.read(remoteEndpointProvider);
    final key = session != null ? 'u:${session.token}:${device?.deviceId}' : (device != null ? 'd:${device.deviceToken}' : null);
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
      unawaited(_resumeTracking(session));
    }
    final init = ref.read(firebaseInitProvider);
    if (kIsWeb || !init.ok) {
      state = LiveSyncState('Firebase no se inicializó en este teléfono', phase: FirebasePhase.error, detail: [init.error, init.hint].whereType<String>().join('\n'));
      return;
    }
    state = const LiveSyncState('Conectando con Firebase…', phase: FirebasePhase.connecting);
    try {
      final db = ref.read(dbProvider);
      Future<void> pull(String _) async {
        await ref.read(pullControllerProvider).run();
      }

      if (session != null) {
        final token = await ref.read(remoteAuthServiceProvider).firebaseToken(session);
        if (token == null) {
          state = LiveSyncState('El backend no tiene Firebase activo', phase: FirebasePhase.error, detail: 'POST ${session.apiBase}/mobile/v1/auth/firebase-token respondió enabled:false. Falta backend/firebase-service-account.json en el servidor.');
          return;
        }
        await service.startUser(session, customToken: token, db: db, deviceId: device?.deviceId, onPull: pull, onEnded: () => ref.read(remoteSessionGuardProvider).endNow(), onStatus: _set);
      } else {
        await service.start(device!, db: db, onPull: pull, onRevoked: () => ref.read(remoteEndpointProvider.notifier).clear(db), onStatus: _set);
      }
    } on RemoteAuthException catch (e) {
      if (e.sessionEnded) {
        await ref.read(remoteSessionGuardProvider).endNow();
      } else {
        state = LiveSyncState('No se pudo activar el tiempo real', phase: FirebasePhase.error, detail: e.message);
      }
    } on RemoteUnavailable catch (e) {
      state = LiveSyncState('Sin conexión con el servidor para activar el tiempo real', phase: FirebasePhase.error, detail: e.message);
    } on Object catch (e) {
      state = LiveSyncState('No se pudo activar el tiempo real', phase: FirebasePhase.error, detail: '${e.runtimeType}: $e');
    }
  }

  /// Si hay una ruta en ejecución (p. ej. tras reabrir la app), el GPS vuelve a enviarse solo, sin abrir ninguna pantalla.
  Future<void> _resumeTracking(RemoteSession session) async {
    try {
      final routes = await ref.read(liveApiProvider)?.routes() ?? const [];
      final active = routes.where((r) => r.inProgress).firstOrNull;
      if (active != null && ref.mounted) ref.read(liveTrackingProvider.notifier).start(active.id);
    } on Object {
      // sin red: se reanuda al abrir la jornada
    }
  }
}
