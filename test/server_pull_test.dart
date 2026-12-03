import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:enruta/data/repositories/pull_repository.dart';
import 'package:enruta/services/server_pull_service.dart';
import 'package:enruta/sync/sync_transport.dart';

import 'support/test_env.dart';

void main() {
  group('ServerPullService', () {
    late HttpServer server;
    late String base;
    String? auth, since;
    int status = 200;
    Object body = {};

    setUp(() async {
      server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      base = 'http://127.0.0.1:${server.port}/api';
      status = 200;
      server.listen((req) async {
        auth = req.headers.value('authorization');
        since = req.uri.queryParameters['since'];
        req.response
          ..statusCode = status
          ..headers.contentType = ContentType.json
          ..write(jsonEncode(body));
        await req.response.close();
      });
    });
    tearDown(() => server.close(force: true));

    test('descarga con la credencial del dispositivo y el cursor', () async {
      body = {
        'serverTime': '2026-12-03T10:00:00.000Z',
        'full': false,
        'products': [{'id': 'p1', 'sku': 'AG-1', 'name': 'Agua', 'category': 'Bebidas', 'presentation': 'L', 'priceCents': 1250, 'active': true}],
        'clients': [{'id': 'c1', 'code': null, 'name': 'Tienda', 'phone': '228', 'active': true}],
      };
      final r = await const ServerPullService().pull(base, 'tok', since: '2026-12-01T00:00:00.000Z');
      expect(auth, 'Bearer tok');
      expect(since, '2026-12-01T00:00:00.000Z');
      expect(r.products.single.priceCents, 1250);
      expect(r.clients.single.code, isNull);
      expect(r.full, isFalse);
    });

    test('credencial revocada → DeviceRevokedException', () async {
      status = 401;
      body = {'code': 'DEVICE_REVOKED'};
      await expectLater(const ServerPullService().pull(base, 'tok'), throwsA(isA<DeviceRevokedException>().having((e) => e.message, 'm', contains('desvinculó'))));
    });

    test('sin servidor → PullFailure', () async {
      await server.close(force: true);
      await expectLater(const ServerPullService().pull(base, 'tok'), throwsA(isA<PullFailure>()));
    });

    test('la cola de sincronización avisa y se corta si el panel revoca el dispositivo (401 DEVICE_REVOKED)', () async {
      status = 401;
      body = {'code': 'DEVICE_REVOKED'};
      var revoked = 0;
      final t = HttpSyncTransport(base, tokenProvider: () async => 'tok', onDeviceRevoked: () async => revoked++);
      final res = await t.push(OutboxOperation(id: '1', entity: 'delivery', type: 'delivery.confirm', payload: const {}, idempotencyKey: 'k', createdAt: DateTime.utc(2026)));
      expect(res.outcome, PushOutcome.retry);
      expect(res.message, contains('desvinculó'));
      expect(revoked, 1);
    });
  });

  group('PullRepository', () {
    test('escribe productos y clientes con ids del servidor, es idempotente y guarda el cursor', () async {
      final h = await TestEnv.create();
      try {
        final repo = PullRepository(h.db);
        const r = PullResult(serverTime: 't1', full: true, products: [
          PulledProduct(id: 'sp1', sku: 'SRV-SKU-1', name: 'Agua 1L', category: 'Bebidas', presentation: 'Botella', priceCents: 1250, active: true),
        ], clients: [
          PulledClient(id: '12345678-aaaa', code: null, name: 'Tienda Don Pepe', phone: '2281', active: true),
          PulledClient(id: 'baja-0000', code: 'X', name: 'Baja', phone: '', active: false),
        ]);
        final a = await repo.apply(demoCompanyId, r);
        expect([a.products, a.clients, a.skipped], [1, 1, 0]);
        await repo.apply(demoCompanyId, r); // idempotente
        final p = await h.db.db.query('products', where: 'id = ?', whereArgs: ['sp1']);
        expect(p.single['price_cents'], 1250);
        expect(p.single['ean'], 'SRV-SRV-SKU-1');
        final c = await h.db.db.query('customers', where: 'id = ?', whereArgs: ['12345678-aaaa']);
        expect(c.single['code'], 'SRV-12345678');
        expect(await h.db.db.query('customers', where: 'id = ?', whereArgs: ['baja-0000']), isEmpty);
        expect(await repo.cursor(), 't1');
        // Cambio de precio en el servidor → se actualiza la misma fila.
        await repo.apply(demoCompanyId, const PullResult(serverTime: 't2', full: false, products: [PulledProduct(id: 'sp1', sku: 'SRV-SKU-1', name: 'Agua 1L', category: 'Bebidas', presentation: 'Botella', priceCents: 1400, active: true)], clients: []));
        expect((await h.db.db.query('products', where: 'id = ?', whereArgs: ['sp1'])).single['price_cents'], 1400);
        expect(await repo.cursor(), 't2');
      } finally {
        await h.dispose();
      }
    });
  });
}
