import '../core/utils/ids.dart';

/// El backend exige `Idempotency-Key` con `[A-Za-z0-9_-]{8,80}`. Las claves de dominio del teléfono suelen traer `:` o puntos
/// (p. ej. `<intento>:arrive`) y eran rechazadas ("Falta el encabezado Idempotency-Key…"). Esta función es DETERMINISTA
/// (el mismo texto da siempre la misma clave, así un reintento sigue siendo idempotente) y siempre devuelve un valor válido.
final _invalid = RegExp(r'[^A-Za-z0-9_-]');
final _valid = RegExp(r'^[A-Za-z0-9_-]{8,80}$');

String idempotencyHeader([String? raw]) {
  if (raw == null || raw.trim().isEmpty) return newId();
  if (_valid.hasMatch(raw)) return raw;
  var s = raw.trim().replaceAll(_invalid, '-');
  if (s.length > 80) {
    // clave demasiado larga: se conserva el final (lo que distingue la acción) y un hash del texto completo
    s = '${s.substring(0, 40)}-${_hash(raw)}';
  }
  if (s.length < 8) s = 'k-$s-${_hash(raw)}';
  return s.length > 80 ? s.substring(0, 80) : s;
}

/// FNV-1a de 32 bits en hexadecimal (estable entre ejecuciones; no es criptográfico ni lo necesita).
String _hash(String s) {
  var h = 0x811c9dc5;
  for (final c in s.codeUnits) {
    h = ((h ^ c) * 0x01000193) & 0xffffffff;
  }
  return h.toRadixString(16).padLeft(8, '0');
}

bool isWriteMethod(String method) => const {'POST', 'PUT', 'PATCH'}.contains(method.toUpperCase());
