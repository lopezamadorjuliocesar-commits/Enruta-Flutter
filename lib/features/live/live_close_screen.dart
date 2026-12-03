import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/utils/ids.dart';
import '../../core/utils/money.dart';
import '../../core/widgets/common.dart';
import '../../services/live_api.dart';
import 'live_providers.dart';

/// Inventario a bordo: lo cargado en el camión, lo vendido (baja solo con cada entrega confirmada), lo que queda, y precios/promociones vigentes.
class LiveStockScreen extends ConsumerWidget {
  const LiveStockScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final route = ref.watch(liveRouteProvider);
    final catalog = ref.watch(liveCatalogProvider).value ?? const <LiveProduct>[];
    return AsyncBody(
      value: route,
      onRetry: () => ref.invalidate(liveRouteProvider),
      builder: (r) {
        if (r == null) return const EnScaffold(title: 'Inventario a bordo', children: [EmptyState('Sin ruta asignada.', icon: Icons.inventory_2_outlined)]);
        final summary = ref.watch(liveSummaryProvider(r.id));
        return EnScaffold(
          title: 'Inventario a bordo',
          subtitle: r.name,
          actions: [IconButton(tooltip: 'Actualizar', onPressed: () => ref.invalidate(liveSummaryProvider(r.id)), icon: const Icon(Icons.refresh))],
          children: [
            AsyncBody(
              value: summary,
              onRetry: () => ref.invalidate(liveSummaryProvider(r.id)),
              builder: (s) {
                final load = s?.load ?? const <LoadLine>[];
                if (load.isEmpty) return const EmptyState('Tu administrador aún no registra la carga de esta ruta.', title: 'Sin carga registrada', icon: Icons.inventory_2_outlined);
                final byId = {for (final p in catalog) p.id: p};
                return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  InfoBanner('${load.fold<int>(0, (a, l) => a + l.remaining)} unidades a bordo de ${load.fold<int>(0, (a, l) => a + l.loaded)} cargadas. Baja al confirmar cada entrega.', tone: Tone.info, icon: Icons.local_shipping_outlined),
                  const SizedBox(height: 12),
                  ListGroup(children: [
                    for (final l in load)
                      ListRow(
                        title: l.product,
                        subtitle: [
                          'Cargado ${l.loaded} · Vendido ${l.sold} · Devuelto ${l.returned}',
                          if (byId[l.productId]?.priceCents != null) 'Precio ${money(byId[l.productId]!.priceCents!)}${byId[l.productId]!.promotion == null ? '' : ' · Promo: ${byId[l.productId]!.promotion}'}',
                        ].join('\n'),
                        trailing: Text('${l.remaining}', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 20, color: l.remaining == 0 ? Colors.red : null)),
                        chevron: false,
                      ),
                  ]),
                ]);
              },
            ),
            SectionTitle('Precios y promociones vigentes'),
            if (catalog.isEmpty)
              const EmptyState('Sin catálogo descargado.', icon: Icons.sell_outlined)
            else
              ListGroup(children: [
                for (final p in catalog.where((p) => p.priceCents != null))
                  ListRow(title: p.name, subtitle: p.promotion == null ? p.sku : '${p.sku} · Promo: ${p.promotion} (−${money(p.promoCents)})', trailing: Text(money(p.priceCents!), style: const TextStyle(fontWeight: FontWeight.w800)), chevron: false),
              ]),
          ],
        );
      },
    );
  }
}

/// Corte del día: resumen financiero y operativo de la jornada y envío del cierre al panel administrativo.
class LiveCloseScreen extends ConsumerStatefulWidget {
  const LiveCloseScreen({super.key});
  @override
  ConsumerState<LiveCloseScreen> createState() => _LiveCloseState();
}

class _LiveCloseState extends ConsumerState<LiveCloseScreen> {
  final String _attempt = newId();
  bool _busy = false;
  String? _error;

