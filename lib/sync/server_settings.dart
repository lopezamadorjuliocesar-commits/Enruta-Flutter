import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../app/providers.dart';
import '../services/connection_probe.dart';
import '../services/device_link_service.dart';

final serverSettingsProvider = Provider<ServerSettings>(ServerSettings.new);

/// URL pública del servidor editable desde la app (Sincronización y Acceso). Una URL de túnel temporal cambia al reiniciarse: aquí se prueba la nueva
/// y se actualiza TODO a la vez (URL guardada, dispositivo vinculado y sesión), en lugar de quedar atada para siempre a una dirección caducada.
class ServerSettings {
  ServerSettings(this._ref);
  final Ref _ref;

  ConnectionProbe get _probe => ConnectionProbe(allowInsecureHttp: kDebugMode);

  /// Prueba una URL sin guardarla: DNS, HTTPS, que sea el backend de EnRuta y si tiene Firebase activo.
  Future<ProbeResult> test(String input) => _probe.probe(input);

  /// Prueba y, si responde, la guarda y la aplica a la sesión y al dispositivo vinculado (el mismo backend: sus credenciales siguen valiendo).
  Future<ProbeResult> save(String input) async {
    final r = await _probe.probe(input);
    final origin = r.origin;
    if (!r.ok || origin == null) return r;
    final base = '$origin/api';
    final db = _ref.read(dbProvider);
    await _ref.read(savedApiBaseProvider.notifier).save(db, base);
    final dev = _ref.read(remoteEndpointProvider);
    if (dev != null && dev.baseUrl != base) {
      await _ref.read(remoteEndpointProvider.notifier).save(db, RemoteEndpoint(baseUrl: base, deviceToken: dev.deviceToken, deviceId: dev.deviceId, alias: dev.alias));
    }
    final s = _ref.read(remoteSessionProvider);
    if (s != null && s.apiBase != base) await _ref.read(remoteSessionProvider.notifier).save(s.withApiBase(base));
    return r;
  }
}
