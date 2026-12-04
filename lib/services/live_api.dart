import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'idempotency.dart';
import 'net_error.dart';
import 'remote_auth_service.dart';

/// Respuesta de error del servidor en la operación en vivo (validación, regla de negocio, sesión cerrada…).
class LiveApiException implements Exception {
  const LiveApiException(this.message, {this.code, this.status, this.extra = const {}});
  final String message;
  final String? code;
  final int? status;
  final Map<String, Object?> extra;
  bool get sessionEnded => status == 401 && const {'SESSION_REVOKED', 'USER_INACTIVE', 'SESSION_EXPIRED', 'NO_SESSION'}.contains(code);
  @override
  String toString() => message;
}

int _i(Object? v) => (v as num?)?.toInt() ?? 0;

class LiveOrderLine {
  const LiveOrderLine({required this.productId, required this.name, required this.unit, required this.qty});
  final String productId, name, unit;
  final int qty;
  factory LiveOrderLine.fromJson(Map j) => LiveOrderLine(productId: j['productId'] as String, name: j['name'] as String? ?? '', unit: j['unit'] as String? ?? '', qty: _i(j['qty']));
}

class LiveVisit {
  const LiveVisit({required this.id, required this.status, this.deliveryStatus, this.totalCents = 0, this.paidCents = 0, this.photos = 0, this.signatures = 0});
  final String id, status;
  final String? deliveryStatus;
  final int totalCents, paidCents, photos, signatures;
  bool get open => status == 'OPEN';
  factory LiveVisit.fromJson(Map j) => LiveVisit(
        id: j['id'] as String, status: j['status'] as String? ?? 'OPEN', deliveryStatus: j['deliveryStatus'] as String?,
        totalCents: _i(j['totalCents']), paidCents: _i(j['paidCents']), photos: _i(j['photos']), signatures: _i(j['signatures']));
}

enum LiveStopState { pending, arrived, delivered, partial, failed, skipped }

class LiveStop {
  const LiveStop({required this.clientId, required this.seq, required this.name, required this.address, this.phone, this.lat, this.lng, this.orderId, this.orderLines = const [], this.visit, this.balanceCents = 0});
  final String clientId, name, address;
  final int seq;
  final String? phone, orderId;
  final double? lat, lng;
  final List<LiveOrderLine> orderLines;
  final LiveVisit? visit;
  final int balanceCents;

  bool get hasCoords => lat != null && lng != null;
  bool get hasOrder => orderLines.isNotEmpty;
  LiveStopState get state {
    final v = visit;
    if (v == null) return LiveStopState.pending;
    if (v.status == 'SKIPPED') return LiveStopState.skipped;
    return switch (v.deliveryStatus) {
      'DELIVERED' => LiveStopState.delivered,
      'PARTIAL' => LiveStopState.partial,
      'FAILED' => LiveStopState.failed,
      _ => LiveStopState.arrived,
    };
  }

  /// La parada ya quedó resuelta (cerrada u omitida).
  bool get done => visit != null && !visit!.open;

  factory LiveStop.fromJson(Map j) {
    final order = j['order'];
    return LiveStop(
      clientId: j['clientId'] as String, seq: _i(j['seq']), name: j['name'] as String? ?? '', address: j['address'] as String? ?? '', phone: j['phone'] as String?,
      lat: (j['lat'] as num?)?.toDouble(), lng: (j['lng'] as num?)?.toDouble(),
      orderId: order is Map ? order['id'] as String? : null,
      orderLines: order is Map ? [for (final l in (order['lines'] as List? ?? const []).whereType<Map>()) LiveOrderLine.fromJson(l)] : const [],
      visit: j['visit'] is Map ? LiveVisit.fromJson(j['visit'] as Map) : null,
      balanceCents: _i(j['balanceCents']),
    );
  }
}

class LiveRoute {
  const LiveRoute({required this.id, required this.name, required this.status, required this.statusLabel, this.vehiclePlate, this.stops = const []});
  final String id, name, status, statusLabel;
  final String? vehiclePlate;
  final List<LiveStop> stops;
  bool get published => status == 'PUBLISHED';
  bool get inProgress => status == 'IN_PROGRESS';
  int get doneCount => stops.where((s) => s.done).length;
  factory LiveRoute.fromJson(Map j) => LiveRoute(
        id: j['id'] as String, name: j['name'] as String? ?? '', status: j['status'] as String? ?? '', statusLabel: j['statusLabel'] as String? ?? (j['status'] as String? ?? ''),
        vehiclePlate: j['vehiclePlate'] as String?,
        stops: [for (final s in (j['stops'] as List? ?? const []).whereType<Map>()) LiveStop.fromJson(s)]..sort((a, b) => a.seq.compareTo(b.seq)));
}

