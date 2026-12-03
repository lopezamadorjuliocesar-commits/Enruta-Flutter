import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../app/providers.dart';
import '../services/remote_auth_service.dart';

const sessionEndedNotice = 'Tu administrador cambió tu acceso (PIN, usuario o permisos). Inicia sesión de nuevo con tus datos vigentes.';

final remoteSessionGuardProvider = Provider<RemoteSessionGuard>(RemoteSessionGuard.new);

/// Comprueba con el servidor que la sesión del teléfono sigue vigente. Si el administrador cambió el PIN, desactivó al usuario o revocó
/// la sesión, cierra la sesión local y manda al inicio de sesión. Sin red no hace nada (el trabajo sin Internet continúa).
class RemoteSessionGuard {
  RemoteSessionGuard(this._ref);
  final Ref _ref;
  bool _busy = false;

  /// true = sigue vigente (o no se pudo comprobar); false = se cerró la sesión.
  Future<bool> verify() async {
    final s = _ref.read(remoteSessionProvider);
    if (s == null || _busy) return true;
    _busy = true;
    try {
      await _ref.read(remoteAuthServiceProvider).check(s);
      return true;
    } on RemoteAuthException catch (e) {
      if (e.sessionEnded) {
        await _ref.read(sessionProvider.notifier).endRemote(sessionEndedNotice);
        return false;
      }
      return true;
    } on RemoteUnavailable {
      return true;
    } finally {
      _busy = false;
    }
  }

  /// Aviso en tiempo real (Firestore) de que cambió el acceso del usuario: se cierra sin esperar al siguiente chequeo.
  Future<void> endNow() => _ref.read(sessionProvider.notifier).endRemote(sessionEndedNotice);
}
