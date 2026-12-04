import 'dart:async';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';

import '../data/db/app_database.dart';
import '../sync/live_logic.dart';
import 'device_api.dart';
import 'device_link_service.dart';
import 'remote_auth_service.dart';

/// Resultado de `Firebase.initializeApp()` en el arranque: si falla se conserva el MOTIVO exacto para mostrarlo en Sincronización.
class FirebaseInitResult {
  const FirebaseInitResult.ok()
      : error = null,
        hint = null;
  const FirebaseInitResult.failed(String this.error, {this.hint});
  final String? error, hint;
  bool get ok => error == null;
}

/// Fase real del tiempo real con Firebase.
enum FirebasePhase { off, connecting, connected, error }

/// Estado comprobado (no supuesto) de Firebase: instancia, sesión de Auth y escucha en Firestore, con el motivo exacto de cualquier fallo.
class FirebaseStatus {
  const FirebaseStatus(this.phase, this.summary, {this.detail});
  final FirebasePhase phase;
  final String summary;
  final String? detail;
  bool get connected => phase == FirebasePhase.connected;
}

/// Traduce un error de Firebase (Auth / Firestore / red) a una causa legible y accionable.
String describeFirebaseError(Object e, {String? path}) {
  if (e is FirebaseAuthException) {
    return switch (e.code) {
      'custom-token-mismatch' => 'Firebase Auth rechazó el Custom Token (custom-token-mismatch): el backend y la app usan proyectos de Firebase distintos.',
      'invalid-custom-token' => 'Firebase Auth: el Custom Token no es válido (invalid-custom-token). Vuelve a iniciar sesión.',
      'network-request-failed' => 'Firebase Auth no pudo conectarse (network-request-failed): revisa tu conexión a Internet.',
      'api-key-not-valid' || 'invalid-api-key' => 'La clave de API de google-services.json no es válida o está restringida (${e.code}).',
      'operation-not-allowed' => 'Firebase Authentication no está habilitado en el proyecto (operation-not-allowed).',
      _ => 'Firebase Auth [${e.code}]: ${e.message}',
    };
  }
  if (e is FirebaseException) {
    final where = path == null ? '' : ' en $path';
    return switch (e.code) {
      'permission-denied' => 'Firestore denegó el acceso$where (permission-denied): las reglas de seguridad no permiten esta lectura/escritura para tu usuario o dispositivo. Despliega firestore.rules.',
      'unavailable' => 'Firestore no está disponible (unavailable): sin conexión con los servidores de Google. Revisa tu conexión a Internet.',
      'not-found' => 'Firestore no encontró el documento$where (aún no existe).',
      'unauthenticated' => 'Firestore: sesión de Firebase no autenticada (unauthenticated).',
      _ => 'Firebase [${e.plugin}/${e.code}]: ${e.message}',
    };
  }
  return '${e.runtimeType}: $e';
}

/// Tiempo real con Firebase para el teléfono (todo opcional: sin Firebase la app sigue con descarga manual/al abrir).
///  · Con sesión (código de empresa + correo + PIN): Custom Token del usuario → escucha `empresas/{id}/usuarios/{uid}`, `empresas/{id}` y, si el
///    teléfono está vinculado, `empresas/{id}/dispositivos/{deviceId}`.
///  · Solo dispositivo vinculado: Custom Token del dispositivo → su documento y FCM.
/// El estado «Conectado» solo se declara tras COMPROBAR: sesión de Auth con el uid esperado + lectura real al servidor + escritura de la marca de conexión.
class FirebaseLiveService {
  FirebaseLiveService({this.api = const DeviceApi()});
  final DeviceApi api;
  static const versionKey = 'remote.data_version';

  final _subs = <StreamSubscription<Object?>>[];
  StreamSubscription<String>? _tokenRefresh;
  StreamSubscription<RemoteMessage>? _foreground;