class LiveProduct {
  const LiveProduct({required this.id, required this.sku, required this.name, required this.unit, this.priceCents, this.promoCents = 0, this.promotion});
  final String id, sku, name, unit;
  final int? priceCents;
  final int promoCents;
  final String? promotion;
  factory LiveProduct.fromJson(Map j) => LiveProduct(
        id: j['id'] as String, sku: j['sku'] as String? ?? '', name: j['name'] as String? ?? '', unit: j['unit'] as String? ?? '',
        priceCents: (j['priceCents'] as num?)?.toInt(), promoCents: _i(j['promoCents']), promotion: j['promotion'] is Map ? (j['promotion'] as Map)['name'] as String? : null);
}

class LoadLine {
  const LoadLine({required this.productId, required this.product, required this.sku, required this.loaded, required this.sold, required this.returned, required this.remaining});
  final String productId, product, sku;
  final int loaded, sold, returned, remaining;
  factory LoadLine.fromJson(Map j) => LoadLine(productId: j['productId'] as String, product: j['product'] as String? ?? '', sku: j['sku'] as String? ?? '', loaded: _i(j['loaded']), sold: _i(j['sold']), returned: _i(j['returned']), remaining: _i(j['remaining']));
}

class LiveSummary {
  const LiveSummary({required this.routeName, required this.status, required this.delivered, required this.partial, required this.failed, required this.skipped, required this.totalCents, required this.collectedCents, required this.cashCents, required this.otherCents, required this.stopsTotal, required this.stopsDone, required this.load});
  final String routeName, status;
  final int delivered, partial, failed, skipped, totalCents, collectedCents, cashCents, otherCents, stopsTotal, stopsDone;
  final List<LoadLine> load;
  int get stopsPending => stopsTotal - stopsDone;
  bool get completed => status == 'COMPLETED';
  int get leftoverUnits => load.fold(0, (a, l) => a + l.remaining);
  factory LiveSummary.fromJson(Map j) {
    final s = (j['summary'] as Map?) ?? const {};
    final st = (j['stops'] as Map?) ?? const {};
    final route = (j['route'] as Map?) ?? const {};
    return LiveSummary(
      routeName: route['name'] as String? ?? '', status: route['status'] as String? ?? '', delivered: _i(s['delivered']), partial: _i(s['partial']), failed: _i(s['failed']), skipped: _i(s['skipped']),
      totalCents: _i(s['totalCents']), collectedCents: _i(s['collectedCents']), cashCents: _i(j['cashCents']), otherCents: _i(j['otherCents']),
      stopsTotal: _i(st['total']), stopsDone: _i(st['done']), load: [for (final l in (j['load'] as List? ?? const []).whereType<Map>()) LoadLine.fromJson(l)]);
  }
}

class IncidentReason {
  const IncidentReason(this.code, this.label);
  final String code, label;
}

/// Operación en vivo del repartidor contra la API pública (contrato `/api/mobile/v1/*`) con la sesión iniciada por código de empresa + correo + PIN.
/// Cada escritura lleva `Idempotency-Key`: un reintento por mala señal no duplica entregas ni cobros.
class LiveApi {
  LiveApi(this.session, {this.timeout = const Duration(seconds: 25)});
  final RemoteSession session;
  final Duration timeout;

