import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import 'package:flutter/foundation.dart';

import 'app/app.dart';
import 'services/background_push.dart';
import 'services/firebase_live_service.dart';
import 'sync/live_sync.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Firebase es opcional: si falta google-services.json (o es web) la app arranca igual, sin tiempo real.
  // `Firebase.initializeApp()` se ejecuta ANTES de `runApp()` (con google-services.json + plugin com.google.gms.google-services); si falla se guarda el motivo exacto.
  final firebase = kIsWeb ? const FirebaseInitResult.failed('Firebase no se usa en la versión web.') : await initializeFirebaseSafely(backgroundHandler: enrutaBackgroundMessage);
  runApp(ProviderScope(overrides: [firebaseInitProvider.overrideWithValue(firebase)], child: const EnRutaApp()));
}
