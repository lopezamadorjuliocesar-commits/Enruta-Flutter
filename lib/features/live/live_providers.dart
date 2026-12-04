import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/providers.dart';
import '../../data/repositories/pull_repository.dart';
import '../../domain/location_fix.dart';
import '../../services/live_api.dart';
import '../../services/remote_auth_service.dart';
import '../../sync/remote_session_guard.dart';

/// Cliente de la operación en vivo (null sin sesión con el servidor).
final liveApiProvider = Provider<LiveApi?>((ref) {
  final s = ref.watch(remoteSessionProvider);
  return s == null ? null : LiveApi(s);
});

/// Convierte el error de una llamada en un mensaje; si el administrador cerró la sesión, la cierra aquí también.
Future<String> liveErrorMessage(WidgetRef ref, Object e) async {
  if (e is LiveApiException) {
    if (e.sessionEnded) {
      await ref.read(remoteSessionGuardProvider).endNow();
      return sessionEndedNotice;
    }
    return e.message;
  }
  if (e is RemoteUnavailable) return e.message;
  return 'No se pudo completar la acción. Intenta de nuevo.';
}

/// ¿Se están mostrando datos de la última descarga guardada en SQLite (sin conexión con el servidor)?
final liveFromCacheProvider = NotifierProvider<LiveFromCache, String?>(LiveFromCache.new);

class LiveFromCache extends Notifier<String?> {
  @override
  String? build() => null;
  void set(String? reason) => state = reason;
}

/// Ruta del conductor: la que está en ejecución o, si no, la primera publicada. Con red viene del servidor; si el servidor no responde se muestra la copia
/// de la última descarga (SQLite) para poder consultar la ruta, y se avisa con el motivo exacto.
final liveRouteProvider = FutureProvider.autoDispose<LiveRoute?>((ref) async {
  ref.watch(pullVersionProvider); // un pull nuevo (aviso del panel, login, «Actualizar datos») recarga la ruta
  final api = ref.watch(liveApiProvider);
  if (api == null) return null;
  List<LiveRoute> routes;
  try {
    routes = await api.routes();
    Future.microtask(() => ref.mounted ? ref.read(liveFromCacheProvider.notifier).set(null) : null);
  } on RemoteUnavailable catch (e) {
    final cached = await ref.read(pullRepoProvider).cached(PullRepository.routesKey);
    if (cached == null) rethrow;
    routes = [for (final r in cached.whereType<Map>()) LiveRoute.fromJson(r)];
    Future.microtask(() => ref.mounted ? ref.read(liveFromCacheProvider.notifier).set(e.message) : null);
  }
  if (routes.isEmpty) return null;
  return routes.firstWhere((r) => r.inProgress, orElse: () => routes.first);
});

final liveCatalogProvider = FutureProvider.autoDispose<List<LiveProduct>>((ref) async {
  ref.watch(pullVersionProvider);
  final api = ref.watch(liveApiProvider);
  if (api == null) return const [];
  try {
    return await api.catalog();
  } on RemoteUnavailable {
    final cached = await ref.read(pullRepoProvider).cached(PullRepository.catalogKey);
    if (cached == null) rethrow;
    return [for (final p in cached.whereType<Map>()) LiveProduct.fromJson(p)];
  }
});
final liveReasonsProvider = FutureProvider.autoDispose<List<IncidentReason>>((ref) async => await ref.watch(liveApiProvider)?.incidentReasons() ?? const []);
final liveSummaryProvider = FutureProvider.autoDispose.family<LiveSummary?, String>((ref, routeId) async => ref.watch(liveApiProvider)?.summary(routeId));

/// Vehículo asignado (ficha completa descargada del servidor).
final assignedVehicleProvider = FutureProvider.autoDispose<AssignedVehicle?>((ref) async {
  ref.watch(pullVersionProvider);
  return ref.watch(pullRepoProvider).vehicle();
});

/// Ubicación en tiempo real del teléfono durante la ruta: se muestra en el mapa y se envía a la torre de control del panel web.
class LiveTrackingState {
  const LiveTrackingState({this.fix, this.sentAt, this.error});
  final LocationFix? fix;
  final DateTime? sentAt;
  final String? error;
}

/// NO es autoDispose: el GPS sigue enviándose aunque el conductor salga de las pantallas de la jornada (hasta el corte o cerrar sesión).
final liveTrackingProvider = NotifierProvider<LiveTracking, LiveTrackingState>(LiveTracking.new);

class LiveTracking extends Notifier<LiveTrackingState> {
  StreamSubscription<LocationFix>? _sub;
  DateTime? _lastSend;
  String? _routeId;

  @override
  LiveTrackingState build() {
    ref.onDispose(() => unawaited(_sub?.cancel()));
    // Al cerrar la sesión remota se deja de enviar la ubicación.
    ref.listen(remoteSessionProvider, (_, next) {
      if (next == null) stop();
    });
    return const LiveTrackingState();
  }

  /// Empieza a seguir (solo con la ruta en ejecución). Máximo un envío cada 15 s.
  void start(String routeId) {
    if (_routeId == routeId && _sub != null) return;
    _routeId = routeId;
    unawaited(_sub?.cancel());
    _sub = ref.read(locationServiceProvider).watch(distanceFilterMeters: 15).listen((fix) {
      if (!ref.mounted) return;
      state = LiveTrackingState(fix: fix, sentAt: state.sentAt, error: state.error);
      final api = ref.read(liveApiProvider);
      final now = DateTime.now();
      if (api == null || !fix.hasPosition || (_lastSend != null && now.difference(_lastSend!) < const Duration(seconds: 15))) return;
      _lastSend = now;
      unawaited(api.positions(routeId, [
        {'lat': fix.latitude, 'lng': fix.longitude, 'accuracyM': fix.accuracyMeters, 'recordedAt': (fix.positionAt ?? fix.capturedAt).toUtc().toIso8601String()}
      ]).then((_) {
        if (ref.mounted) state = LiveTrackingState(fix: state.fix, sentAt: now);
      }).catchError((Object e) {
        if (ref.mounted) state = LiveTrackingState(fix: state.fix, sentAt: state.sentAt, error: e is LiveApiException ? e.message : 'Sin conexión: se reintenta con la siguiente posición.');
      }));
    }, onError: (Object _) {
      if (ref.mounted) state = LiveTrackingState(fix: state.fix, sentAt: state.sentAt, error: 'Se perdió la señal de ubicación.');
    });
  }

  void stop() {
    unawaited(_sub?.cancel());
    _sub = null;
    _routeId = null;
  }
}
