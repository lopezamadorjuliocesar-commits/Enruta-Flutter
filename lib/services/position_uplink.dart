import 'dart:async';

import 'device_api.dart';
import 'device_link_service.dart';

/// Una posición GPS del teléfono.
class PositionSample {
  const PositionSample({required this.lat, required this.lng, required this.recordedAt, this.accuracy});
  final double lat, lng;
  final double? accuracy;
  final DateTime recordedAt;

  Map<String, Object?> toJson() => {'lat': lat, 'lng': lng, 'accuracy': accuracy, 'recordedAt': recordedAt.toUtc().toIso8601String()};
}

/// Envía la ubicación del teléfono a la API pública (por dispositivo), como máximo una vez cada [minInterval]: el backend la guarda en
/// PostgreSQL y la replica a Firestore para la torre de control. Si no hay red conserva las últimas posiciones y las reenvía junto
/// con la siguiente (hasta [maxBuffer]); el seguimiento local en SQLite no depende de esto.
class PositionUplink {
  PositionUplink({
    required this.endpoint,
    required this.onRevoked,
    this.api = const DeviceApi(),
    this.minInterval = const Duration(seconds: 15),
    this.maxBuffer = 40,
    DateTime Function()? now,
  }) : _now = now ?? DateTime.now;

  final RemoteEndpoint? Function() endpoint;
  final Future<void> Function() onRevoked;
  final DeviceApi api;
  final Duration minInterval;
  final int maxBuffer;
  final DateTime Function() _now;
  final _buffer = <PositionSample>[];
  DateTime? _lastAttempt;
  bool _sending = false;

  int get pending => _buffer.length;

  /// Devuelve true si se envió (y el servidor lo aceptó) en esta llamada.
  Future<bool> push(PositionSample s) async {
    final e = endpoint();
    if (e == null) return false; // sin vincular: nada se envía
    _buffer.add(s);
    if (_buffer.length > maxBuffer) _buffer.removeRange(0, _buffer.length - maxBuffer);
    final last = _lastAttempt;
    if (_sending || (last != null && _now().difference(last) < minInterval)) return false;
    _sending = true;
    _lastAttempt = _now();
    final batch = List<PositionSample>.of(_buffer);
    try {
      final r = await api.sendPositions(e, [for (final p in batch) p.toJson()]);
      switch (r) {
        case DeviceApiStatus.ok:
          _buffer.removeRange(0, batch.length);
          return true;
        case DeviceApiStatus.revoked:
          _buffer.clear();
          await onRevoked();
          return false;
        case DeviceApiStatus.retry:
          return false;
      }
    } finally {
      _sending = false;
    }
  }
}
