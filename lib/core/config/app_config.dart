import 'package:flutter/foundation.dart';

import '../../services/device_link_service.dart';

/// Configuración externa de la app. Se inyecta en compilación con
/// `--dart-define` o `--dart-define-from-file=config/env.json` (ver
/// `config/env.example.json`). Ningún secreto vive en el código fuente.
abstract final class AppConfig {
  /// Token público de Mapbox (pk.*). Vacío ⇒ el mapa muestra “no configurado”
  /// y la operación continúa desde la lista de paradas.
  static const mapboxToken = String.fromEnvironment('MAPBOX_ACCESS_TOKEN');

  /// URL PÚBLICA (HTTPS) de la API de EnRuta, con o sin el sufijo `/api`
  /// (p. ej. `https://api.tu-dominio.com`). Es la misma que `PUBLIC_API_URL`
  /// del backend. Opcional: al escanear el QR de vinculación la app toma la
  /// URL del propio QR y la guarda; esta solo sirve de respaldo.
  /// Nunca una IP de red local: web y móvil operan desde redes distintas.
  static const apiBaseUrl = String.fromEnvironment('ENRUTA_API_BASE_URL');

  /// Herramientas de desarrollo (restablecer demo, aprobar solicitudes y cortes).
  /// Activas en debug o con `--dart-define=ENRUTA_DEV_TOOLS=true`.
  static const _devToolsFlag = bool.fromEnvironment('ENRUTA_DEV_TOOLS');
  static bool get devToolsEnabled => kDebugMode || _devToolsFlag;

  static bool get hasMapbox => mapboxToken.trim().startsWith('pk.');
  static bool get hasApi => apiBaseUrl.trim().isNotEmpty;

  /// Base de sincronización (`https://…/api`) derivada de [apiBaseUrl]; null si
  /// no hay una URL pública válida. HTTP solo en depuración.
  static String? get syncBaseUrl {
    final origin = normalizeApiOrigin(apiBaseUrl, allowInsecureHttp: kDebugMode);
    return origin == null ? null : '$origin/api';
  }

  static const appVersion = '1.1.0 (2)';
}