  /// Conexión con sesión de usuario. Devuelve el estado final (conectado o con el motivo del fallo).
  Future<FirebaseStatus> startUser(
    RemoteSession s, {
    required String customToken,
    required AppDatabase db,
    String? deviceId,
    required Future<void> Function(String reason) onPull,
    required Future<void> Function() onEnded,
    required void Function(FirebaseStatus) onStatus,
  }) async {
    await stop();
    onStatus(const FirebaseStatus(FirebasePhase.connecting, 'Conectando con Firebase…'));
    try {
      if (Firebase.apps.isEmpty) return _fail(onStatus, 'Firebase no está inicializado en esta app (Firebase.apps vacío).');
      final cred = await FirebaseAuth.instance.signInWithCustomToken(customToken);
      if (cred.user?.uid != s.userId) return _fail(onStatus, 'Firebase Auth abrió sesión con otro usuario (${cred.user?.uid}) que el esperado (${s.userId}).');
      final fs = FirebaseFirestore.instance;
      final userPath = 'empresas/${s.companyId}/usuarios/${s.userId}';
      final companyPath = 'empresas/${s.companyId}';
      final devicePath = deviceId == null ? null : 'empresas/${s.companyId}/dispositivos/$deviceId';
      void Function(Object) onError(String path) => (Object e) => onStatus(FirebaseStatus(FirebasePhase.error, 'Se perdió la escucha de Firestore', detail: describeFirebaseError(e, path: path)));

      // Comprobación REAL contra el servidor de Firestore (lectura con las reglas aplicadas).
      try {
        await fs.doc(userPath).get(const GetOptions(source: Source.server)).timeout(const Duration(seconds: 15));
      } on Object catch (e) {
        return _fail(onStatus, describeFirebaseError(e, path: userPath));
      }
      _subs.add(fs.doc(userPath).snapshots().listen((snap) async {
        final last = await db.getSetting('$versionKey.user');
        final data = snap.data();
        switch (signalFromUserDoc(data?.cast<String, Object?>(), pinVersion: s.pinVersion, lastSeenVersion: last)) {
          case LiveSignal.revoked:
            await onEnded();
          case LiveSignal.pull:
            await db.setSetting('$versionKey.user', data!['datosVersion'] as String);
            await onPull('firestore.usuario');
          case LiveSignal.none:
            break;
        }
      }, onError: onError(userPath)));
      _subs.add(fs.doc(companyPath).snapshots().listen((snap) async {
        final v = snap.data()?['datosVersion'];
        if (v is! String || v.isEmpty) return;
        if (v == await db.getSetting('$versionKey.company')) return;
        await db.setSetting('$versionKey.company', v);
        await onPull('firestore.empresa');
      }, onError: onError(companyPath)));
      if (devicePath != null) {
        _subs.add(fs.doc(devicePath).snapshots().listen((snap) async {
          final data = snap.data();
          if (data == null) return;
          final last = await db.getSetting('$versionKey.device');
          switch (signalFromDeviceDoc(data.cast<String, Object?>(), lastSeenVersion: last)) {
            case LiveSignal.revoked:
              await onEnded();
            case LiveSignal.pull:
              await db.setSetting('$versionKey.device', data['datosVersion'] as String);
              await onPull('firestore.dispositivo');
            case LiveSignal.none:
              break;
          }
        }, onError: onError(devicePath)));
      }
      final warning = await _markConnected(userPath);
      final n = devicePath == null ? 2 : 3;
      final ok = FirebaseStatus(FirebasePhase.connected, 'Conectado · escuchando $n documento(s) de Firestore', detail: warning ?? 'Sesión de Firebase: ${cred.user?.uid}. Lectura y escritura comprobadas.');
      onStatus(ok);
      return ok;
    } on Object catch (e) {
      return _fail(onStatus, describeFirebaseError(e));
    }
  }

  /// Conexión solo con dispositivo vinculado (sin sesión de usuario).
  Future<FirebaseStatus> start(
    RemoteEndpoint e, {
    required AppDatabase db,
    required Future<void> Function(String reason) onPull,
    required Future<void> Function() onRevoked,
    required void Function(FirebaseStatus) onStatus,
  }) async {
    await stop();
    onStatus(const FirebaseStatus(FirebasePhase.connecting, 'Conectando con Firebase…'));
    if (Firebase.apps.isEmpty) return _fail(onStatus, 'Firebase no está inicializado en esta app (Firebase.apps vacío).');
    final (session, reason) = await api.firebaseSessionWithReason(e);
    if (session == null) return _fail(onStatus, reason ?? 'No se pudo obtener el token de Firebase del dispositivo.');
    try {
      final cred = await FirebaseAuth.instance.signInWithCustomToken(session.token);
      final path = 'empresas/${session.companyId}/dispositivos/${session.deviceId}';
      final ref = FirebaseFirestore.instance.doc(path);
      try {
        await ref.get(const GetOptions(source: Source.server)).timeout(const Duration(seconds: 15));
      } on Object catch (err) {
        return _fail(onStatus, describeFirebaseError(err, path: path));
      }
      _subs.add(ref.snapshots().listen((snap) async {
        final last = await db.getSetting(versionKey);
        final data = snap.data();
        switch (signalFromDeviceDoc(data?.cast<String, Object?>(), lastSeenVersion: last)) {
          case LiveSignal.revoked:
            await onRevoked();
          case LiveSignal.pull:
            await db.setSetting(versionKey, data!['datosVersion'] as String);
            await onPull('firestore');
          case LiveSignal.none:
            break;
        }
      }, onError: (Object err) => onStatus(FirebaseStatus(FirebasePhase.error, 'Se perdió la escucha de Firestore', detail: describeFirebaseError(err, path: path)))));
      final warning = await _markConnected(path);
      await _startMessaging(e, onPull, onRevoked);
      final ok = FirebaseStatus(FirebasePhase.connected, 'Conectado · escuchando el documento del dispositivo', detail: warning ?? 'Sesión de Firebase: ${cred.user?.uid}. Lectura y escritura comprobadas.');
      onStatus(ok);
      return ok;
    } on Object catch (err) {
      return _fail(onStatus, describeFirebaseError(err));
    }
  }

