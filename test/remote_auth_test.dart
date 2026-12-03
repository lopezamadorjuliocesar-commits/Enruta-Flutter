import 'dart:convert';
import 'dart:io';

import 'package:enruta/data/repositories/remote_account_repository.dart';
import 'package:enruta/services/remote_auth_service.dart';
import 'package:enruta/sync/live_logic.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/test_env.dart';

Map<String, Object?> loginBody({int pinVersion = 3, List<String> perms = const ['deliveries.execute', 'routes.read'], String? phone}) => {
      'ok': true,
      'token': 'sess-token',
      'user': {'id': '9f1c2d3e-aaaa-bbbb-cccc-000000000001', 'name': 'Chofer Uno', 'email': 'chofer@acme.mx', 'phone': phone, 'role': 'Repartidor', 'permissions': perms, 'pinVersion': pinVersion},
      'company': {'id': 'c0mpany-1', 'code': 'ENR-AB12', 'name': 'Acme Distribuciones SA'},
      'firebaseToken': null,
    };

void main() {
  late HttpServer server;
  late String base;
  final calls = <(String, String, Object?, String?)>[];
  int status = 200;
  Object reply = {};

  setUp(() async {
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    base = 'http://127.0.0.1:${server.port}/api';
    calls.clear();
    status = 200;
    reply = {};
    server.listen((req) async {
      final body = await utf8.decodeStream(req);
      calls.add((req.method, req.uri.path, body.isEmpty ? null : jsonDecode(body), req.headers.value('authorization')));
      req.response
        ..statusCode = status
        ..headers.contentType = ContentType.json
        ..write(jsonEncode(reply));
      await req.response.close();
    });
  });
  tearDown(() => server.close(force: true));

  group('RemoteAuthService', () {
    test('login: envía código + correo + PIN y devuelve la sesión del servidor', () async {
      reply = loginBody();
      final s = await const RemoteAuthService().login(base, companyCode: ' enr-ab12 ', email: ' Chofer@Acme.mx ', pin: '4827');
      expect(calls.single.$1, 'POST');
      expect(calls.single.$2, '/api/mobile/v1/auth/login');
      expect(calls.single.$3, {'companyCode': 'enr-ab12', 'email': 'Chofer@Acme.mx', 'pin': '4827'});
      expect([s.token, s.companyCode, s.companyId, s.email, s.role, s.pinVersion], ['sess-token', 'ENR-AB12', 'c0mpany-1', 'chofer@acme.mx', 'Repartidor', 3]);
      expect(s.canDeliver, isTrue);
      expect(s.apiBase, base);
    });

    test('rechazos del servidor (PIN, bloqueo) son RemoteAuthException; sin red es RemoteUnavailable', () async {
      status = 401;
      reply = {'error': 'Código de empresa, correo o PIN incorrectos, o cuenta bloqueada temporalmente.', 'code': 'INVALID_CREDENTIALS'};
      await expectLater(const RemoteAuthService().login(base, companyCode: 'ENR-AB12', email: 'a@b.mx', pin: '0000'),
          throwsA(isA<RemoteAuthException>().having((e) => e.message, 'm', contains('PIN incorrectos')).having((e) => e.sessionEnded, 'ended', isFalse)));
      status = 429;
      await expectLater(const RemoteAuthService().login(base, companyCode: 'ENR-AB12', email: 'a@b.mx', pin: '0000'), throwsA(isA<RemoteAuthException>().having((e) => e.code, 'c', 'RATE_LIMITED')));
      await server.close(force: true);
      await expectLater(const RemoteAuthService().login(base, companyCode: 'ENR-AB12', email: 'a@b.mx', pin: '0000'), throwsA(isA<RemoteUnavailable>()));
    });

    test('check: vigente, cerrada por el administrador (SESSION_REVOKED / USER_INACTIVE) o PIN distinto', () async {
      reply = loginBody();
      final s = await const RemoteAuthService().login(base, companyCode: 'ENR-AB12', email: 'chofer@acme.mx', pin: '4827');
      calls.clear();
      reply = {'ok': true, 'user': {'pinVersion': 3}};
      await const RemoteAuthService().check(s);
      expect(calls.single.$2, '/api/mobile/v1/auth/session');
      expect(calls.single.$4, 'Bearer sess-token');
      status = 401;
      reply = {'code': 'SESSION_REVOKED', 'error': 'Tu sesión fue cerrada.'};
      await expectLater(const RemoteAuthService().check(s), throwsA(isA<RemoteAuthException>().having((e) => e.sessionEnded, 'ended', isTrue)));
      reply = {'code': 'USER_INACTIVE'};
      await expectLater(const RemoteAuthService().check(s), throwsA(isA<RemoteAuthException>().having((e) => e.sessionEnded, 'ended', isTrue)));
      status = 200;
      reply = {'ok': true, 'user': {'pinVersion': 4}};
      await expectLater(const RemoteAuthService().check(s), throwsA(isA<RemoteAuthException>().having((e) => e.sessionEnded, 'ended', isTrue)));
    });

    test('Custom Token de Firebase del usuario y cierre de sesión', () async {
      reply = loginBody();
      final s = await const RemoteAuthService().login(base, companyCode: 'ENR-AB12', email: 'chofer@acme.mx', pin: '4827');
      reply = {'enabled': true, 'token': 'ct-usuario'};
      expect(await const RemoteAuthService().firebaseToken(s), 'ct-usuario');
      reply = {'enabled': false};
      expect(await const RemoteAuthService().firebaseToken(s), isNull);
      await const RemoteAuthService().logout(s);
      expect(calls.last.$2, '/api/auth/logout');
    });

    test('RemoteSession se serializa sin el token de Firebase y se restaura', () async {
      reply = loginBody();
      final s = await const RemoteAuthService().login(base, companyCode: 'ENR-AB12', email: 'chofer@acme.mx', pin: '4827');
      final back = RemoteSession.tryFromJson(jsonDecode(jsonEncode(s.toJson())));
      expect([back!.token, back.companyCode, back.userId, back.pinVersion, back.permissions], [s.token, s.companyCode, s.userId, 3, s.permissions]);
      expect(RemoteSession.tryFromJson({'x': 1}), isNull);
      expect(RemoteSession.tryFromJson('no'), isNull);
    });
  });

  group('RemoteAccountRepository', () {
    test('refleja empresa y usuario del servidor en SQLite y permite el acceso local con ese correo y PIN', () async {
      reply = loginBody(phone: '2281112233');
      final s = await const RemoteAuthService().login(base, companyCode: 'ENR-AB12', email: 'chofer@acme.mx', pin: '4827');
      final env = await TestEnv.create();
      try {
        final repo = RemoteAccountRepository(env.db, testHasher);
        expect(await repo.hasSyncedAccount('ENR-AB12', 'chofer@acme.mx'), isFalse);
        await repo.upsert(s, '4827');
        await repo.upsert(s, '4827'); // idempotente
        expect(await repo.hasSyncedAccount('enr-ab12', 'CHOFER@acme.mx'), isTrue);
        final company = await env.auth.companyByCode('ENR-AB12');
        expect([company!.id, company.name, company.initials, company.isDemo], ['c0mpany-1', 'Acme Distribuciones SA', 'AD', false]);
        final user = await env.auth.login('ENR-AB12', 'chofer@acme.mx', '4827');
        expect([user.id, user.fullName, user.role.name, user.status.name], [s.userId, 'Chofer Uno', 'driver', 'approved']);
        // El administrador cambió el PIN: la siguiente sesión remota lo actualiza y el viejo deja de servir.
        await repo.upsert(s, '9035');
        await expectLater(env.auth.login('ENR-AB12', 'chofer@acme.mx', '4827'), throwsA(anything));
        expect((await env.auth.login('ENR-AB12', 'chofer@acme.mx', '9035')).id, s.userId);
        // Las cuentas de demostración no cuentan como «ya sincronizadas».
        expect(await repo.hasSyncedAccount('DEMO', 'chofer'), isFalse);
      } finally {
        await env.dispose();
      }
    });

    test('rol local: quien ejecuta entregas es conductor; administración se rechaza en el móvil; iniciales y teléfono ausente', () async {
      reply = loginBody(perms: const ['users.manage'], phone: null);
      final s = await const RemoteAuthService().login(base, companyCode: 'ENR-AB12', email: 'chofer@acme.mx', pin: '4827');
      expect(RemoteAccountRepository.localRole(s), 'supervisor');
      expect(RemoteAccountRepository.initialsOf('Acme'), 'AC');
      expect(RemoteAccountRepository.initialsOf(''), 'EN');
      final env = await TestEnv.create();
      try {
        await RemoteAccountRepository(env.db, testHasher).upsert(s, '4827');
        await expectLater(env.auth.login('ENR-AB12', 'chofer@acme.mx', '4827'), throwsA(isA<Object>().having((e) => e.toString(), 'm', contains('panel web'))));
        final row = await env.db.db.query('users', where: 'id = ?', whereArgs: [s.userId]);
        expect(row.single['phone'], startsWith('srv-'));
      } finally {
        await env.dispose();
      }
    });
  });

  group('señales en tiempo real del usuario', () {
    test('desactivado o PIN distinto → cerrar; datosVersion nuevo → descargar; si no, nada', () {
      expect(signalFromUserDoc({'activo': false, 'pinVersion': 3}, pinVersion: 3, lastSeenVersion: null), LiveSignal.revoked);
      expect(signalFromUserDoc({'activo': true, 'pinVersion': 4}, pinVersion: 3, lastSeenVersion: null), LiveSignal.revoked);
      expect(signalFromUserDoc({'activo': true, 'pinVersion': 3, 'datosVersion': 'v2'}, pinVersion: 3, lastSeenVersion: 'v1'), LiveSignal.pull);
      expect(signalFromUserDoc({'activo': true, 'pinVersion': 3, 'datosVersion': 'v1'}, pinVersion: 3, lastSeenVersion: 'v1'), LiveSignal.none);
      expect(signalFromUserDoc({'activo': true, 'pinVersion': 3}, pinVersion: 3, lastSeenVersion: null), LiveSignal.none);
      expect(signalFromUserDoc(null, pinVersion: 3, lastSeenVersion: null), LiveSignal.none);
    });
  });
}
