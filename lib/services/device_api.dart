import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'device_link_service.dart';
import 'idempotency.dart';
import 'net_error.dart';

/// Respuesta del backend al pedir el Custom Token de Firebase del teléfono.
class FirebaseSession {
  const FirebaseSession({required this.token, required this.companyId, required this.deviceId});
  final String token, companyId, deviceId;
}

/// Resultado de una llamada de dispositivo a la API pública.
enum DeviceApiStatus { ok, revoked, retry }

/// Llamadas del teléfono a la API pública con su credencial de dispositivo (Bearer). Nada de IPs locales: `baseUrl` es `https://…/api`.
class DeviceApi {
  const DeviceApi({this.timeout = const Duration(seconds: 20)});
  final Duration timeout;

  Future<(int, Map<String, Object?>)> _send(String method, RemoteEndpoint e, String path, Object? body) async {
    final client = HttpClient()..connectionTimeout = timeout;
    try {
      final uri = Uri.parse('${e.baseUrl.replaceAll(RegExp(r'/+$'), '')}$path');
      final req = await client.openUrl(method, uri).timeout(timeout);
      req.headers.set(HttpHeaders.authorizationHeader, 'Bearer ${e.deviceToken}');
      req.headers.set('X-EnRuta-Client', 'mobile');
      if (isWriteMethod(method)) req.headers.set('Idempotency-Key', idempotencyHeader());
      if (body != null) {
        req.headers.contentType = ContentType.json;
        req.add(utf8.encode(jsonEncode(body)));
      }
      final res = await req.close().timeout(timeout);
      final text = await utf8.decodeStream(res).timeout(timeout);
      Map<String, Object?> json = const {};
      try {
        final j = jsonDecode(text);
        if (j is Map<String, Object?>) json = j;
      } on FormatException {
        json = const {};
      }
      return (res.statusCode, json);
    } finally {
      client.close(force: true);
    }
  }

  DeviceApiStatus _status(int code, Map<String, Object?> json) {
    if (code >= 200 && code < 300) return DeviceApiStatus.ok;
    if (code == 401 && json['code'] == 'DEVICE_REVOKED') return DeviceApiStatus.revoked;
    return DeviceApiStatus.retry;
  }

  /// Custom Token de Firebase (uid = id del dispositivo). Null si el backend no tiene Firebase activo o no hay conexión.
  Future<FirebaseSession?> firebaseSession(RemoteEndpoint e) async => (await firebaseSessionWithReason(e)).$1;

  /// Igual, pero con el MOTIVO exacto cuando no hay sesión de Firebase (red, backend sin Firebase, credencial revocada…).
  Future<(FirebaseSession?, String?)> firebaseSessionWithReason(RemoteEndpoint e) async {
    final uri = Uri.parse('${e.baseUrl}/v1/sync/firebase-token');
    try {
      final (code, json) = await _send('POST', e, '/v1/sync/firebase-token', const {});
      if (code == 401 || code == 403) return (null, 'El servidor rechazó la credencial del dispositivo (HTTP $code): vincúlalo de nuevo con el QR.');
      if (code != 200) return (null, describeHttpStatus(code, uri.host, serverMessage: json['error'] as String?));
      if (json['enabled'] != true) return (null, 'El backend ${uri.host} no tiene Firebase activo (falta backend/firebase-service-account.json).');
      final token = json['token'], company = json['companyId'], device = json['deviceId'];
      if (token is! String || company is! String || device is! String) return (null, 'Respuesta incompleta del servidor al pedir el token de Firebase.');
      return (FirebaseSession(token: token, companyId: company, deviceId: device), null);
    } on Object catch (err) {
      return (null, describeNetworkError(err, uri));
    }
  }

  /// Registra (o renueva) el token FCM del teléfono para que el panel pueda avisarle.
  Future<DeviceApiStatus> putFcmToken(RemoteEndpoint e, String token) async {
    try {
      final (code, json) = await _send('PUT', e, '/v1/sync/fcm-token', {'token': token});
      return _status(code, json);
    } on Exception {
      return DeviceApiStatus.retry;
    }
  }

  /// Envía posiciones GPS (`lat`, `lng`, `accuracy`, `recordedAt` ISO) al backend, que las guarda en PostgreSQL y las replica a Firestore.
  Future<DeviceApiStatus> sendPositions(RemoteEndpoint e, List<Map<String, Object?>> positions) async {
    try {
      final (code, json) = await _send('POST', e, '/v1/sync/positions', {'positions': positions});
      return _status(code, json);
    } on Exception {
      return DeviceApiStatus.retry;
    }
  }
}
