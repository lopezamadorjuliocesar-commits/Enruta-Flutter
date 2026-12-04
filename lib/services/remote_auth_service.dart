import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'idempotency.dart';
import 'net_error.dart';

/// El servidor rechazó la petición (credenciales, bloqueo, sesión cerrada…). Es una respuesta del servidor, NO un fallo de red.
class RemoteAuthException implements Exception {
  const RemoteAuthException(this.message, {this.code, this.status});
  final String message;
  final String? code;
  final int? status;

  /// El administrador cerró la sesión (PIN cambiado, usuario desactivado, sesión revocada o expirada).
  bool get sessionEnded => status == 401 && const {'SESSION_REVOKED', 'USER_INACTIVE', 'SESSION_EXPIRED', 'NO_SESSION'}.contains(code);
  @override
  String toString() => message;
}

/// No hubo respuesta del servidor (sin Internet, tiempo agotado): solo aquí se admite el acceso con la cuenta ya sincronizada.
class RemoteUnavailable implements Exception {
  const RemoteUnavailable(this.message);
  final String message;
  @override
  String toString() => message;
}

/// Sesión del teléfono con el servidor público (código de empresa + correo + PIN). El token es el Bearer de la API.
class RemoteSession {
  const RemoteSession({
    required this.apiBase,
    required this.token,
    required this.companyId,
    required this.companyCode,
    required this.companyName,
    required this.userId,
    required this.email,
    required this.fullName,
    required this.phone,
    required this.role,
    required this.permissions,
    required this.pinVersion,
    this.firebaseToken,
  });

  /// `https://…/api`
  final String apiBase;
  final String token, companyId, companyCode, companyName, userId, email, fullName, role;
  final String? phone, firebaseToken;
  final List<String> permissions;
  final int pinVersion;

  bool get canDeliver => permissions.contains('deliveries.execute');

  /// Misma sesión contra otra URL del servidor (p. ej. cambió el túnel; el token sigue siendo válido si es el mismo backend).
  RemoteSession withApiBase(String base) => RemoteSession(
        apiBase: base, token: token, companyId: companyId, companyCode: companyCode, companyName: companyName, userId: userId, email: email, fullName: fullName,
        phone: phone, role: role, permissions: permissions, pinVersion: pinVersion, firebaseToken: firebaseToken);

  Map<String, Object?> toJson() => {
        'apiBase': apiBase, 'token': token, 'companyId': companyId, 'companyCode': companyCode, 'companyName': companyName, 'userId': userId,
        'email': email, 'fullName': fullName, 'phone': phone, 'role': role, 'permissions': permissions, 'pinVersion': pinVersion,
      };

  static RemoteSession? tryFromJson(Object? j) {
    if (j is! Map) return null;
    final token = j['token'], base = j['apiBase'], company = j['companyId'], user = j['userId'], code = j['companyCode'], email = j['email'];
    if (token is! String || base is! String || company is! String || user is! String || code is! String || email is! String) return null;
    return RemoteSession(
      apiBase: base, token: token, companyId: company, companyCode: code, companyName: j['companyName'] as String? ?? '', userId: user, email: email,
      fullName: j['fullName'] as String? ?? '', phone: j['phone'] as String?, role: j['role'] as String? ?? '',
      permissions: [for (final p in (j['permissions'] as List? ?? const [])) p.toString()], pinVersion: (j['pinVersion'] as num?)?.toInt() ?? 0,
    );
  }
}

/// Inicio y verificación de sesión contra la API pública, desde cualquier red.
///  · `POST {base}/mobile/v1/auth/login`  { companyCode, email, pin }
///  · `GET  {base}/mobile/v1/auth/session` (Bearer) → 401 si el administrador cerró la sesión
class RemoteAuthService {
  const RemoteAuthService({this.timeout = const Duration(seconds: 20)});
  final Duration timeout;

