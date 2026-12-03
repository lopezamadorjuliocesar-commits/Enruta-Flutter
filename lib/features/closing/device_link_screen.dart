import 'dart:async';

import 'package:device_info_plus/device_info_plus.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../../app/providers.dart';
import '../../core/config/app_config.dart';
import '../../core/theme/app_colors.dart';
import '../../core/widgets/common.dart';
import '../../services/device_link_service.dart';
import '../../sync/sync_controller.dart';

/// Vinculación por QR con el panel web. Funciona desde cualquier red (datos
/// móviles u otro Wi-Fi): la URL pública de la API viaja dentro del QR, el
/// token se valida contra el backend (PostgreSQL) y el teléfono guarda su
/// credencial persistente para sincronizar sin depender de una red local.
class DeviceLinkScreen extends ConsumerStatefulWidget {
  const DeviceLinkScreen({super.key});
  @override
  ConsumerState<DeviceLinkScreen> createState() => _DeviceLinkState();
}

class _DeviceLinkState extends ConsumerState<DeviceLinkScreen> {
  final _ctrl = MobileScannerController(formats: const [BarcodeFormat.qrCode], detectionSpeed: DetectionSpeed.noDuplicates);
  bool _busy = false;
  String? _error;
  RemoteEndpoint? _done;

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  Future<Map<String, String?>> _hardware(String? installationId) async {
    String? brand, model, os, osVersion;
    try {
      if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
        final a = await DeviceInfoPlugin().androidInfo;
        brand = a.manufacturer;
        model = a.model;
        os = 'Android';
        osVersion = a.version.release;
      } else if (!kIsWeb && defaultTargetPlatform == TargetPlatform.iOS) {
        final i = await DeviceInfoPlugin().iosInfo;
        brand = 'Apple';
        model = i.utsname.machine;
        os = 'iOS';
        osVersion = i.systemVersion;
      }
    } on Exception {
      // Sin datos de hardware: el servidor usa valores por omisión.
    }
    var serial = (installationId ?? '').replaceAll(RegExp('[^A-Za-z0-9-]'), '');
    if (serial.length > 40) serial = serial.substring(0, 40);
    return {'brand': brand, 'model': model, 'os': os, 'osVersion': osVersion, 'serial': serial.length >= 5 ? serial : null};
  }

  Future<void> _onCode(String raw) async {
    if (_busy || _done != null) return;
    final payload = parseLinkPayload(raw);
    if (payload == null) {
      setState(() => _error = 'Ese código no es un QR de vinculación de EnRuta. Usa el QR de Dispositivos → Vincular dispositivo QR en el panel web.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await _ctrl.stop();
      final db = ref.read(dbProvider);
      await ref.read(deviceServiceProvider).deviceLabel(); // asegura el identificador de instalación
      final hw = await _hardware(await db.getSetting('device.installation_id'));
      final endpoint = await DeviceLinkService(allowInsecureHttp: kDebugMode, fallbackApiUrl: AppConfig.apiBaseUrl).link(payload, hardware: hw);
      await ref.read(remoteEndpointProvider.notifier).save(db, endpoint);
      if (!mounted) return;
      setState(() => _done = endpoint);
      unawaited(ref.read(syncControllerProvider.notifier).flush()); // envía lo que ya estaba pendiente
    } on DeviceLinkException catch (e) {
      if (!mounted) return;
      setState(() => _error = e.message);
      await _ctrl.start();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: Colors.black,
        appBar: AppBar(
          backgroundColor: AppColors.navyDeep,
          title: const Text('Vincular con el panel'),
          leading: IconButton(tooltip: 'Cerrar', icon: const Icon(Icons.close), onPressed: () => context.pop()),
        ),
        body: Column(children: [
          Expanded(
            child: Stack(alignment: Alignment.center, children: [
              MobileScanner(
                controller: _ctrl,
                onDetect: (cap) {
                  final raw = cap.barcodes.firstOrNull?.rawValue;
                  if (raw != null) unawaited(_onCode(raw));
                },
                errorBuilder: (context, error) => Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Text(
                      error.errorCode == MobileScannerErrorCode.permissionDenied
                          ? 'EnRuta necesita permiso de cámara para escanear el QR. Actívalo en los ajustes del teléfono.'
                          : 'No se pudo abrir la cámara.',
                      textAlign: TextAlign.center,
                      style: const TextStyle(color: AppColors.textOnDark),
                    ),
                  ),
                ),
              ),
              IgnorePointer(
                child: Container(
                  width: 240,
                  height: 240,
                  decoration: BoxDecoration(border: Border.all(color: AppColors.amber, width: 3), borderRadius: BorderRadius.circular(14)),
                ),
              ),
            ]),
          ),
          Container(
            color: AppColors.navyDeep,
            padding: const EdgeInsets.all(16),
            child: SafeArea(
              top: false,
              child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                if (_done != null) ...[
                  StateCard(
                    color: AppColors.successBg,
                    border: AppColors.success,
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      const Text('Dispositivo vinculado ✓', style: TextStyle(fontWeight: FontWeight.w800, color: AppColors.success)),
                      Text('${_done!.alias ?? 'Este teléfono'} quedó registrado en el panel. Sincronizará desde cualquier red.', style: const TextStyle(fontSize: 12.5)),
                    ]),
                  ),
                  const SizedBox(height: 12),
                  PrimaryButton('Listo', icon: Icons.check, onPressed: () => context.pop()),
                ] else if (_busy)
                  const Text('Vinculando con el servidor…', textAlign: TextAlign.center, style: TextStyle(color: AppColors.textOnDark))
                else ...[
                  if (_error != null) ...[InfoBanner(_error!, tone: Tone.error), const SizedBox(height: 10)],
                  const Text('Apunta al código QR que muestra el panel web', textAlign: TextAlign.center, style: TextStyle(color: AppColors.textOnDark)),
                ],
              ]),
            ),
          ),
        ]),
      );
}