  Future<Object?> _send(String method, String path, {Object? body, String? key, Uint8List? bytes, String? contentType}) async {
    final client = HttpClient()..connectionTimeout = timeout;
    try {
      final req = await client.openUrl(method, Uri.parse('${session.apiBase}$path')).timeout(timeout);
      req.headers.set(HttpHeaders.authorizationHeader, 'Bearer ${session.token}');
      req.headers.set('X-EnRuta-Client', 'mobile');
      req.headers.set('X-Client-Version', '1.1.0');
      // Toda escritura (POST/PUT/PATCH) lleva una Idempotency-Key válida; si la clave de dominio trae caracteres no permitidos se normaliza.
      if (isWriteMethod(method) || key != null) req.headers.set('Idempotency-Key', idempotencyHeader(key));
      if (bytes != null) {
        req.headers.contentType = ContentType.parse(contentType ?? 'image/png');
        req.add(bytes);
      } else if (body != null) {
        req.headers.contentType = ContentType.json;
        req.add(utf8.encode(jsonEncode(body)));
      }
      final res = await req.close().timeout(timeout);
      final text = await utf8.decodeStream(res).timeout(timeout);
      Object? json;
      try {
        json = text.isEmpty ? null : jsonDecode(text);
      } on FormatException {
        json = null;
      }
      if (res.statusCode >= 400) {
        final m = json is Map ? json : const {};
        final extra = <String, Object?>{for (final e in m.entries) if (e.key != 'error' && e.key != 'code') e.key.toString(): e.value};
        throw LiveApiException((m['error'] as String?) ?? 'El servidor respondió ${res.statusCode}.', code: m['code'] as String?, status: res.statusCode, extra: extra);
      }
      return json;
    } on LiveApiException {
      rethrow;
    } on Object catch (e) {
      throw RemoteUnavailable(describeNetworkError(e, Uri.parse('${session.apiBase}$path')));
    } finally {
      client.close(force: true);
    }
  }

  Future<List<LiveRoute>> routes() async => [for (final r in ((await _send('GET', '/mobile/v1/routes')) as List? ?? const []).whereType<Map>()) LiveRoute.fromJson(r)];
  Future<void> startRoute(String routeId, {required String key}) async => _send('POST', '/mobile/v1/routes/$routeId/start', body: const {}, key: key);
  Future<List<LiveProduct>> catalog({String? clientId}) async =>
      [for (final p in ((await _send('GET', '/mobile/v1/products${clientId == null ? '' : '?clientId=$clientId'}')) as List? ?? const []).whereType<Map>()) LiveProduct.fromJson(p)];
  Future<List<IncidentReason>> incidentReasons() async =>
      [for (final r in ((await _send('GET', '/mobile/v1/incident-reasons')) as List? ?? const []).whereType<Map>()) IncidentReason(r['code'] as String, r['label'] as String)];
  Future<LiveSummary> summary(String routeId) async => LiveSummary.fromJson((await _send('GET', '/mobile/v1/routes/$routeId/summary')) as Map);

  /// Devuelve el id de la visita (la crea o reutiliza la abierta). Si estás lejos del cliente el servidor pide `outsideReason` (OUTSIDE_RADIUS).
  Future<String> arrive(String routeId, String clientId, {required double lat, required double lng, String? outsideReason, required String key}) async {
    final j = await _send('POST', '/mobile/v1/routes/$routeId/stops/$clientId/arrive', body: {'lat': lat, 'lng': lng, 'outsideReason': ?outsideReason}, key: key) as Map;
    return j['id'] as String;
  }

  /// `lines`: {productId, qtyPlanned, qtyDelivered, reason?}. Sin cantidades entregadas → FAILED (exige `incidentReason`).
  Future<Map> delivery(String visitId, {required List<Map<String, Object?>> lines, String? orderId, String? incidentReason, String? notes, required String key}) async =>
      (await _send('POST', '/mobile/v1/visits/$visitId/delivery', body: {'lines': lines, 'orderId': ?orderId, 'incidentReason': ?incidentReason, if (notes != null && notes.isNotEmpty) 'notes': notes}, key: key)) as Map;

  Future<void> payment(String visitId, {required String method, required int amountCents, String? reference, required String key}) async =>
      _send('POST', '/mobile/v1/visits/$visitId/payments', body: {'method': method, 'amountCents': amountCents, if (reference != null && reference.isNotEmpty) 'reference': reference}, key: key);

  Future<void> evidence(String visitId, {required String kind, required Uint8List png, required String key}) async =>
      _send('POST', '/mobile/v1/visits/$visitId/evidences?kind=$kind', bytes: png, contentType: 'image/png', key: key);

  Future<void> closeVisit(String visitId, {required String key}) async => _send('POST', '/mobile/v1/visits/$visitId/close', body: const {}, key: key);
  Future<void> skip(String routeId, String clientId, {required String reason, required String key}) async => _send('POST', '/mobile/v1/routes/$routeId/stops/$clientId/skip', body: {'reason': reason}, key: key);
  Future<Map> finish(String routeId, {required String key}) async => (await _send('POST', '/mobile/v1/routes/$routeId/finish', body: const {}, key: key)) as Map;

  /// Posición GPS del teléfono en la ruta en curso: el panel la ve en la torre de control.
  Future<void> positions(String routeId, List<Map<String, Object?>> list) async => _send('POST', '/mobile/v1/positions', body: {'routeId': routeId, 'positions': list});
}
