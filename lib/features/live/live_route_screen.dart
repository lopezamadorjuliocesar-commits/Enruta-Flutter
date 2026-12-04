import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/providers.dart';
import '../../core/config/app_config.dart';
import '../../core/utils/ids.dart';
import '../../core/widgets/common.dart';
import '../../services/live_api.dart';
import '../../sync/pull_controller.dart';
import '../route/route_map.dart';
import 'live_providers.dart';

Tone _tone(LiveStopState s) => switch (s) {
      LiveStopState.delivered => Tone.success,
      LiveStopState.partial => Tone.warning,
      LiveStopState.failed => Tone.error,
      LiveStopState.arrived => Tone.info,
      _ => Tone.neutral,
    };

String stopStateLabel(LiveStopState s) => switch (s) {
      LiveStopState.pending => 'Pendiente',
      LiveStopState.arrived => 'En visita',
      LiveStopState.delivered => 'Entregado',
      LiveStopState.partial => 'Parcial',
      LiveStopState.failed => 'No entregado',
      LiveStopState.skipped => 'Omitida',
    };

String stopStateColor(LiveStopState s) => switch (s) {
      LiveStopState.delivered => '#17633F',
      LiveStopState.partial => '#E8B000',
      LiveStopState.failed => '#A32C1E',
      LiveStopState.skipped => '#51677B',
      _ => '#14497A',
    };

/// Jornada en vivo del repartidor: vehículo asignado, ruta del servidor con sus paradas y pedidos, inventario a bordo, mapa y corte.
/// Todo se lee y se escribe contra la API pública (PostgreSQL): el panel web lo ve al instante, desde cualquier red.
class LiveRouteScreen extends ConsumerWidget {
  const LiveRouteScreen({super.key});

  Future<void> _refresh(WidgetRef ref) async {
    ref.invalidate(liveRouteProvider);
    ref.invalidate(assignedVehicleProvider);
    ref.invalidate(liveSummaryProvider);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final route = ref.watch(liveRouteProvider);
    final session = ref.watch(remoteSessionProvider);
    final actions = [
      IconButton(tooltip: 'Actualizar', onPressed: () => _refresh(ref), icon: const Icon(Icons.refresh)),
      IconButton(tooltip: 'Sincronización', onPressed: () => context.push('/sync'), icon: const Icon(Icons.cloud_sync_outlined)),
      IconButton(tooltip: 'Mi cuenta', onPressed: () => context.push('/cuenta'), icon: const Icon(Icons.account_circle_outlined)),
    ];
    if (session == null) {
      return EnScaffold(title: 'Mi jornada', actions: actions, children: const [EmptyState('Inicia sesión con tu código de empresa, correo y PIN para ver tu ruta.', icon: Icons.lock_outline)]);
    }
    return AsyncBody(
      value: route,
      onRetry: () => _refresh(ref),
      builder: (r) {
        if (r == null) {
          return EnScaffold(title: 'Mi jornada', subtitle: session.companyName, actions: actions, children: [
            _VehicleCard(plateFallback: null),
            const SizedBox(height: 12),
            const EmptyState('Tu administrador aún no te asigna una ruta publicada. Cuando la publique aparecerá aquí.', title: 'Sin ruta asignada', icon: Icons.alt_route),
          ]);
        }
        if (r.inProgress) {
          // Ubicación en tiempo real del teléfono hacia la torre de control del panel (una vez iniciada la ruta).
          WidgetsBinding.instance.addPostFrameCallback((_) => ref.read(liveTrackingProvider.notifier).start(r.id));
        }
        final next = r.stops.where((s) => !s.done).firstOrNull;
        return EnScaffold(
          title: r.name,
          subtitle: '${r.doneCount} de ${r.stops.length} paradas atendidas',
          badge: StatusBadge(r.statusLabel, tone: r.inProgress ? Tone.info : Tone.neutral),
          actions: actions,
          children: [
            if (ref.watch(liveFromCacheProvider) != null) InfoBanner('Sin conexión con el servidor: mostrando la última descarga guardada. ${ref.watch(liveFromCacheProvider)}', tone: Tone.warning, icon: Icons.cloud_off),
            _VehicleCard(plateFallback: r.vehiclePlate),
            if (r.published)
              PrimaryButton('Iniciar ruta', icon: Icons.play_arrow, onPressed: () async {
                try {
                  await ref.read(liveApiProvider)!.startRoute(r.id, key: newId());
                  await _refresh(ref);
                } catch (e) {
                  final m = await liveErrorMessage(ref, e);
                  if (context.mounted) snack(context, m, error: true);
                }
              })
            else if (!r.inProgress)
              InfoBanner('La ruta está ${r.statusLabel.toLowerCase()}.', tone: Tone.warning),
            Wrap(spacing: 8, runSpacing: 8, children: [
              OutlinedButton.icon(onPressed: () => context.push('/jornada/mapa'), icon: const Icon(Icons.map_outlined), label: const Text('Mapa')),
              OutlinedButton.icon(onPressed: () => context.push('/jornada/inventario'), icon: const Icon(Icons.inventory_2_outlined), label: const Text('Inventario a bordo')),
              OutlinedButton.icon(onPressed: () => context.push('/jornada/corte'), icon: const Icon(Icons.receipt_long_outlined), label: const Text('Corte del día')),
              OutlinedButton.icon(
                onPressed: () async {
                  final out = await ref.read(pullControllerProvider).run();
                  await _refresh(ref);
                  if (context.mounted) snack(context, out.message, error: !out.ok);
                },
                icon: const Icon(Icons.cloud_download_outlined),
                label: const Text('Actualizar datos'),
              ),
            ]),
            if (next != null && r.inProgress) InfoBanner('Siguiente parada: ${next.seq}. ${next.name}', tone: Tone.info, icon: Icons.near_me_outlined),
            SectionTitle('Paradas (${r.stops.length})'),
            if (r.stops.isEmpty)
              const EmptyState('La ruta no tiene paradas.', icon: Icons.location_off_outlined)
            else
              ListGroup(children: [
                for (final s in r.stops)
                  ListRow(
                    title: '${s.seq}. ${s.name}',
                    subtitle: [s.address, if (s.hasOrder) 'Pedido: ${s.orderLines.fold<int>(0, (a, l) => a + l.qty)} pza en ${s.orderLines.length} producto(s)' else 'Sin pedido'].join('\n'),
                    trailing: StatusBadge(stopStateLabel(s.state), tone: _tone(s.state)),
                    onTap: () => context.push('/jornada/parada/${s.clientId}'),
                  ),
              ]),
          ],
        );
      },
    );
  }
}

