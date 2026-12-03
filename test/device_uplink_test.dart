import 'dart:convert';
import 'dart:io';

import 'package:enruta/services/device_api.dart';
import 'package:enruta/services/device_link_service.dart';
import 'package:enruta/services/position_uplink.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  late HttpServer server;
  late RemoteEndpoint endpoint;
  final received = <(String, String, Object?, String?)>[];
  int status = 200;
  Object reply = {};

  setUp(() async {
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    endpoint = RemoteEndpoint(baseUrl: 'http://127.0.0.1:${server.port}/api', deviceToken: 'dev-tok');
    received.clear();
    status = 200;
    reply = {};
    server.listen((req) async {
      final body = await utf8.decodeStream(req);
      received.add((req.method, req.uri.path, body.isEmpty ? null : jsonDecode(body), req.headers.value('authorization')));
      req.response
        ..statusCode = status
        ..headers.contentType = ContentType.json
        ..write(jsonEncode(reply));
      await req.response.close();
    });
  });
  tearDown(() => server.close(force: true));

  PositionSample pos(int sec, {double lat = 19.5}) => PositionSample(lat: lat, lng: -96.9, accuracy: 9, recordedAt: DateTime.utc(2026, 12, 3, 12, 0, sec));

  group('DeviceApi', () {
    test('token de Firebase del teléfono; sin Firebase en el backend → null', () async {
      reply = {'enabled': true, 'token': 'ct', 'companyId': 'c1', 'deviceId': 'd1'};
      final s = await const DeviceApi().firebaseSession(endpoint);
      expect([s!.token, s.companyId, s.deviceId], ['ct', 'c1', 'd1']);
      expect(received.single.$2, '/api/v1/sync/firebase-token');
      expect(received.single.$4, 'Bearer dev-tok');
      reply = {'enabled': false};
      expect(await const DeviceApi().firebaseSession(endpoint), isNull);
    });

    test('registra el token FCM y distingue revocación de fallo temporal', () async {
      expect(await const DeviceApi().putFcmToken(endpoint, 'fcm-1'), DeviceApiStatus.ok);
      expect(received.single.$1, 'PUT');
      expect(received.single.$3, {'token': 'fcm-1'});
      status = 401;
      reply = {'code': 'DEVICE_REVOKED'};
      expect(await const DeviceApi().putFcmToken(endpoint, 'x'), DeviceApiStatus.revoked);
      status = 500;
      reply = {};
      expect(await const DeviceApi().putFcmToken(endpoint, 'x'), DeviceApiStatus.retry);
      await server.close(force: true);
      expect(await const DeviceApi().putFcmToken(endpoint, 'x'), DeviceApiStatus.retry);
    });
  });

  group('PositionUplink', () {
    test('sin vincular no envía nada', () async {
      final u = PositionUplink(endpoint: () => null, onRevoked: () async {});
      expect(await u.push(pos(1)), isFalse);
      expect(received, isEmpty);
    });

    test('envía a la API pública como máximo cada 15 s y agrupa las intermedias', () async {
      var t = DateTime.utc(2026, 12, 3, 12);
      final u = PositionUplink(endpoint: () => endpoint, onRevoked: () async {}, now: () => t);
      expect(await u.push(pos(1)), isTrue);
      expect((received.single.$3! as Map)['positions'], hasLength(1));
      t = t.add(const Duration(seconds: 5));
      expect(await u.push(pos(6)), isFalse); // dentro del intervalo: se acumula
      t = t.add(const Duration(seconds: 5));
      expect(await u.push(pos(11)), isFalse);
      expect(u.pending, 2);
      t = t.add(const Duration(seconds: 10));
      expect(await u.push(pos(21)), isTrue);
      expect(((received.last.$3! as Map)['positions'] as List), hasLength(3));
      expect(u.pending, 0);
    });

    test('un fallo temporal conserva las posiciones y las reenvía con la siguiente', () async {
      var t = DateTime.utc(2026, 12, 3, 12);
      final u = PositionUplink(endpoint: () => endpoint, onRevoked: () async {}, now: () => t);
      status = 503;
      expect(await u.push(pos(1)), isFalse);
      expect(u.pending, 1);
      status = 200;
      t = t.add(const Duration(seconds: 20));
      expect(await u.push(pos(21)), isTrue);
      expect(((received.last.$3! as Map)['positions'] as List), hasLength(2));
    });

    test('si el panel revocó el dispositivo, avisa y descarta el buffer', () async {
      var revoked = 0;
      final u = PositionUplink(endpoint: () => endpoint, onRevoked: () async => revoked++);
      status = 401;
      reply = {'code': 'DEVICE_REVOKED'};
      expect(await u.push(pos(1)), isFalse);
      expect(revoked, 1);
      expect(u.pending, 0);
    });
  });
}