  /// Escribe la marca de conexión en el propio documento (las reglas solo permiten `ultimaConexion` y `appVersion`). Devuelve una advertencia si falla.
  Future<String?> _markConnected(String path) async {
    try {
      await FirebaseFirestore.instance.doc(path).update({'ultimaConexion': DateTime.now().toUtc().toIso8601String(), 'appVersion': '1.1.0'}).timeout(const Duration(seconds: 10));
      return null;
    } on FirebaseException catch (e) {
      if (e.code == 'not-found') return 'Lectura comprobada; el documento $path aún no existe (se crea al vincular/dar de alta).';
      return 'Lectura comprobada, pero la escritura de la marca de conexión falló: ${describeFirebaseError(e, path: path)}';
    } on Object catch (e) {
      return 'Lectura comprobada, pero la escritura de la marca de conexión falló: $e';
    }
  }

  FirebaseStatus _fail(void Function(FirebaseStatus) onStatus, String reason) {
    final st = FirebaseStatus(FirebasePhase.error, 'No se pudo activar el tiempo real', detail: reason);
    onStatus(st);
    return st;
  }

  Future<void> _startMessaging(RemoteEndpoint e, Future<void> Function(String) onPull, Future<void> Function() onRevoked) async {
    try {
      final m = FirebaseMessaging.instance;
      await m.requestPermission(); // Android 13+; los mensajes de datos no lo necesitan, pero deja el token listo
      Future<void> register(String token) async {
        if (await api.putFcmToken(e, token) == DeviceApiStatus.revoked) await onRevoked();
      }

      // getToken/onTokenRefresh entregan el token de registro FCM que usa el backend (Admin SDK); `register()/onRegistered` entregan un FID distinto.
      // ignore: deprecated_member_use
      final token = await m.getToken();
      if (token != null) await register(token);
      // ignore: deprecated_member_use
      _tokenRefresh = m.onTokenRefresh.listen((t) => unawaited(register(t)));
      _foreground = FirebaseMessaging.onMessage.listen((msg) {
        if (isPullMessage(msg.data.cast<String, Object?>())) unawaited(onPull('fcm'));
      });
    } on Exception {
      // FCM no disponible (p. ej. sin Google Play Services): se sigue sin push.
    }
  }

  Future<void> stop() async {
    for (final s in _subs) {
      await s.cancel();
    }
    _subs.clear();
    await _tokenRefresh?.cancel();
    await _foreground?.cancel();
    _tokenRefresh = _foreground = null;
  }
}

/// Inicializa Firebase en el arranque (ANTES de `runApp`). Conserva el motivo exacto si falla; la app arranca igual, sin tiempo real.
Future<FirebaseInitResult> initializeFirebaseSafely({required Future<void> Function(RemoteMessage) backgroundHandler}) async {
  try {
    if (Firebase.apps.isEmpty) await Firebase.initializeApp();
    if (Firebase.apps.isEmpty) return const FirebaseInitResult.failed('Firebase.initializeApp() terminó sin crear la app por defecto.');
    try {
      FirebaseMessaging.onBackgroundMessage(backgroundHandler);
    } on Object {
      // sin FCM en segundo plano; Firestore y la descarga manual siguen funcionando
    }
    return const FirebaseInitResult.ok();
  } on FirebaseException catch (e) {
    return FirebaseInitResult.failed('[${e.plugin}/${e.code}] ${e.message}', hint: 'Revisa android/app/google-services.json (paquete com.enruta.movil) y el plugin com.google.gms.google-services en Gradle.');
  } on Object catch (e) {
    final text = '${e.runtimeType}: $e';
    return FirebaseInitResult.failed(text, hint: text.contains('MissingPlugin') ? 'El plugin de Firebase no está registrado: recompila la app (flutter clean && flutter run).' : 'Revisa android/app/google-services.json y el plugin com.google.gms.google-services.');
  }
}
