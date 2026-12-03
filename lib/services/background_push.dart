import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';

import '../data/db/app_database.dart';
import '../data/repositories/pull_repository.dart';
import '../sync/live_logic.dart';
import 'server_pull_service.dart';

/// Mensaje FCM de datos con la app cerrada o en segundo plano: solo DESCARGA (`pull`) con la credencial y la empresa guardadas en el
/// equipo; nunca abre pantallas. Corre en un isolate aparte, por eso abre su propia conexión a SQLite.
@pragma('vm:entry-point')
Future<void> enrutaBackgroundMessage(RemoteMessage message) async {
  if (!isPullMessage(message.data.cast<String, Object?>())) return;
  AppDatabase? db;
  try {
    await Firebase.initializeApp();
    db = await AppDatabase.open();
    final base = await db.getSetting('remote.api_base');
    final token = await db.getSetting('remote.device_token');
    final company = await db.getSetting('remote.company_id');
    if (base == null || token == null || company == null) return;
    final repo = PullRepository(db);
    final result = await const ServerPullService().pull(base, token, since: await repo.cursor());
    await repo.apply(company, result);
  } on Object {
    // Sin red o revocado: la descarga se reintenta al abrir la app.
  } finally {
    await db?.close();
  }
}
