import 'dart:convert';
import 'dart:io';

import 'package:enruta/app/providers.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'support/app_harness.dart';

/// Servidor falso de EnRuta con una ruta de dos paradas (la primera con pedido) y estado en memoria.
class FakeServer {
  late HttpServer server;
  final calls = <String>[];
  final bodies = <String, Object?>{};
  bool started = false, finished = false;
  String visitA = '', visitB = '';
  final visits = <String, Map<String, Object?>>{}; // clientId -> visita
  int delivered = 0, collected = 0;
  String get url => 'http://127.0.0.1:${server.port}';

  Map<String, Object?> stop(String id, int seq, String name, {Map<String, Object?>? order}) => {
        'clientId': id, 'seq': seq, 'name': name, 'address': 'Calle $seq', 'phone': '2281112233', 'lat': 19.53, 'lng': -96.91, 'order': order, 'visit': visits[id], 'balanceCents': 0,
      };

  Map<String, Object?> route() => {
        'id': 'r1', 'name': 'Ruta Norte', 'status': finished ? 'COMPLETED' : (started ? 'IN_PROGRESS' : 'PUBLISHED'), 'statusLabel': finished ? 'Completada' : (started ? 'En ejecución' : 'Publicada'), 'vehiclePlate': 'ABC-123',
        'stops': [
          stop('cA', 1, 'Tienda Don Pepe', order: {'id': 'o1', 'lines': [{'productId': 'p1', 'name': 'Agua 1L', 'unit': 'pza', 'qty': 4}]}),
          stop('cB', 2, 'Abarrotes Lupita'),
        ],
      };

  Future<void> start() async {
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((req) async {
      final text = await utf8.decodeStream(req);
      final path = req.uri.path.replaceFirst('/api', '');
      calls.add('${req.method} $path');
      Object? body = text.isNotEmpty && req.headers.contentType?.mimeType == 'application/json' ? jsonDecode(text) : null;
      bodies['${req.method} $path'] = body;
      Object reply = {};
      var status = 200;
      if (path == '/mobile/v1/auth/login') {
        reply = {
          'ok': true, 'token': 'sess', 'company': {'id': 'c0', 'code': 'ENR-AB12', 'name': 'Acme'},
          'user': {'id': '9f1c2d3e-aaaa-bbbb-cccc-000000000001', 'name': 'Chofer Uno', 'email': 'chofer@acme.mx', 'phone': null, 'role': 'Repartidor', 'permissions': ['deliveries.execute'], 'pinVersion': 1},
        };
      } else if (path == '/mobile/v1/auth/session') {
        reply = {'ok': true, 'user': {'pinVersion': 1}};
      } else if (path == '/v1/sync/pull') {
        reply = {
          'serverTime': 't1', 'full': true, 'products': [], 'clients': [],
          'vehicle': {'id': 'v', 'plate': 'ABC-123', 'brand': 'Nissan', 'model': 'NP300', 'year': 2022, 'kind': 'Camioneta', 'economicNumber': 'E-07', 'capacityKg': 1200, 'capacityM3': 8.5, 'status': 'Activo', 'driver': 'Chofer Uno'},
        };
      } else if (path == '/mobile/v1/routes') {
        reply = [route()];
      } else if (path == '/mobile/v1/products') {
        reply = [{'id': 'p1', 'sku': 'AGU', 'name': 'Agua 1L', 'unit': 'pza', 'priceCents': 1250, 'promoCents': 0, 'promotion': null}];
      } else if (path == '/mobile/v1/incident-reasons') {
        reply = [{'code': 'CLIENT_CLOSED', 'label': 'Cliente cerrado'}, {'code': 'NO_ONE', 'label': 'Nadie atiende'}];
      } else if (path == '/mobile/v1/routes/r1/start') {
        started = true;
      } else if (path.contains('/stops/') && path.endsWith('/arrive')) {
        final cid = path.split('/')[6];
        visits[cid] = {'id': 'visit-$cid', 'status': 'OPEN'};
        reply = visits[cid]!;
        status = 201;
      } else if (path.endsWith('/delivery')) {
        final cid = path.split('/')[4].replaceFirst('visit-', '');
        final b = body as Map;
        final lines = (b['lines'] as List).cast<Map>();
        final qd = lines.fold<int>(0, (a, l) => a + (l['qtyDelivered'] as int));
        final qp = lines.fold<int>(0, (a, l) => a + (l['qtyPlanned'] as int));
        final st = qd == 0 ? 'FAILED' : (qd == qp ? 'DELIVERED' : 'PARTIAL');
        visits[cid] = {...visits[cid]!, 'deliveryStatus': st, 'totalCents': qd * 1250, 'paidCents': 0, 'signatures': 0, 'photos': 0};
        if (qd > 0) delivered += qd;
        reply = {'status': st};
        status = 201;
      } else if (path.endsWith('/payments')) {
        final cid = path.split('/')[4].replaceFirst('visit-', '');
        final cents = (body as Map)['amountCents'] as int;
        collected += cents;
        visits[cid] = {...visits[cid]!, 'paidCents': cents};
        status = 201;
      } else if (path.endsWith('/evidences')) {
        status = 201;
      } else if (path.endsWith('/close')) {
        final cid = path.split('/')[4].replaceFirst('visit-', '');
        visits[cid] = {...visits[cid]!, 'status': 'CLOSED'};
      } else if (path == '/mobile/v1/routes/r1/summary') {
        final done = visits.values.where((v) => v['status'] == 'CLOSED').length;
        final failed = visits.values.where((v) => v['deliveryStatus'] == 'FAILED').length;
        reply = {
          'route': {'id': 'r1', 'name': 'Ruta Norte', 'status': finished ? 'COMPLETED' : 'IN_PROGRESS'},
          'summary': {'delivered': visits.values.where((v) => v['deliveryStatus'] == 'DELIVERED').length, 'partial': 0, 'failed': failed, 'skipped': 0, 'totalCents': delivered * 1250, 'collectedCents': collected},
          'cashCents': collected, 'otherCents': 0, 'stops': {'total': 2, 'done': done, 'pending': 2 - done},
          'load': [{'productId': 'p1', 'product': 'Agua 1L', 'sku': 'AGU', 'loaded': 20, 'sold': delivered, 'returned': 0, 'remaining': 20 - delivered}],
        };
      } else if (path == '/mobile/v1/routes/r1/finish') {
        finished = true;
        reply = {'status': 'COMPLETED', 'summary': {}};
      } else if (path == '/mobile/v1/positions') {
        reply = {'ok': true};
      } else if (path == '/auth/logout') {
        reply = {'ok': true};
      }
      req.response
        ..statusCode = status
        ..headers.contentType = ContentType.json
        ..write(jsonEncode(reply));
      await req.response.close();
    });
  }
}