  Future<(int, Map<String, Object?>)> _call(String method, String url, {String? token, Object? body}) async {
    final client = HttpClient()..connectionTimeout = timeout;
    try {
      final req = await client.openUrl(method, Uri.parse(url)).timeout(timeout);
      req.headers.set('X-EnRuta-Client', 'mobile');
      if (isWriteMethod(method)) req.headers.set('Idempotency-Key', idempotencyHeader());
      if (token != null) req.headers.set(HttpHeaders.authorizationHeader, 'Bearer $token');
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
    } on Object catch (e) {
      if (e is RemoteAuthException) rethrow;
      throw RemoteUnavailable(describeNetworkError(e, Uri.parse(url)));
    } finally {
      client.close(force: true);
    }
  }

  RemoteAuthException _rejected(int status, Map<String, Object?> json, String fallback) =>
      RemoteAuthException((json['error'] as String?) ?? fallback, code: json['code'] as String?, status: status);

  Future<RemoteSession> login(String apiBase, {required String companyCode, required String email, required String pin}) async {
    final base = apiBase.replaceAll(RegExp(r'/+$'), '');
    final (status, json) = await _call('POST', '$base/mobile/v1/auth/login', body: {'companyCode': companyCode.trim(), 'email': email.trim(), 'pin': pin});
    if (status == 429) throw RemoteAuthException('Demasiados intentos. Espera unos minutos y vuelve a intentar.', code: 'RATE_LIMITED', status: status);
    if (status != 200) throw _rejected(status, json, 'No se pudo iniciar sesión (código $status).');
    final user = json['user'], company = json['company'], token = json['token'];
    if (user is! Map || company is! Map || token is! String) throw const RemoteAuthException('Respuesta inesperada del servidor.');
    return RemoteSession(
      apiBase: base,
      token: token,
      companyId: company['id'] as String,
      companyCode: company['code'] as String? ?? companyCode.trim().toUpperCase(),
      companyName: company['name'] as String? ?? '',
      userId: user['id'] as String,
      email: user['email'] as String? ?? email.trim().toLowerCase(),
      fullName: user['name'] as String? ?? '',
      phone: user['phone'] as String?,
      role: user['role'] as String? ?? '',
      permissions: [for (final p in (user['permissions'] as List? ?? const [])) p.toString()],
      pinVersion: (user['pinVersion'] as num?)?.toInt() ?? 0,
      firebaseToken: json['firebaseToken'] as String?,
    );
  }

  /// Lanza [RemoteAuthException] con `sessionEnded` si el administrador cerró la sesión; [RemoteUnavailable] si no hay red.
  Future<void> check(RemoteSession s) async {
    final (status, json) = await _call('GET', '${s.apiBase}/mobile/v1/auth/session', token: s.token);
    if (status == 200) {
      final u = json['user'];
      if (u is Map && (u['pinVersion'] as num?)?.toInt() != s.pinVersion) {
        throw const RemoteAuthException('Tu PIN cambió. Vuelve a iniciar sesión.', code: 'SESSION_REVOKED', status: 401);
      }
      return;
    }
    throw _rejected(status, json, 'Tu sesión ya no es válida.');
  }

  /// Custom Token de Firebase del usuario (uid = id del usuario). Null si el backend no tiene Firebase activo.
  Future<String?> firebaseToken(RemoteSession s) async {
    final (status, json) = await _call('POST', '${s.apiBase}/mobile/v1/auth/firebase-token', token: s.token, body: const {});
    if (status == 200 && json['enabled'] == true && json['token'] is String) return json['token'] as String;
    if (status == 401) throw _rejected(status, json, 'Tu sesión ya no es válida.');
    return null;
  }

  /// Cierra la sesión en el servidor (mejor esfuerzo: si no hay red, la local se cierra igual).
  Future<void> logout(RemoteSession s) async {
    try {
      await _call('POST', '${s.apiBase}/auth/logout', token: s.token, body: const {});
    } on Object {
      // sin red: la sesión del servidor caducará sola
    }
  }
}
