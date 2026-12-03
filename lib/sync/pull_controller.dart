import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../app/providers.dart';
import '../services/server_pull_service.dart';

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
    final linked = _ref.read(remoteEndpointProvider);
    if (linked == null) return const PullOutcome('Vincula este teléfono con el QR del panel primero.', ok: false);
    _busy = true;
    try {
      final db = _ref.read(dbProvider);
      // La empresa local: la de la sesión o, sin sesión (segundo plano), la recordada en la última descarga.
      final companyId = _ref.read(sessionProvider).company?.id ?? await db.getSetting('remote.company_id');
      if (companyId == null) return const PullOutcome('Inicia sesión una vez para guardar los datos descargados.', ok: false);
      await db.setSetting('remote.company_id', companyId);
      final repo = _ref.read(pullRepoProvider);
      final r = await const ServerPullService().pull(linked.baseUrl, linked.deviceToken, since: await repo.cursor());
      final applied = await repo.apply(companyId, r);
      return PullOutcome('Descarga completa: ${applied.summary}', ok: true);
    } on DeviceRevokedException catch (e) {
      await _ref.read(remoteEndpointProvider.notifier).clear(_ref.read(dbProvider));
      return PullOutcome(e.message, ok: false);
    } on PullFailure catch (e) {
      return PullOutcome(e.message, ok: false);
    } finally {
      _busy = false;
    }
  }
}