void main() {
  setUpAll(() => HttpOverrides.global = null);

  testWidgets('Jornada en vivo: vehículo, ruta, entrega con cobro, no entregado con motivo, inventario a bordo y corte enviado al panel', (tester) async {
    tester.view.physicalSize = const Size(900, 3200);
    final api = FakeServer();
    await tester.runAsync(api.start);
    addTearDown(() => api.server.close(force: true));
    final h = await pumpApp(tester, size: const Size(450, 1600));
    h.go('/login');
    await settle(tester);
    await tester.enterText(find.byType(TextField).at(0), 'ENR-AB12');
    await tester.enterText(find.byType(TextField).at(1), 'chofer@acme.mx');
    await tester.enterText(find.byType(TextField).at(2), api.url);
    for (final d in ['4', '8', '2', '7']) {
      await tapText(tester, d);
    }
    await waitFor(tester, () => h.location != '/login');
    expect(h.location, '/permissions');
    await tapText(tester, 'Continuar');
    await waitFor(tester, () => h.location == '/jornada');
    expect(h.location, '/jornada');
    await waitFor(tester, () => find.text('Ruta Norte').evaluate().isNotEmpty);

    // Ruta publicada con sus paradas y pedido; vehículo asignado (descarga de datos).
    expect(find.text('Ruta Norte'), findsWidgets);
    expect(find.textContaining('1. Tienda Don Pepe'), findsOneWidget);
    expect(find.textContaining('Pedido: 4 pza'), findsOneWidget);
    // El pull inicial corre solo al iniciar sesión: el vehículo llega sin tocar nada ni recargar.
    await waitFor(tester, () => find.textContaining('NP300').evaluate().isNotEmpty);
    expect(api.calls.where((c) => c == 'GET /v1/sync/pull').length, 1, reason: 'una descarga inicial tras el login');
    expect(find.textContaining('ABC-123 · Nissan NP300'), findsOneWidget);
    expect(find.textContaining('N.º económico E-07'), findsOneWidget);
    expect(find.textContaining('Capacidad 1200 kg · 8.5 m³'), findsOneWidget);

    // «Actualizar datos» vuelve a descargar y la jornada se refresca sola.
    await tapText(tester, 'Actualizar datos');
    await waitFor(tester, () => api.calls.where((c) => c == 'GET /v1/sync/pull').length == 2);
    expect(api.calls.where((c) => c == 'GET /v1/sync/pull').length, 2);

    // Iniciar ruta.
    await tapText(tester, 'Iniciar ruta');
    await waitFor(tester, () => api.started && find.text('Iniciar ruta').evaluate().isEmpty);
    expect(api.started, isTrue);

    // Primera parada: llegada y entrega completa con cobro en efectivo.
    await tapText(tester, '1. Tienda Don Pepe');
    await waitFor(tester, () => find.text('Registrar llegada').evaluate().isNotEmpty);
    await tapText(tester, 'Registrar llegada');
    await waitFor(tester, () => find.text('Entregado').evaluate().isNotEmpty);
    expect(find.text('Agua 1L'), findsWidgets);
    expect(find.textContaining(r'Total de la entrega: $50.00'), findsOneWidget);
    await tapText(tester, 'Entregado');
    await waitFor(tester, () => h.location == '/jornada');
    expect(api.calls, containsAllInOrder(['POST /mobile/v1/routes/r1/stops/cA/arrive', 'POST /mobile/v1/visits/visit-cA/delivery', 'POST /mobile/v1/visits/visit-cA/payments', 'POST /mobile/v1/visits/visit-cA/close']));
    expect((api.bodies['POST /mobile/v1/visits/visit-cA/delivery'] as Map)['orderId'], 'o1');
    expect((api.bodies['POST /mobile/v1/visits/visit-cA/payments'] as Map)['amountCents'], 5000);

    // Segunda parada: no entregado con motivo de incidencia (visita registrada → entrega fallida).
    await waitFor(tester, () => find.text('Entregado').evaluate().isNotEmpty);
    await tapText(tester, '2. Abarrotes Lupita');
    await waitFor(tester, () => find.text('Registrar llegada').evaluate().isNotEmpty);
    await tapText(tester, 'Registrar llegada');
    await waitFor(tester, () => find.text('No entregado').evaluate().isNotEmpty);
    await tapText(tester, 'No entregado');
    await waitFor(tester, () => find.text('Cliente cerrado').evaluate().isNotEmpty);
    await tapText(tester, 'Cliente cerrado');
    await waitFor(tester, () => h.location == '/jornada');
    expect((api.bodies['POST /mobile/v1/visits/visit-cB/delivery'] as Map)['incidentReason'], 'CLIENT_CLOSED');

    // Inventario a bordo: lo vendido bajó del stock.
    h.go('/jornada/inventario');
    await waitFor(tester, () => find.textContaining('Cargado 20').evaluate().isNotEmpty);
    expect(find.textContaining('Cargado 20 · Vendido 4'), findsOneWidget);
    expect(find.text('16'), findsWidgets);

    // Corte del día: resumen y envío al panel.
    h.go('/jornada/corte');
    await waitFor(tester, () => find.text('Total vendido').evaluate().isNotEmpty);
    expect(find.text(r'$50.00'), findsWidgets);
    expect(find.text('Entregados'), findsOneWidget);
    await tapText(tester, 'Enviar corte al panel');
    await waitFor(tester, () => find.text('Enviar corte').evaluate().isNotEmpty);
    await tapText(tester, 'Enviar corte');
    await waitFor(tester, () => api.finished);
    expect(api.finished, isTrue);
    await waitFor(tester, () => find.textContaining('Corte enviado').evaluate().isNotEmpty);
    expect(find.textContaining('Corte enviado'), findsWidgets);

    // Cerrar sesión limpia la sesión remota (y detiene la comprobación periódica) y avisa al servidor.
    await drive(tester, () => h.container.read(sessionProvider.notifier).logout());
    await settle(tester);
    expect(h.container.read(remoteSessionProvider), isNull);
    await waitFor(tester, () => api.calls.contains('POST /auth/logout'));
    expect(api.calls, contains('POST /auth/logout'));
  });
}
