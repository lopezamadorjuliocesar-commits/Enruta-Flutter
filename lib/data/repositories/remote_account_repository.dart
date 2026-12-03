import 'package:sqflite/sqflite.dart';

import '../../services/pin_hasher.dart';
import '../../services/remote_auth_service.dart';
import '../db/app_database.dart';

/// Refleja en SQLite la cuenta autenticada por el servidor (empresa y usuario con los ids del servidor) para que el resto de la app
/// —que trabaja offline con sus tablas locales— use la misma sesión. El PIN se guarda solo como hash local (acceso sin Internet).
class RemoteAccountRepository {
  RemoteAccountRepository(this._d, this._hasher);
  final AppDatabase _d;
  final PinHasher _hasher;

  static String initialsOf(String name) {
    final words = name.trim().split(RegExp(r'\s+')).where((w) => w.isNotEmpty).toList();
    if (words.isEmpty) return 'EN';
    return (words.length == 1 ? words.first.substring(0, words.first.length.clamp(1, 2)) : '${words[0][0]}${words[1][0]}').toUpperCase();
  }

  /// Rol local: quien puede ejecutar entregas es conductor; el resto (administración) usa el panel web y la app lo rechaza al entrar.
  static String localRole(RemoteSession s) => s.canDeliver ? 'driver' : 'supervisor';

  Future<void> upsert(RemoteSession s, String pin) async {
    final pinHash = await _hasher.hash(pin);
    final now = _d.nowMs();
    await _d.tx((t) async {
      final c = await t.update('companies', {'code': s.companyCode, 'name': s.companyName.isEmpty ? s.companyCode : s.companyName, 'initials': initialsOf(s.companyName.isEmpty ? s.companyCode : s.companyName)}, where: 'id = ?', whereArgs: [s.companyId]);
      if (c == 0) {
        await t.insert('companies', {'id': s.companyId, 'code': s.companyCode, 'name': s.companyName.isEmpty ? s.companyCode : s.companyName, 'initials': initialsOf(s.companyName.isEmpty ? s.companyCode : s.companyName), 'cash_tolerance_cents': 0, 'is_demo': 0, 'created_at': now});
      }
      final username = s.email.toLowerCase();
      final phone = (s.phone != null && s.phone!.trim().isNotEmpty) ? s.phone!.trim() : 'srv-${s.userId.substring(0, 8)}';
      final values = {'username': username, 'full_name': s.fullName, 'email': username, 'role': localRole(s), 'pin_hash': pinHash, 'status': 'approved', 'failed_attempts': 0, 'locked_until': null};
      final u = await t.update('users', values, where: 'id = ?', whereArgs: [s.userId]);
      if (u == 0) {
        try {
          await t.insert('users', {'id': s.userId, 'company_id': s.companyId, 'phone': phone, 'is_demo': 0, 'created_at': now, ...values});
        } on DatabaseException {
          // Teléfono repetido en esa empresa: se usa el marcador del servidor.
          await t.insert('users', {'id': s.userId, 'company_id': s.companyId, 'phone': 'srv-${s.userId.substring(0, 8)}', 'is_demo': 0, 'created_at': now, ...values});
        }
      }
    });
  }

  /// ¿Hay una cuenta del servidor ya sincronizada con ese correo en esa empresa? (acceso sin Internet).
  Future<bool> hasSyncedAccount(String companyCode, String email) async {
    final r = await _d.db.rawQuery(
        'SELECT 1 FROM users u JOIN companies c ON c.id = u.company_id WHERE c.code = ? COLLATE NOCASE AND u.email = ? COLLATE NOCASE AND u.is_demo = 0 AND c.is_demo = 0 LIMIT 1',
        [companyCode.trim(), email.trim()]);
    return r.isNotEmpty;
  }
}