/// Vehículo asignado al conductor: placa, marca, modelo, número económico y capacidad (módulo de Vehículos del panel).
class _VehicleCard extends ConsumerWidget {
  const _VehicleCard({required this.plateFallback});
  final String? plateFallback;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final v = ref.watch(assignedVehicleProvider).value;
    if (v == null) {
      return InfoBanner(
        plateFallback == null ? 'Sin vehículo asignado. Si tu administrador te asignó uno, usa «Actualizar datos».' : 'Vehículo: $plateFallback',
        tone: plateFallback == null ? Tone.warning : Tone.info,
        icon: Icons.local_shipping_outlined,
      );
    }
    return StateCard(
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Icon(Icons.local_shipping, size: 30),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('${v.plate}${v.title.isEmpty ? '' : ' · ${v.title}'}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
            const SizedBox(height: 4),
            Text([
              if (v.year != null) '${v.year}',
              if (v.kind != null) v.kind!,
              if (v.economicNumber != null) 'N.º económico ${v.economicNumber}',
              if (v.capacity.isNotEmpty) 'Capacidad ${v.capacity}',
              if (v.status != null) v.status!,
            ].join(' · '), style: const TextStyle(fontSize: 12.5, height: 1.4)),
          ]),
        ),
      ]),
    );
  }
}

/// Mapa de la jornada: pines de las paradas del cliente y la ubicación en tiempo real del teléfono.
class LiveMapScreen extends ConsumerWidget {
  const LiveMapScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final route = ref.watch(liveRouteProvider).value;
    final tracking = ref.watch(liveTrackingProvider);
    if (route != null && route.inProgress) WidgetsBinding.instance.addPostFrameCallback((_) => ref.read(liveTrackingProvider.notifier).start(route.id));
    final next = route?.stops.where((s) => !s.done).firstOrNull;
    final markers = [
      for (final s in route?.stops ?? const <LiveStop>[])
        if (s.hasCoords) LiveMapMarker(n: s.seq, name: s.name, address: s.address, status: stopStateLabel(s.state), lat: s.lat!, lng: s.lng!, color: stopStateColor(s.state), active: s.clientId == next?.clientId, pending: !s.done),
    ];
    final fix = tracking.fix;
    final Widget map = kIsWeb
        ? const EmptyState('El mapa está disponible en Android e iOS.', icon: Icons.phone_android)
        : LiveMapView(markers: markers, driver: fix != null && fix.hasPosition ? (lat: fix.latitude!, lng: fix.longitude!) : null);
    return EnScaffold(
      title: 'Mapa de la ruta',
      subtitle: fix == null
          ? (route?.inProgress == true ? 'Obteniendo tu ubicación…' : 'Inicia la ruta para compartir tu ubicación')
          : 'Tu ubicación: ${fix.describe()}${tracking.sentAt == null ? '' : ' · enviada al panel'}',
      body: Column(children: [
        Expanded(flex: 5, child: map),
        if (tracking.error != null) Padding(padding: const EdgeInsets.all(8), child: InfoBanner(tracking.error!, tone: Tone.warning)),
        if (!AppConfig.hasMapbox) const Padding(padding: EdgeInsets.all(8), child: InfoBanner('Mapa sin token de Mapbox: usa la lista de paradas.', tone: Tone.warning)),
        Expanded(
          flex: 3,
          child: ListView(padding: const EdgeInsets.all(12), children: [
            for (final s in route?.stops ?? const <LiveStop>[])
              ListRow(title: '${s.seq}. ${s.name}', subtitle: s.address, trailing: StatusBadge(stopStateLabel(s.state), tone: _tone(s.state)), onTap: () => context.push('/jornada/parada/${s.clientId}')),
          ]),
        ),
      ]),
    );
  }
}
