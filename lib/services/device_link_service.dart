import 'dart:async';
import 'dart:convert';
import 'dart:io';

/// Contenido de un QR de vinculación: el token de un solo uso y, si el panel lo
/// incluyó, la URL PÚBLICA de la API. Con eso el teléfono llega al backend
/// desde cualquier red (datos móviles u otro Wi-Fi), sin IPs de red local.
class LinkPayload {
  const LinkPayload({required this.token, this.apiUrl});
  final String token;
  final String? apiUrl;
}

/// Interpreta el QR del panel. Formatos admitidos:
///  · URL `https://panel/repartidor/vincular#t=<token>&api=<url-api>` (el token va en el fragmento);
///  · JSON `{"v":1,"api":"https://api…","token":"…"}`.
/// Devuelve null si el contenido no es un QR de vinculación (p. ej. un código de barras).
LinkPayload? parseLinkPayload(String raw) {
  final text = raw.trim();
  if (text.isEmpty) return null;
  if (text.startsWith('{')) {
    try {
      final j = jsonDecode(text);
      if (j is! Map) return null;
      final token = j['token'];
      if (token is! String || token.trim().isEmpty) return null;
      final api = j['api'] ?? j['apiUrl'];
      return LinkPayload(token: token.trim(), apiUrl: api is String && api.trim().isNotEmpty ? api.trim() : null);
    } on FormatException {
      return null;
    }
  }
  final uri = Uri.tryParse(text);
  if (uri == null || !uri.hasScheme || uri.host.isEmpty) return null;
  final params = <String, String>{};
  for (final part in [uri.query, uri.fragment]) {
    if (part.isEmpty) continue;
    try {
      params.addAll(Uri.splitQueryString(part));
    } on FormatException {
      // Parte mal formada: se ignora.
    }
  }
  final token = (params['t'] ?? params['token'] ?? '').trim();
  if (token.isEmpty) return null;
  final api = (params['api'] ?? '').trim();
  return LinkPayload(token: token, apiUrl: api.isEmpty ? null : api);
}

/// Origen (`https://host[:puerto]`) de la API a partir de una URL con o sin el
/// sufijo `/api`. Exige HTTPS (la URL pública); `http` solo se admite con
/// [allowInsecureHttp] (depuración con un túnel/servidor propio). Null si no sirve.
String? normalizeApiOrigin(String? raw, {bool allowInsecureHttp = false}) {
  final text = (raw ?? '').trim().replaceAll(RegExp(r'/+$'), '').replaceAll(RegExp(r'/api$', caseSensitive: false), '');
  if (text.isEmpty) return null;
  final uri = Uri.tryParse(text);
  if (uri == null || uri.host.isEmpty) return null;
  final secure = uri.scheme == 'https';
  if (!secure && !(allowInsecureHttp && uri.scheme == 'http')) return null;
  return '${uri.scheme}://${uri.host}${uri.hasPort ? ':${uri.port}' : ''}';
}

/// Credencial persistente del dispositivo vinculado (se guarda en el equipo).
class RemoteEndpoint {
  const RemoteEndpoint({required this.baseUrl, required this.deviceToken, this.deviceId, this.alias});

  /// `https://api…/api` — base de todos los endpoints (`{baseUrl}/v1/sync/operations`).
  final String baseUrl;
  final String deviceToken;
  final String? deviceId, alias;
}

class DeviceLinkException implements Exception {
  const DeviceLinkException(this.message);
  final String message;
  @override
  String toString() => message;
}

/// Vincula este teléfono con la empresa: valida el token del QR contra el
/// backend público (PostgreSQL), registra el dispositivo y recibe su credencial.
class DeviceLinkService {
  const DeviceLinkService({this.timeout = const Duration(seconds: 20), this.allowInsecureHttp = false, this.fallbackApiUrl});
  final Duration timeout;
  final bool allowInsecureHttp;

  /// URL pública configurada en compilación (`ENRUTA_API_BASE_URL`); se usa solo si el QR no trae `api`.
  final String? fallbackApiUrl;

  /// [hardware]: brand, model, os, osVersion y serial (identificador de instalación, 5-40 caracteres alfanuméricos y guiones).
  Future<RemoteEndpoint> link(LinkPayload payload, {Map<String, String?> hardware = const {}}) async {
    final origin = normalizeApiOrigin(payload.apiUrl, allowInsecureHttp: allowInsecureHttp) ??
        normalizeApiOrigin(fallbackApiUrl, allowInsecureHttp: allowInsecureHttp);
    if (origin == null) {
      throw const DeviceLinkException('El QR no trae una URL pública (HTTPS) del servidor. Genera uno nuevo desde el panel web.');
    }
    final client = HttpClient()..connectionTimeout = timeout;
    try {
      final req = await client.postUrl(Uri.parse('$origin/api/mobile/v1/link')).timeout(timeout);
      req.headers.contentType = ContentType.json;
      req.headers.set('X-EnRuta-Client', 'mobile');
      req.add(utf8.encode(jsonEncode({
        'token': payload.token,
        for (final e in hardware.entries)
          if (e.value != null && e.value!.trim().isNotEmpty) e.key: e.value,
      })));
      final res = await req.close().timeout(timeout);
      final body = await utf8.decodeStream(res).timeout(timeout);
      Map<String, Object?> json = const {};
      try {
        final j = jsonDecode(body);
        if (j is Map<String, Object?>) json = j;
      } on FormatException {
        json = const {};
      }
      if (res.statusCode != 200) {
        throw DeviceLinkException(switch (res.statusCode) {
          401 => 'El código QR no es válido. Genera uno nuevo desde el panel web.',
          410 => 'Este código QR ya se usó o expiró. Genera uno nuevo desde el panel web.',
          429 => 'Demasiados intentos. Espera un momento y vuelve a escanear.',
          _ => (json['message'] as String?) ?? 'El servidor rechazó la vinculación (${res.statusCode}).',
        });
      }
      final token = json['deviceToken'];
      if (token is! String || token.isEmpty) throw const DeviceLinkException('Respuesta inesperada del servidor.');
      final device = json['device'];
      final apiUrl = normalizeApiOrigin(json['apiUrl'] as String?, allowInsecureHttp: allowInsecureHttp) ?? origin;
      return RemoteEndpoint(
        baseUrl: '$apiUrl/api',
        deviceToken: token,
        deviceId: device is Map ? device['id'] as String? : null,
        alias: device is Map ? device['alias'] as String? : null,
      );
    } on TimeoutException {
      throw const DeviceLinkException('El servidor tardó demasiado en responder. Revisa tu conexión a Internet.');
    } on SocketException {
      throw DeviceLinkException('No se pudo conectar con el servidor ($origin). Revisa tu conexión a Internet.');
    } on HandshakeException {
      throw DeviceLinkException('No se pudo establecer una conexión segura con $origin.');
    } finally {
      client.close(force: true);
    }
  }
}
