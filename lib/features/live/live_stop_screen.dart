import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:signature/signature.dart';

import '../../app/providers.dart';
import '../../core/theme/app_colors.dart';
import '../../core/utils/ids.dart';
import '../../core/utils/money.dart';
import '../../core/widgets/common.dart';
import '../../services/live_api.dart';
import 'live_providers.dart';
import 'live_route_screen.dart';

class _Line {
  _Line({required this.productId, required this.name, required this.unit, required this.planned, required this.delivered, required this.priceCents});
  final String productId, name, unit;
  final int planned;
  int priceCents;
  int delivered;
  String reason = '';
}

/// Operación de una parada: llegada, pedido del cliente, entrega total/parcial con cobro y firma, o «No entregado» con motivo de incidencia.
/// El resultado se guarda en el servidor al instante y el panel web lo ve en tiempo real.
class LiveStopScreen extends ConsumerStatefulWidget {
  const LiveStopScreen({super.key, required this.clientId});
  final String clientId;
  @override
  ConsumerState<LiveStopScreen> createState() => _LiveStopState();
}

class _LiveStopState extends ConsumerState<LiveStopScreen> {
  // Un intento = un juego de Idempotency-Keys: reintentar por mala señal no duplica la entrega ni el cobro.
  final String _attempt = newId();
  List<_Line>? _lines;
  String _method = 'CASH';
  final _amount = TextEditingController();
  bool _amountEdited = false;
  final _reference = TextEditingController();
  final _notes = TextEditingController();
  final _sig = SignatureController(penStrokeWidth: 3, penColor: Colors.black, exportBackgroundColor: Colors.white);
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _amount.dispose();
    _reference.dispose();
    _notes.dispose();
    _sig.dispose();
    super.dispose();
  }

  int _priceOf(List<LiveProduct> cat, String id) => cat.where((p) => p.id == id).firstOrNull?.priceCents ?? 0;

  void _initLines(LiveStop stop, List<LiveProduct> cat) {
    _lines ??= [for (final l in stop.orderLines) _Line(productId: l.productId, name: l.name, unit: l.unit, planned: l.qty, delivered: l.qty, priceCents: _priceOf(cat, l.productId))];
    // El catálogo puede llegar después de abrir la parada: se completan los precios que faltaban.
    for (final l in _lines!) {
      if (l.priceCents == 0) l.priceCents = _priceOf(cat, l.productId);
    }
  }

  int _total() => (_lines ?? const []).fold(0, (a, l) => a + l.delivered * l.priceCents);

  Future<T?> _run<T>(Future<T> Function() job) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      return await job();
    } catch (e) {
      final m = await liveErrorMessage(ref, e);
      if (mounted) setState(() => _error = m);
      return null;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<String?> _askText(String title, String hint) async {
    final c = TextEditingController();
    final v = await showDialog<String>(
      context: context,
      builder: (d) => AlertDialog(
        title: Text(title),
        content: TextField(controller: c, autofocus: true, decoration: InputDecoration(hintText: hint)),
        actions: [TextButton(onPressed: () => Navigator.pop(d), child: const Text('Cancelar')), TextButton(onPressed: () => Navigator.pop(d, c.text.trim()), child: const Text('Aceptar'))],
      ),
    );
    c.dispose();
    return (v == null || v.isEmpty) ? null : v;
  }

  Future<void> _arrive(LiveRoute route) async {
    final id = await _run(() async {
      final fix = await ref.read(locationServiceProvider).capture();
      if (!fix.hasPosition) throw const LiveApiException('No se pudo obtener tu ubicación. Activa el GPS y el permiso de ubicación para registrar la llegada.');
      final api = ref.read(liveApiProvider)!;
      try {
        return await api.arrive(route.id, widget.clientId, lat: fix.latitude!, lng: fix.longitude!, key: '$_attempt:arrive');
      } on LiveApiException catch (e) {
        if (e.code != 'OUTSIDE_RADIUS') rethrow;
        // Lejos del cliente: el servidor exige el motivo para registrar la llegada.
        final reason = await _askText('Estás lejos del cliente', '${e.message}\nMotivo');
        if (reason == null) rethrow;
        return await api.arrive(route.id, widget.clientId, lat: fix.latitude!, lng: fix.longitude!, outsideReason: reason, key: '$_attempt:arrive-far');
      }
    });
    if (id != null) {
      ref.invalidate(liveRouteProvider);
      if (mounted) snack(context, 'Llegada registrada.');
    }
  }

  Future<void> _deliver(LiveRoute route, LiveStop stop) async {
    final visit = stop.visit;
    final lines = _lines ?? const <_Line>[];
    if (visit == null) return;
    if (lines.isEmpty || lines.every((l) => l.delivered == 0)) {
      setState(() => _error = 'No hay nada que entregar. Si no se pudo entregar, usa «No entregado».');
      return;
    }
    final short = lines.where((l) => l.delivered < l.planned && l.reason.trim().isEmpty).firstOrNull;
    if (short != null) {
      setState(() => _error = 'Indica el motivo de la entrega parcial de ${short.name}.');
      return;
    }
    final cents = _amountEdited ? ((double.tryParse(_amount.text.replaceAll(',', '.')) ?? 0) * 100).round() : _total();
    if (cents > 0 && _method != 'CASH' && _reference.text.trim().length < 4) {
      setState(() => _error = 'Transferencias y tarjetas requieren una referencia de al menos 4 caracteres.');
      return;
    }
    final ok = await _run(() async {
      final api = ref.read(liveApiProvider)!;
      await api.delivery(visit.id, orderId: stop.orderId, notes: _notes.text.trim(), key: '$_attempt:delivery', lines: [
        for (final l in lines) {'productId': l.productId, 'qtyPlanned': l.planned, 'qtyDelivered': l.delivered, if (l.reason.trim().isNotEmpty) 'reason': l.reason.trim()}
      ]);
      if (cents > 0) await api.payment(visit.id, method: _method, amountCents: cents, reference: _reference.text.trim(), key: '$_attempt:payment');
      if (_sig.isNotEmpty) {
        final png = await _sig.toPngBytes();
        if (png != null) await api.evidence(visit.id, kind: 'signature', png: png, key: '$_attempt:signature');
      }
      await api.closeVisit(visit.id, key: '$_attempt:close');
      return true;
    });
    if (ok == true) await _finished('Entrega registrada. El panel ya la ve.');
  }

  Future<void> _notDelivered(LiveRoute route, LiveStop stop) async {
    final reasons = await ref.read(liveReasonsProvider.future);
    if (!mounted) return;
    final picked = await showModalBottomSheet<IncidentReason>(
      context: context,
      builder: (c) => SafeArea(
        child: ListView(shrinkWrap: true, children: [
          const Padding(padding: EdgeInsets.all(16), child: Text('Motivo de no entrega', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
          for (final r in reasons) ListTile(title: Text(r.label), onTap: () => Navigator.pop(c, r)),
        ]),
      ),
    );
    if (picked == null) return;
    final ok = await _run(() async {
      final api = ref.read(liveApiProvider)!;
      final visit = stop.visit;
      if (visit == null) {
        // Sin llegada registrada: se omite la parada con el motivo.
        await api.skip(route.id, stop.clientId, reason: picked.label, key: '$_attempt:skip');
        return true;
      }
      await api.delivery(visit.id, orderId: stop.orderId, incidentReason: picked.code, notes: _notes.text.trim(), key: '$_attempt:fail', lines: [
        for (final l in _lines ?? const <_Line>[]) {'productId': l.productId, 'qtyPlanned': l.planned, 'qtyDelivered': 0}
      ]);
      await api.closeVisit(visit.id, key: '$_attempt:close-fail');
      return true;
    });
    if (ok == true) await _finished('Registrado como no entregado: ${picked.label}.');
  }

  Future<void> _finished(String message) async {
    ref.invalidate(liveRouteProvider);
    ref.invalidate(liveSummaryProvider);
    if (!mounted) return;
    snack(context, message);
    context.pop();
  }

  Future<void> _addProduct(List<LiveProduct> cat) async {
    final p = await showModalBottomSheet<LiveProduct>(
      context: context,
      builder: (c) => SafeArea(
        child: ListView(shrinkWrap: true, children: [
          const Padding(padding: EdgeInsets.all(16), child: Text('Agregar producto', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
          for (final x in cat.where((x) => x.priceCents != null)) ListTile(title: Text(x.name), subtitle: Text('${money(x.priceCents!)}${x.promotion == null ? '' : ' · ${x.promotion}'}'), onTap: () => Navigator.pop(c, x)),
        ]),
      ),
    );
    if (p == null || !mounted) return;
    setState(() {
      final existing = _lines!.where((l) => l.productId == p.id).firstOrNull;
      if (existing == null) {
        _lines!.add(_Line(productId: p.id, name: p.name, unit: p.unit, planned: 1, delivered: 1, priceCents: p.priceCents ?? 0));
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final routeAsync = ref.watch(liveRouteProvider);
    final cat = ref.watch(liveCatalogProvider).value ?? const <LiveProduct>[];
    return AsyncBody(
      value: routeAsync,
      onRetry: () => ref.invalidate(liveRouteProvider),
      builder: (route) {
        final stop = route?.stops.where((s) => s.clientId == widget.clientId).firstOrNull;
        if (route == null || stop == null) return const EnScaffold(title: 'Parada', children: [EmptyState('No se encontró la parada.', icon: Icons.location_off_outlined)]);
        _initLines(stop, cat);
        final visit = stop.visit;
        final done = stop.done;
        final lines = _lines!;
        final total = _total();
        return EnScaffold(
          title: '${stop.seq}. ${stop.name}',
          subtitle: stop.address,
          badge: StatusBadge(stopStateLabel(stop.state), tone: stop.state == LiveStopState.delivered ? Tone.success : stop.state == LiveStopState.failed ? Tone.error : Tone.info),
          children: [
            if (stop.phone != null && stop.phone!.isNotEmpty) Text('Tel. ${stop.phone}', style: const TextStyle(color: AppColors.textSubtitle)),
            if (stop.balanceCents > 0) InfoBanner('Saldo pendiente del cliente: ${money(stop.balanceCents)}', tone: Tone.warning, icon: Icons.account_balance_wallet_outlined),
            if (_error != null) InfoBanner(_error!, tone: Tone.error),
            if (!route.inProgress)
              const InfoBanner('Inicia la ruta desde «Mi jornada» para poder registrar llegadas y entregas.', tone: Tone.warning)
            else if (done) ...[
              StateCard(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(visit?.status == 'SKIPPED' ? 'Parada omitida' : stopStateLabel(stop.state), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                  if (visit != null && visit.status != 'SKIPPED') Text('Total ${money(visit.totalCents)} · Cobrado ${money(visit.paidCents)} · Firmas ${visit.signatures}'),
                ]),
              ),
            ] else if (visit == null) ...[
              SectionTitle('Pedido del cliente'),
              if (stop.hasOrder)
                ListGroup(children: [for (final l in stop.orderLines) ListRow(title: l.name, subtitle: l.unit, trailing: Text('${l.qty}', style: const TextStyle(fontWeight: FontWeight.w800)), chevron: false)])
              else
                const InfoBanner('Esta parada no tiene pedido. Al llegar podrás agregar productos de tu catálogo.', tone: Tone.info),
              PrimaryButton(_busy ? 'Registrando…' : 'Registrar llegada', icon: Icons.place, onPressed: _busy ? null : () => _arrive(route)),
              PrimaryButton('No entregado / omitir parada', icon: Icons.block, outlined: true, onPressed: _busy ? null : () => _notDelivered(route, stop)),
            ] else ...[
              SectionTitle('Entrega'),
              if (lines.isEmpty) const InfoBanner('Sin pedido: agrega los productos que entregas.', tone: Tone.info),
              for (final l in lines)
                StateCard(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(l.name, style: const TextStyle(fontWeight: FontWeight.w800)),
                    Text('Pedido ${l.planned} · ${money(l.priceCents)} c/u', style: const TextStyle(fontSize: 12.5, color: AppColors.textSubtitle)),
                    const SizedBox(height: 6),
                    Row(children: [
                      QtyStepper(value: l.delivered, max: l.planned, label: 'Entregado de ${l.name}', onChanged: (v) => setState(() => l.delivered = v)),
                      const Spacer(),
                      Text(money(l.delivered * l.priceCents), style: const TextStyle(fontWeight: FontWeight.w800)),
                    ]),
                    if (l.delivered < l.planned)
                      TextField(decoration: const InputDecoration(labelText: 'Motivo de entrega parcial'), onChanged: (v) => l.reason = v),
                  ]),
                ),
              if (!stop.hasOrder) OutlinedButton.icon(onPressed: () => _addProduct(cat), icon: const Icon(Icons.add), label: const Text('Agregar producto')),
              SectionTitle('Cobro'),
              Row(children: [
                Expanded(
                  child: DropdownButtonFormField<String>(
                    initialValue: _method,
                    isExpanded: true,
                    decoration: const InputDecoration(labelText: 'Método'),
                    items: const [DropdownMenuItem(value: 'CASH', child: Text('Efectivo')), DropdownMenuItem(value: 'TRANSFER', child: Text('Transferencia')), DropdownMenuItem(value: 'CARD', child: Text('Tarjeta'))],
                    onChanged: (v) => setState(() => _method = v ?? 'CASH'),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: TextField(
                    controller: _amount,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: InputDecoration(labelText: 'Monto', hintText: (total / 100).toStringAsFixed(2), prefixText: r'$ '),
                    onChanged: (_) => _amountEdited = true,
                  ),
                ),
              ]),
              if (_method != 'CASH') TextField(controller: _reference, decoration: const InputDecoration(labelText: 'Referencia del pago')),
              Text('Total de la entrega: ${money(total)}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
              SectionTitle('Firma del cliente (evidencia)'),
              Container(decoration: BoxDecoration(border: Border.all(color: AppColors.border), borderRadius: BorderRadius.circular(8)), child: Signature(controller: _sig, height: 150, backgroundColor: Colors.white)),
              Align(alignment: Alignment.centerRight, child: TextButton(onPressed: _sig.clear, child: const Text('Borrar firma'))),
              TextField(controller: _notes, decoration: const InputDecoration(labelText: 'Notas (opcional)')),
              PrimaryButton(_busy ? 'Guardando…' : 'Entregado', icon: Icons.check_circle, onPressed: _busy ? null : () => _deliver(route, stop)),
              PrimaryButton('No entregado', icon: Icons.cancel_outlined, outlined: true, danger: true, onPressed: _busy ? null : () => _notDelivered(route, stop)),
            ],
          ],
        );
      },
    );
  }
}
