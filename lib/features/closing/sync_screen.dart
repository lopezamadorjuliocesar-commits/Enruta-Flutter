import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/providers.dart';
import '../../app/queries.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/tokens.dart';
import '../../core/utils/dates.dart';
import '../../core/widgets/common.dart';
import '../../domain/enums.dart';
import '../../services/firebase_live_service.dart';
import '../../sync/live_sync.dart';
import '../../sync/server_settings.dart';
import '../../sync/pull_controller.dart';
import '../../sync/sync_controller.dart';

const _entityLabels = {
  'delivery': 'Entregas',
  'payment': 'Cobros',
  'media': 'Fotos y firmas',
  'closing': 'Cortes',
  'order': 'Pedidos',
  'workday': 'Jornadas',
  'stop': 'Llegadas',
  'audit': 'Auditorías',
  'incident': 'Incidencias',
  'user': 'Perfil',
  'customer': 'Datos de negocio',
  'access_request': 'Solicitudes de acceso',
};

/// Descarga catálogo y clientes del servidor público (misma lógica que el aviso de Firestore/FCM y la apertura de la app).
Future<void> _pullFromServer(BuildContext context, WidgetRef ref) async {
  final r = await ref.read(pullControllerProvider).run();
  if (context.mounted) snack(context, r.message, error: !r.ok);
}

/// Cambiar la URL pública del servidor: se PRUEBA (DNS, HTTPS, backend de EnRuta, Firebase del backend) antes de guardarla.
Future<void> _changeServer(BuildContext context, WidgetRef ref) => showDialog<void>(context: context, builder: (_) => const _ServerDialog());

class _ServerDialog extends ConsumerStatefulWidget {
  const _ServerDialog();
  @override
  ConsumerState<_ServerDialog> createState() => _ServerDialogState();
}

class _ServerDialogState extends ConsumerState<_ServerDialog> {
  late final TextEditingController _c;
  String? _message;
  bool _ok = false;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _c = TextEditingController(text: (ref.read(apiBaseProvider) ?? '').replaceAll(RegExp(r'/api/?$'), ''));
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  Future<void> _run({required bool save}) async {
    setState(() => _busy = true);
    final settings = ref.read(serverSettingsProvider);
    final r = save ? await settings.save(_c.text) : await settings.test(_c.text);
    if (!mounted) return;
    setState(() {
      _busy = false;
      _ok = r.ok;
      _message = save && r.ok ? 'Guardado. ${r.message}' : r.message;
    });
    if (save && r.ok) {
      unawaited(ref.read(liveSyncProvider.notifier).retry());
      Navigator.pop(context);
    }
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: const Text('Servidor de EnRuta'),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            TextField(controller: _c, keyboardType: TextInputType.url, autocorrect: false, decoration: const InputDecoration(labelText: 'URL pública (PUBLIC_API_URL)', hintText: 'https://tu-servidor.trycloudflare.com')),
            if (_message != null) Padding(padding: const EdgeInsets.only(top: 12), child: Text(_message!, style: TextStyle(color: _ok ? AppColors.success : AppColors.error, fontSize: 13))),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cerrar')),
          TextButton(onPressed: _busy ? null : () => _run(save: false), child: Text(_busy ? 'Probando…' : 'Probar')),
          TextButton(onPressed: _busy ? null : () => _run(save: true), child: const Text('Guardar')),
        ],
      );
}

/// Estado veraz: red del dispositivo, datos locales y servidor por separado.
/// Tener red no significa que el servidor esté disponible.
class SyncStatusScreen extends ConsumerWidget {
  const SyncStatusScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(syncControllerProvider);
    final entries = ref.watch(outboxEntriesProvider);
    final net = s.networkOnline;
    final linked = ref.watch(remoteEndpointProvider);
    final live = ref.watch(liveSyncProvider);
    final session = ref.watch(remoteSessionProvider);

    Widget status(
      IconData icon,
      String title,
      String value,
      Tone tone,
      String detail,
    ) => ListRow(
      leading: Icon(icon, color: tone.fg),
      title: title,
      subtitle: detail,
      trailing: StatusBadge(value, tone: tone),
      chevron: false,
    );

