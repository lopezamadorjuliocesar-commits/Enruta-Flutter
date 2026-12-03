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

/// Tiempo real con Firebase para el teléfono vinculado (todo opcional: sin Firebase la app sigue con descarga manual/al abrir):
///  · Firestore `empresas/{empresa}/dispositivos/{deviceId}` (Custom Token del backend, uid = id del dispositivo): lee SOLO su documento.
///    `estado: revoked` → desvincula; `datosVersion` nuevo → descarga.
///  · FCM: token registrado en el backend; el mensaje de datos `pull` dispara la descarga (la app nunca navega por él).
class FirebaseLiveService {
  FirebaseLiveService({this.api = const DeviceApi()});
  final DeviceApi api;
  static const versionKey = 'remote.data_version';

  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? _doc;
  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? _companyDoc;
  StreamSubscription<String>? _tokenRefresh;
  StreamSubscription<RemoteMessage>? _foreground;

  Future<void> start(
    RemoteEndpoint endpoint, {
    required AppDatabase db,
    required Future<void> Function(String reason) onPull,
    required Future<void> Function() onRevoked,
  }) async {
    await stop();
    await _startFirestore(endpoint, db, onPull, onRevoked);
    await _startMessaging(endpoint, onPull, onRevoked);
  }

  /// Sesión con código de empresa + correo + PIN: entra con el Custom Token del usuario (uid = id del usuario) y escucha
  /// `empresas/{id}/usuarios/{uid}` (acceso: activo / pinVersion; avisos propios) y `empresas/{id}` (avisos de empresa: precios, catálogo, config).
  Future<void> startUser(
    RemoteSession s, {
    required String customToken,
    required AppDatabase db,
    required Future<void> Function(String reason) onPull,
    required Future<void> Function() onEnded,
  }) async {
    await stop();
    try {
      await FirebaseAuth.instance.signInWithCustomToken(customToken);
      final fs = FirebaseFirestore.instance;
      _doc = fs.doc('empresas/${s.companyId}/usuarios/${s.userId}').snapshots().listen((snap) async {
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
      }, onError: (Object _) {});
      _companyDoc = fs.doc('empresas/${s.companyId}').snapshots().listen((snap) async {
        final v = snap.data()?['datosVersion'];
        if (v is! String || v.isEmpty) return;
        if (v == await db.getSetting('$versionKey.company')) return;
        await db.setSetting('$versionKey.company', v);
        await onPull('firestore.empresa');
      }, onError: (Object _) {});
    } on Exception {
      // Sin Firestore la app sigue: descarga manual, al abrir y comprobación periódica de la sesión.
    }
  }

  Future<void> _startFirestore(RemoteEndpoint e, AppDatabase db, Future<void> Function(String) onPull, Future<void> Function() onRevoked) async {
    try {
      final session = await api.firebaseSession(e);
      if (session == null) return; // el backend no tiene Firebase activo
      await FirebaseAuth.instance.signInWithCustomToken(session.token);
      final ref = FirebaseFirestore.instance.doc('empresas/${session.companyId}/dispositivos/${session.deviceId}');
      _doc = ref.snapshots().listen((snap) async {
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
      }, onError: (Object _) {});
    } on Exception {
      // Sin Firestore la app sigue funcionando (FCM, descarga manual y al abrir).
    }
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
    await _doc?.cancel();
    await _companyDoc?.cancel();
    await _tokenRefresh?.cancel();
    await _foreground?.cancel();
    _doc = _companyDoc = null;
    _tokenRefresh = _foreground = null;
  }
}

/// Inicializa Firebase en el arranque. Falso (y la app sigue normal) si falta `google-services.json` o es web.
Future<bool> initializeFirebaseSafely({required Future<void> Function(RemoteMessage) backgroundHandler}) async {
  try {
    await Firebase.initializeApp();
    FirebaseMessaging.onBackgroundMessage(backgroundHandler);
    return true;
  } on Exception {
    return false;
  }
}
