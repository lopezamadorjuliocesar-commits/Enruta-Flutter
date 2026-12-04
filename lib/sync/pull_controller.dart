import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../app/providers.dart';
import '../services/server_pull_service.dart';
import 'remote_session_guard.dart';

/// Resultado de una descarga para mostrar al usuario o registrar.
class PullOutcome {
  const PullOutcome(this.message, {required this.ok});
  final String message;
  final bool ok;
}

final pullControllerProvider = Provider<PullController>(PullController.new);

/// Descarga catálogo y clientes del servidor público con la credencial del dispositivo. La usan el botón de «Sincronización»,
/// el aviso de Firestore/FCM y la apertura de la app; una descarga a la vez.
class PullController {
  PullController(this._ref);
  final Ref _ref;
  bool _busy = false;

  Future<PullOutcome> run() async {
    if (_busy) return const PullOutcome('Ya hay una descarga en curso.', ok: true);
    // Con sesión (código de empresa + correo + PIN) se descarga con ella; si no, con la credencial del dispositivo vinculado por QR.
    final session = _ref.read(remoteSessionProvider);
    final linked = _ref.read(remoteEndpointProvider);
    final base = session?.apiBase ?? linked?.baseUrl;
    final token = session?.token ?? linked?.deviceToken;
    if (base == null || token == null) return const PullOutcome('Inicia sesión con tu código de empresa o vincula este teléfono con el QR del panel.', ok: false);
    _busy = true;
    try {
      final db = _ref.read(dbProvider);
      // La empresa local: la de la sesión o, en segundo plano, la recordada en la última descarga.
      final companyId = session?.companyId ?? _ref.read(sessionProvider).company?.id ?? await db.getSetting('remote.company_id');
      if (companyId == null) return const PullOutcome('Inicia sesión una vez para guardar los datos descargados.', ok: false);
      await db.setSetting('remote.company_id', companyId);
      final repo = _ref.read(pullRepoProvider);
      final r = await const ServerPullService().pull(base, token, since: await repo.cursor());
      final applied = await repo.apply(companyId, r);
      _ref.read(pullVersionProvider.notifier).bump(); // la UI (vehículo, ruta, catálogo) se actualiza sola
      return PullOutcome('Descarga completa: ${applied.summary}', ok: true);
    } on DeviceRevokedException catch (e) {
      if (session != null) {
        // Sesión cerrada por el administrador: se cierra también aquí y se pide volver a entrar.
        await _ref.read(remoteSessionGuardProvider).endNow();
        return const PullOutcome(sessionEndedNotice, ok: false);
      }
      await _ref.read(remoteEndpointProvider.notifier).clear(_ref.read(dbProvider));
      return PullOutcome(e.message, ok: false);
    } on PullFailure catch (e) {
      return PullOutcome(e.message, ok: false);
    } finally {
      _busy = false;
    }
  }
}
