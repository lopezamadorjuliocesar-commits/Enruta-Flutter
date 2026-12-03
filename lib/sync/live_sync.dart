import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../app/providers.dart';
import '../services/device_link_service.dart';
import '../services/firebase_live_service.dart';
import 'pull_controller.dart';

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

/// Mientras el teléfono esté vinculado y Firebase disponible: escucha su documento en Firestore y los mensajes FCM; al recibir un aviso
/// del panel (precios, catálogo, rutas, configuración) descarga los datos; si el panel lo desvincula, borra la credencial local.
class LiveSyncController extends Notifier<LiveSyncState> {
  @override
  LiveSyncState build() {
    final service = ref.read(firebaseLiveServiceProvider); // no se puede usar `ref` dentro de onDispose
    ref.onDispose(() => unawaited(service.stop()));
    ref.listen<RemoteEndpoint?>(remoteEndpointProvider, (prev, next) {
      if (next == null) {
        unawaited(_stop('Sin vincular'));
      } else if (prev?.deviceToken != next.deviceToken) {
        unawaited(_start(next));
      }
    }, fireImmediately: true);
    return const LiveSyncState('Sin vincular');
  }

  Future<void> _stop(String label) async {
    await ref.read(firebaseLiveServiceProvider).stop();
    if (ref.mounted) state = LiveSyncState(label);
  }

  Future<void> _start(RemoteEndpoint e) async {
    if (kIsWeb || !ref.read(firebaseReadyProvider)) {
      state = const LiveSyncState('Firebase no disponible en este equipo');
      return;
    }
    try {
      await ref.read(firebaseLiveServiceProvider).start(
            e,
            db: ref.read(dbProvider),
            onPull: (_) async {
              await ref.read(pullControllerProvider).run();
            },
            onRevoked: () => ref.read(remoteEndpointProvider.notifier).clear(ref.read(dbProvider)),
          );
      if (ref.mounted) state = const LiveSyncState('Conectado en tiempo real', active: true);
    } on Object {
      if (ref.mounted) state = const LiveSyncState('No se pudo conectar el tiempo real');
    }
  }
}