    return EnScaffold(
      title: 'Sincronización',
      showSync: false,
      back: true,
      children: [
        ListGroup(
          children: [
            status(
              Icons.wifi,
              'Red del dispositivo',
              net == null
                  ? 'Desconocida'
                  : (net ? 'Con conexión' : 'Sin conexión'),
              net == true ? Tone.success : Tone.warning,
              'Tener red no significa que el servidor esté disponible.',
            ),
            status(
              Icons.storage_outlined,
              'Datos locales',
              'Guardados',
              Tone.success,
              '${s.counts.pending} pendiente(s) de envío · ${s.counts.rejected} rechazada(s) · ${s.counts.acknowledged} confirmada(s).',
            ),
            ListRow(
              leading: Icon(
                Icons.qr_code_scanner,
                color: linked == null ? AppColors.textSecondary : AppColors.success,
              ),
              title: 'Vinculación con el panel',
              subtitle: linked == null
                  ? 'Escanea el QR del panel web (Dispositivos) para sincronizar desde cualquier red: datos móviles o Wi-Fi.'
                  : '${linked.alias ?? 'Dispositivo vinculado'} · ${linked.baseUrl}',
              trailing: StatusBadge(
                linked == null ? 'Sin vincular' : 'Vinculado',
                tone: linked == null ? Tone.neutral : Tone.success,
              ),
              onTap: () => context.push('/sync/vincular'),
            ),
            ListRow(
              leading: Icon(Icons.bolt, color: live.active ? AppColors.success : (live.phase == FirebasePhase.error ? AppColors.error : AppColors.textSecondary)),
              title: 'Tiempo real (Firebase)',
              // Estado COMPROBADO (instancia, sesión de Auth, lectura y escritura en Firestore) con el motivo exacto si falla.
              subtitle: [live.label, if (live.detail != null && live.detail!.isNotEmpty) live.detail!, if (!live.active && live.phase != FirebasePhase.connecting) 'Toca para reintentar.'].join('\n'),
              trailing: StatusBadge(
                switch (live.phase) {
                  FirebasePhase.connected => 'Conectado',
                  FirebasePhase.connecting => 'Conectando…',
                  FirebasePhase.error => 'Error',
                  FirebasePhase.off => 'Sin sesión',
                },
                tone: switch (live.phase) {
                  FirebasePhase.connected => Tone.success,
                  FirebasePhase.connecting => Tone.info,
                  FirebasePhase.error => Tone.error,
                  FirebasePhase.off => Tone.neutral,
                },
              ),
              onTap: live.phase == FirebasePhase.connecting ? null : () => ref.read(liveSyncProvider.notifier).retry(),
            ),
            ListRow(
              leading: const Icon(Icons.link, color: AppColors.info),
              title: 'Servidor',
              subtitle: '${ref.watch(apiBaseProvider) ?? 'No configurado'}\nToca para cambiarlo o probar la conexión (si usas un túnel temporal, la URL cambia al reiniciarlo).',
              onTap: () => _changeServer(context, ref),
            ),
            ListRow(
              leading: Icon(
                Icons.cloud_download_outlined,
                color: (linked == null && session == null) ? AppColors.textSecondary : AppColors.info,
              ),
              title: 'Descargar datos del servidor',
              subtitle: (linked == null && session == null)
                  ? 'Disponible al iniciar sesión con tu código de empresa o al vincular este teléfono con el panel.'
                  : 'Trae vehículo, ruta, clientes, inventario, catálogo y precios del panel web (con tu sesión o la del dispositivo vinculado).',
              onTap: (linked == null && session == null) ? null : () => _pullFromServer(context, ref),
            ),
            status(
              Icons.dns_outlined,
              'Servidor remoto',
              s.remoteConfigured
                  ? (s.lastError == null ? 'Configurado' : 'Con error')
                  : 'No configurado',
              !s.remoteConfigured
                  ? Tone.neutral
                  : (s.lastError == null ? Tone.success : Tone.error),
              !s.remoteConfigured
                  ? 'Las operaciones se conservan hasta que un servidor confirme su recepción; no se marcan como enviadas.'
                  : [
                      s.remoteDescription,
                      if (s.lastAttemptAt != null)
                        'Último intento ${dateTime(s.lastAttemptAt!)}',
                      if (s.lastError != null) 'Error: ${s.lastError}',
                      if (s.nextRetryAt != null)
                        'Próximo reintento ${hm(s.nextRetryAt!)}',
                    ].join(' · '),
            ),
          ],
        ),
        if (s.counts.byEntity.isNotEmpty) ...[
          SectionTitle('Pendientes por tipo'),
          ListGroup(
            children: [
              for (final e in s.counts.byEntity.entries)
                ListRow(
                  title: _entityLabels[e.key] ?? e.key,
                  trailing: Text(
                    '${e.value}',
                    style: const TextStyle(
                      fontWeight: FontWeight.w800,
                      fontSize: 16,
                      fontFeatures: AppText.tabular,
                    ),
                  ),
                  chevron: false,
                ),
            ],
          ),
        ],
        SectionTitle('Operaciones en cola'),
        AsyncBody(
          value: entries,
          builder: (list) => list.isEmpty
              ? const EmptyState(
                  'Todo lo que registres aparecerá aquí hasta que el servidor lo confirme.',
                  title: 'No hay operaciones pendientes',
                  icon: Icons.cloud_done_outlined,
                )
              : ListGroup(
                  children: [
                    for (final e in list.take(60))
                      ListRow(
                        leading: Icon(
                          e.status == OutboxStatus.rejected
                              ? Icons.error_outline
                              : Icons.schedule,
                          color: e.status == OutboxStatus.rejected
                              ? AppColors.error
                              : AppColors.warning,
                        ),
                        title:
                            '${_entityLabels[e.op.entity] ?? e.op.entity} · ${e.op.type}',
                        subtitle:
                            '${dateTime(e.op.createdAt)} · intentos ${e.attempts}${e.lastError == null ? '' : '\n${e.lastError}'}',
                        meta: Wrap(
                          spacing: Sp.sm,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            StatusBadge(
                              e.status.label,
                              tone: e.status == OutboxStatus.rejected
                                  ? Tone.error
                                  : Tone.warning,
                            ),
                            if (e.status == OutboxStatus.rejected &&
                                s.remoteConfigured)
                              TextButton(
                                onPressed: () => ref
                                    .read(syncControllerProvider.notifier)
                                    .requeue(e.op.id),
                                child: const Text('Reintentar'),
                              ),
                          ],
                        ),
                        chevron: false,
                      ),
                  ],
                ),
        ),
        if (entries.value != null && entries.value!.length > 60)
          Text(
            '… y ${entries.value!.length - 60} más',
            textAlign: TextAlign.center,
          ),
      ],
      footer: PrimaryButton(
        s.remoteConfigured
            ? (s.syncing ? 'Enviando…' : 'Sincronizar ahora')
            : 'Servidor no configurado',
        icon: Icons.sync,
        onPressed: s.remoteConfigured && !s.syncing
            ? () async {
                final msg = await ref
                    .read(syncControllerProvider.notifier)
                    .syncNow();
                if (context.mounted) snack(context, msg);
              }
            : null,
      ),
    );
  }
}
