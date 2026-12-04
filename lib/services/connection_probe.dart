import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'device_link_service.dart';
import 'net_error.dart';

/// Resultado de probar la conexión con el backend (sin sesión): sirve para saber, ANTES de iniciar sesión, si la URL es la correcta.
class ProbeResult {
  const ProbeResult({required this.ok, required this.message, this.origin, this.firebaseEnabled, this.firebaseProject, this.elapsed});
  final bool ok;
  final String message;
  final String? origin, firebaseProject;
  final bool? firebaseEnabled;
  final Duration? elapsed;
}

/// `GET {servidor}/api/v1/health` (o `/api/health`): comprueba DNS, HTTPS, que sea el backend de EnRuta y si tiene Firebase activo.
class ConnectionProbe {
  const ConnectionProbe({this.timeout = const Duration(seconds: 12), this.allowInsecureHttp = false});
  final Duration timeout;
  final bool allowInsecureHttp;

  Future<ProbeResult> probe(String input) async {
    final origin = normalizeApiOrigin(input, allowInsecureHttp: allowInsecureHttp);
    if (origin == null) {
      return const ProbeResult(ok: false, message: 'La URL no es válida. Debe ser la dirección pública del backend y empezar con https:// (por ejemplo https://tu-servidor.trycloudflare.com).');
    }
    final watch = Stopwatch()..start();
    for (final path in const ['/api/v1/health', '/api/health']) {
      final uri = Uri.parse('$origin$path');
      final client = HttpClient()..connectionTimeout = timeout;
      try {
        final req = await client.getUrl(uri).timeout(timeout);
        final res = await req.close().timeout(timeout);
        final body = await utf8.decodeStream(res).timeout(timeout);
        if (res.statusCode == 404 && path == '/api/v1/health') continue; // backend anterior sin el alias
        Map<String, Object?> json = const {};
        try {
          final j = jsonDecode(body);
          if (j is Map<String, Object?>) json = j;
        } on FormatException {
          json = const {};
        }
        if (res.statusCode == 200 && json['ok'] == true) {
          final fb = json['firebase'];
          final enabled = fb is Map ? fb['enabled'] == true : null;
          return ProbeResult(
            ok: true,
            origin: origin,
            elapsed: watch.elapsed,
            firebaseEnabled: enabled,
            firebaseProject: fb is Map ? fb['projectId'] as String? : null,
            message: 'Conexión correcta con $origin (${watch.elapsedMilliseconds} ms).${enabled == false ? ' Ojo: el backend NO tiene Firebase activo (falta la cuenta de servicio), no habrá tiempo real.' : ''}',
          );
        }
        return ProbeResult(ok: false, origin: origin, message: describeHttpStatus(res.statusCode, uri.host, serverMessage: res.statusCode == 200 ? 'El servidor ${uri.host} responde, pero no es el backend de EnRuta (respuesta inesperada en $path).' : null));
      } on Object catch (e) {
        return ProbeResult(ok: false, origin: origin, message: describeNetworkError(e, uri));
      } finally {
        client.close(force: true);
      }
    }
    return ProbeResult(ok: false, origin: origin, message: describeHttpStatus(404, Uri.parse(origin).host));
  }
}
