import 'package:enruta/core/config/app_config.dart';
import 'package:enruta/services/idempotency.dart';
import 'package:flutter_test/flutter_test.dart';

final _valid = RegExp(r'^[A-Za-z0-9_-]{8,80}$');

void main() {
  group('Idempotency-Key', () {
    test('las claves de dominio con «:» o «.» se normalizan a [A-Za-z0-9_-]{8,80} de forma determinista', () {
      for (final raw in ['3f2c1a:arrive', 'abc:arrive-far', 'x:close', 'a.b.c:payment:99', '  espacios y ñ ', 'ÁÉÍ', 'k', 'a' * 200]) {
        final k = idempotencyHeader(raw);
        expect(_valid.hasMatch(k), isTrue, reason: '«$raw» → «$k»');
        expect(idempotencyHeader(raw), k, reason: 'un reintento debe repetir la misma clave');
      }
      expect(idempotencyHeader('1:arrive'), isNot(idempotencyHeader('1:skip')));
      expect(idempotencyHeader('a' * 200), isNot(idempotencyHeader('${'a' * 199}b')), reason: 'las claves largas distintas no colisionan');
    });
    test('una clave ya válida se conserva y sin clave se genera un UUID válido distinto cada vez', () {
      expect(idempotencyHeader('3f2c1a99-0000-4000-8000-abcdefabcdef'), '3f2c1a99-0000-4000-8000-abcdefabcdef');
      final a = idempotencyHeader(), b = idempotencyHeader();
      expect(_valid.hasMatch(a), isTrue);
      expect(a, isNot(b));
    });
    test('solo POST/PUT/PATCH son escrituras', () {
      expect([for (final m in ['GET', 'post', 'PUT', 'PATCH', 'DELETE', 'HEAD']) isWriteMethod(m)], [false, true, true, true, false, false]);
    });
  });

  test('Mapbox: el token público viene configurado de fábrica (el mapa ya no dice «no configurado»)', () {
    expect(AppConfig.hasMapbox, isTrue);
    expect(AppConfig.mapboxToken.startsWith('pk.'), isTrue);
  });
}
