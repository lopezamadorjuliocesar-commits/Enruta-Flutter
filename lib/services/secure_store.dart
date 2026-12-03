import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../data/db/app_database.dart';

/// Almacenamiento de secretos (token de sesión, perfil remoto): Keystore de Android / Keychain de iOS mediante `flutter_secure_storage`.
/// Si la plataforma no lo ofrece (pruebas, web) cae a `app_settings` para que la app siga funcionando; en un teléfono real se usa el seguro.
class SecureStore {
  SecureStore(this._db, {FlutterSecureStorage? storage}) : _storage = storage ?? const FlutterSecureStorage();
  final AppDatabase _db;
  final FlutterSecureStorage _storage;
  bool _fallback = false;

  String _k(String key) => 'secure.$key';

  Future<String?> read(String key) async {
    if (!_fallback) {
      try {
        return await _storage.read(key: _k(key));
      } on Object {
        _fallback = true;
      }
    }
    return _db.getSetting(_k(key));
  }

  Future<void> write(String key, String value) async {
    if (!_fallback) {
      try {
        await _storage.write(key: _k(key), value: value);
        return;
      } on Object {
        _fallback = true;
      }
    }
    await _db.setSetting(_k(key), value);
  }

  Future<void> delete(String key) async {
    if (!_fallback) {
      try {
        await _storage.delete(key: _k(key));
      } on Object {
        _fallback = true;
      }
    }
    await _db.setSetting(_k(key), null);
  }
}
