import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:enruta/services/live_api.dart';
import 'package:enruta/services/remote_auth_service.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  late HttpServer server;
  late LiveApi api;
  final calls = <(String, String, Object?, Map<String, String?>)>[];
  int status = 200;
  Object reply = {};

  setUp(() async {
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    api = LiveApi(RemoteSession(
        apiBase: 'http://127.0.0.1:${server.port}/api', token: 'tok', companyId: 'c', companyCode: 'ENR-AB12', companyName: 'Acme', userId: 'u', email: 'a@b.mx', fullName: 'A', phone: null, role: 'Repartidor', permissions: const ['deliveries.execute'], pinVersion: 1));
    calls.clear();
    status = 200;
    reply = {};
    server.listen((req) async {
      final bytes = await req.fold<List<int>>([], (a, b) => a..addAll(b));
      final ct = req.headers.contentType?.mimeType;
      calls.add((req.method, req.uri.toString(), ct == 'application/json' && bytes.isNotEmpty ? jsonDecode(utf8.decode(bytes)) : bytes.length, {'auth': req.headers.value('authorization'), 'key': req.headers.value('idempotency-key'), 'ct': ct}));
      req.response
        ..statusCode = status
        ..headers.contentType = ContentType.json
        ..write(jsonEncode(reply));
      await req.response.close();
    });
  });
  tearDown(() => server.close(force: true));

  test('rutas: paradas ordenadas con pedido, visita y estado de cada una', () async {
    reply = [
      {
        'id': 'r1', 'name': 'Ruta Norte', 'status': 'IN_PROGRESS', 'statusLabel': 'En ejecución', 'vehiclePlate': 'ABC-123',
        'stops': [
          {'clientId': 'c2', 'seq': 2, 'name': 'Tienda B', 'address': 'Calle 2', 'lat': 19.6, 'lng': -96.8, 'order': null, 'visit': null, 'balanceCents': 0},
          {'clientId': 'c1', 'seq': 1, 'name': 'Tienda A', 'address': 'Calle 1', 'phone': '228', 'lat': 19.5, 'lng': -96.9, 'balanceCents': 1500,
            'order': {'id': 'o1', 'lines': [{'productId': 'p1', 'name': 'Agua', 'unit': 'pza', 'qty': 5}]},
            'visit': {'id': 'v1', 'status': 'CLOSED', 'deliveryStatus': 'PARTIAL', 'totalCents': 3000, 'paidCents': 1000, 'photos': 0, 'signatures': 1}},
        ],
      }
    ];
    final r = (await api.routes()).single;
    expect([r.name, r.inProgress, r.vehiclePlate, r.doneCount], ['Ruta Norte', true, 'ABC-123', 1]);
    expect(r.stops.map((s) => s.name), ['Tienda A', 'Tienda B']);
    final a = r.stops.first;
    expect([a.state, a.done, a.hasOrder, a.orderId, a.orderLines.single.qty, a.visit!.signatures, a.balanceCents], [LiveStopState.partial, true, true, 'o1', 5, 1, 1500]);
    expect(r.stops.last.state, LiveStopState.pending);
    expect(calls.single.$4['auth'], 'Bearer tok');
  });

  test('operación: llegada, entrega con pedido, cobro, firma y cierre llevan Idempotency-Key y el cuerpo correcto', () async {
    reply = {'id': 'v1'};
    expect(await api.arrive('r1', 'c1', lat: 19.5, lng: -96.9, key: 'key-0001'), 'v1');
    expect(calls.last.$2, '/api/mobile/v1/routes/r1/stops/c1/arrive');
    expect(calls.last.$3, {'lat': 19.5, 'lng': -96.9});
    reply = {'status': 'DELIVERED'};
    await api.delivery('v1', lines: [
      {'productId': 'p1', 'qtyPlanned': 5, 'qtyDelivered': 5}
    ], orderId: 'o1', key: 'key-0002');
    expect(calls.last.$3, {'lines': [{'productId': 'p1', 'qtyPlanned': 5, 'qtyDelivered': 5}], 'orderId': 'o1'});
    await api.payment('v1', method: 'CASH', amountCents: 5000, key: 'key-0003');
    expect(calls.last.$3, {'method': 'CASH', 'amountCents': 5000});
    await api.evidence('v1', kind: 'signature', png: Uint8List.fromList([1, 2, 3]), key: 'key-0004');
    expect([calls.last.$2, calls.last.$3, calls.last.$4['ct']], ['/api/mobile/v1/visits/v1/evidence' 's?kind=signature', 3, 'image/png']);
    await api.closeVisit('v1', key: 'key-0005');
    expect(calls.map((c) => c.$4['key']).toList(), ['key-0001', 'key-0002', 'key-0003', 'key-0004', 'key-0005']);
  });

  test('no entregado: la entrega fallida lleva el motivo de incidencia', () async {
    reply = {'status': 'FAILED'};
    await api.delivery('v2', lines: [
      {'productId': 'p1', 'qtyPlanned': 3, 'qtyDelivered': 0}
    ], incidentReason: 'CLIENT_CLOSED', key: 'k');
    expect((calls.last.$3 as Map)['incidentReason'], 'CLIENT_CLOSED');
  });

  test('corte en vivo: resumen financiero y operativo, e inventario a bordo', () async {
    reply = {
      'route': {'id': 'r1', 'name': 'Ruta Norte', 'status': 'IN_PROGRESS'},
      'summary': {'delivered': 3, 'partial': 1, 'failed': 1, 'skipped': 0, 'totalCents': 90000, 'collectedCents': 70000, 'byMethod': {'CASH': 50000, 'TRANSFER': 20000}},
      'cashCents': 50000, 'otherCents': 20000, 'stops': {'total': 6, 'done': 5, 'pending': 1},
      'load': [{'productId': 'p1', 'product': 'Agua', 'sku': 'AGU', 'loaded': 20, 'sold': 15, 'returned': 0, 'remaining': 5}],
    };
    final s = await api.summary('r1');
    expect([s.delivered, s.partial, s.failed, s.totalCents, s.collectedCents, s.cashCents, s.otherCents, s.stopsPending, s.leftoverUnits, s.completed], [3, 1, 1, 90000, 70000, 50000, 20000, 1, 5, false]);
    expect(s.load.single.remaining, 5);
  });

  test('errores del servidor llevan el código; sesión cerrada se detecta; sin red es RemoteUnavailable', () async {
    status = 422;
    reply = {'error': 'Estás a 300 m del cliente', 'code': 'OUTSIDE_RADIUS', 'distanceM': 300};
    await expectLater(api.arrive('r', 'c', lat: 0, lng: 0, key: 'k'), throwsA(isA<LiveApiException>().having((e) => e.code, 'code', 'OUTSIDE_RADIUS').having((e) => e.extra['distanceM'], 'extra', 300).having((e) => e.sessionEnded, 'ended', isFalse)));
    status = 401;
    reply = {'code': 'SESSION_REVOKED', 'error': 'Tu sesión fue cerrada.'};
    await expectLater(api.routes(), throwsA(isA<LiveApiException>().having((e) => e.sessionEnded, 'ended', isTrue)));
    await server.close(force: true);
    await expectLater(api.routes(), throwsA(isA<RemoteUnavailable>()));
  });

  test('catálogo con precios y promociones, motivos de incidencia y posiciones GPS de la ruta', () async {
    reply = [{'id': 'p1', 'sku': 'AGU', 'name': 'Agua', 'unit': 'pza', 'priceCents': 1000, 'promoCents': 100, 'promotion': {'name': '10% agua'}}];
    final p = (await api.catalog(clientId: 'c1')).single;
    expect([p.priceCents, p.promoCents, p.promotion], [1000, 100, '10% agua']);
    expect(calls.last.$2, '/api/mobile/v1/products?clientId=c1');
    reply = [{'code': 'CLIENT_CLOSED', 'label': 'Cliente cerrado'}];
    expect((await api.incidentReasons()).single.label, 'Cliente cerrado');
    reply = {'ok': true};
    await api.positions('r1', [{'lat': 19.5, 'lng': -96.9, 'recordedAt': '2026-12-03T10:00:00Z'}]);
    expect((calls.last.$3 as Map)['routeId'], 'r1');
  });
}