  Future<void> _finish(LiveRoute r) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        title: const Text('Enviar corte al panel'),
        content: const Text('Se cerrará la ruta y lo no vendido regresará al inventario. Ya no podrás registrar más entregas. ¿Continuar?'),
        actions: [TextButton(onPressed: () => Navigator.pop(d, false), child: const Text('Cancelar')), TextButton(onPressed: () => Navigator.pop(d, true), child: const Text('Enviar corte'))],
      ),
    );
    if (ok != true) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(liveApiProvider)!.finish(r.id, key: '$_attempt:finish');
      ref.invalidate(liveRouteProvider);
      ref.invalidate(liveSummaryProvider(r.id));
      ref.read(liveTrackingProvider.notifier).stop();
      if (mounted) snack(context, 'Corte enviado. La liquidación quedó abierta en el panel.');
    } catch (e) {
      final m = await liveErrorMessage(ref, e);
      if (mounted) setState(() => _error = m);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final route = ref.watch(liveRouteProvider);
    return AsyncBody(
      value: route,
      onRetry: () => ref.invalidate(liveRouteProvider),
      builder: (r) {
        if (r == null) return const EnScaffold(title: 'Corte del día', children: [EmptyState('Sin ruta asignada.', icon: Icons.receipt_long_outlined)]);
        final summary = ref.watch(liveSummaryProvider(r.id));
        return EnScaffold(
          title: 'Corte del día',
          subtitle: r.name,
          actions: [IconButton(tooltip: 'Actualizar', onPressed: () => ref.invalidate(liveSummaryProvider(r.id)), icon: const Icon(Icons.refresh))],
          children: [
            if (_error != null) InfoBanner(_error!, tone: Tone.error),
            AsyncBody(
              value: summary,
              onRetry: () => ref.invalidate(liveSummaryProvider(r.id)),
              builder: (s) {
                if (s == null) return const SizedBox.shrink();
                final canFinish = r.inProgress && s.stopsPending == 0 && !s.completed;
                Widget row(String title, String value, {String? sub}) => ListRow(title: title, subtitle: sub, trailing: Text(value, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)), chevron: false);
                return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  if (s.completed) const InfoBanner('Corte enviado: la ruta está finalizada y el panel ya tiene el resumen.', tone: Tone.success, icon: Icons.check_circle_outline),
                  SectionTitle('Resumen financiero'),
                  ListGroup(children: [
                    row('Total vendido', money(s.totalCents)),
                    row('Cobrado en efectivo', money(s.cashCents), sub: 'Es lo que debes entregar en caja'),
                    row('Cobrado por transferencia / tarjeta', money(s.otherCents)),
                    row('Total cobrado', money(s.collectedCents)),
                    row('Por cobrar (crédito)', money((s.totalCents - s.collectedCents).clamp(0, 1 << 40))),
                  ]),
                  SectionTitle('Operación'),
                  ListGroup(children: [
                    row('Entregados', '${s.delivered}'),
                    row('Parciales', '${s.partial}'),
                    row('No entregados', '${s.failed}'),
                    row('Omitidas', '${s.skipped}'),
                    row('Paradas pendientes', '${s.stopsPending}', sub: '${s.stopsDone} de ${s.stopsTotal} atendidas'),
                  ]),
                  SectionTitle('Inventario sobrante'),
                  if (s.load.isEmpty)
                    const EmptyState('Sin carga registrada.', icon: Icons.inventory_2_outlined)
                  else
                    ListGroup(children: [for (final l in s.load) row(l.product, '${l.remaining}', sub: 'Cargado ${l.loaded} · Vendido ${l.sold} · Devuelto ${l.returned}'), row('Total sobrante', '${s.leftoverUnits} pza')]),
                  const SizedBox(height: 16),
                  PrimaryButton(
                    s.completed ? 'Corte enviado' : (_busy ? 'Enviando…' : 'Enviar corte al panel'),
                    icon: Icons.send,
                    onPressed: canFinish && !_busy ? () => _finish(r) : null,
                  ),
                  if (!s.completed && !canFinish)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: Text(r.inProgress ? 'Faltan ${s.stopsPending} parada(s) por cerrar u omitir.' : 'Inicia la ruta para poder enviar el corte.', style: const TextStyle(fontSize: 12.5)),
                    ),
                ]);
              },
            ),
            TextButton(onPressed: () => context.go('/jornada'), child: const Text('Volver a mi jornada')),
          ],
        );
      },
    );
  }
}
