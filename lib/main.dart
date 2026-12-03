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
  final firebaseReady = kIsWeb ? false : await initializeFirebaseSafely(backgroundHandler: enrutaBackgroundMessage);
  runApp(ProviderScope(overrides: [firebaseReadyProvider.overrideWithValue(firebaseReady)], child: const EnRutaApp()));
}
