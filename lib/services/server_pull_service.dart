import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'net_error.dart';

/// La API indicó que este dispositivo ya no está vinculado (revocado por el panel o credencial inválida).
class DeviceRevokedException implements Exception {
  const DeviceRevokedException(this.message);
  final String message;
  @override
  String toString() => message;
}

class PullFailure implements Exception {
  const PullFailure(this.message);
  final String message;
  @override
  String toString() => message;
}

class PulledProduct {
  const PulledProduct({required this.id, required this.sku, required this.name, required this.category, required this.presentation, required this.priceCents, required this.active});
  final String id, sku, name, category, presentation;
  final int priceCents;
  final bool active;
}

class PulledClient {
  const PulledClient({required this.id, required this.code, required this.name, required this.phone, required this.active});
  final String id, name, phone;
  final String? code;
  final bool active;
}

class PullResult {
  const PullResult({required this.serverTime, required this.full, required this.products, required this.clients, this.vehicle, this.routes, this.inventory, this.catalog});

  /// Con sesión de usuario: rutas asignadas (paradas y pedidos), inventario a bordo y catálogo con precios/promociones vigentes (JSON tal cual).
  final List<Object?>? routes, inventory, catalog;

  /// Vehículo asignado al conductor/dispositivo (ficha completa del módulo de Vehículos); null si no tiene.
  final Map<String, Object?>? vehicle;
  final String serverTime;

  /// true = descarga completa (sin cursor); false = solo lo modificado desde `since`.
  final bool full;
  final List<PulledProduct> products;
  final List<PulledClient> clients;
}

/// Descarga catálogo y clientes (con los ids del servidor) desde la API pública con la credencial del dispositivo.
/// `GET {base}/v1/sync/pull[?since=<cursor>]`.
class ServerPullService {
  const ServerPullService({this.timeout = const Duration(seconds: 30)});
  final Duration timeout;

  Future<PullResult> pull(String baseUrl, String deviceToken, {String? since}) async {
    final client = HttpClient()..connectionTimeout = timeout;
    try {
      final uri = Uri.parse('${baseUrl.replaceAll(RegExp(r'/+$'), '')}/v1/sync/pull').replace(queryParameters: since == null ? null : {'since': since});
      final req = await client.getUrl(uri).timeout(timeout);
      req.headers.set(HttpHeaders.authorizationHeader, 'Bearer $deviceToken');
      req.headers.set('X-EnRuta-Client', 'mobile');
      final res = await req.close().timeout(timeout);
      final body = await utf8.decodeStream(res).timeout(timeout);
      Map<String, Object?> json = const {};
      try {
        final j = jsonDecode(body);
        if (j is Map<String, Object?>) json = j;
      } on FormatException {
        json = const {};
      }
      final code = json['code'];
      if (res.statusCode == 401 || res.statusCode == 403) {
        throw DeviceRevokedException(code == 'DEVICE_REVOKED' ? 'El panel desvinculó este dispositivo. Escanea un QR nuevo para volver a sincronizar.' : 'Este dispositivo no está vinculado. Escanea el QR del panel.');
      }
      if (res.statusCode != 200) throw PullFailure(describeHttpStatus(res.statusCode, uri.host, serverMessage: json['error'] as String?));
      return PullResult(
        routes: json['routes'] as List?,
        inventory: json['inventory'] as List?,
        catalog: json['catalog'] as List?,
        vehicle: json['vehicle'] is Map ? Map<String, Object?>.from(json['vehicle'] as Map) : null,
        serverTime: json['serverTime'] as String? ?? '',
        full: json['full'] == true,
        products: [
          for (final p in (json['products'] as List? ?? const []).whereType<Map>())
            PulledProduct(
              id: p['id'] as String,
              sku: p['sku'] as String? ?? '',
              name: p['name'] as String? ?? '',
              category: p['category'] as String? ?? '',
              presentation: p['presentation'] as String? ?? '',
              priceCents: (p['priceCents'] as num?)?.toInt() ?? 0,
              active: p['active'] != false,
            ),
        ],
        clients: [
          for (final c in (json['clients'] as List? ?? const []).whereType<Map>())
            PulledClient(id: c['id'] as String, code: c['code'] as String?, name: c['name'] as String? ?? '', phone: c['phone'] as String? ?? '', active: c['active'] != false),
        ],
      );
    } on PullFailure {
      rethrow;
    } on DeviceRevokedException {
      rethrow;
    } on FormatException catch (e) {
      throw PullFailure('El servidor ${Uri.parse(baseUrl).host} respondió algo que no es EnRuta (${e.message}).');
    } on Object catch (e) {
      throw PullFailure(describeNetworkError(e, Uri.parse(baseUrl)));
    } finally {
      client.close(force: true);
    }
  }
}
