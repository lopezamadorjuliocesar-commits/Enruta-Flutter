import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:enruta/app/providers.dart';
import 'package:enruta/services/connection_probe.dart';
import 'package:enruta/services/firebase_live_service.dart';
import 'package:enruta/services/net_error.dart';
import 'package:enruta/services/server_pull_service.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'support/app_harness.dart';

void main() {
  setUpAll(() => HttpOverrides.global = null);

  group('mensajes de red con el motivo exacto', () {
    test('DNS, conexión rechazada, tiempo agotado y HTTPS se distinguen y nombran al servidor', () {
      final u = Uri.parse('https://abc.trycloudflare.com/api');
      expect(describeNetworkError(const SocketException('x', osError: OSError('Failed host lookup: abc.trycloudflare.com', 7)), u), allOf(contains('No se encontró el servidor abc.trycloudflare.com'), contains('túnel temporal')));
      expect(describeNetworkError(const SocketException('x', osError: OSError('Connection refused', 111)), Uri.parse('http://x.mx:3000')), contains('rechazó la conexión'));
      expect(describeNetworkError(const SocketException('x', osError: OSError('Network is unreachable', 101)), u), contains('sin salida a Internet'.replaceFirst('sin', 'no tiene')));
      expect(describeNetworkError(TimeoutException('t'), u), contains('no respondió a tiempo'));
      expect(describeNetworkError(const HandshakeException('bad cert'), u), contains('HTTPS'));
    });

    test('respuestas HTTP: 404 no es el backend, 530/502 es túnel caído, 500 es fallo del servidor; el mensaje del servidor manda', () {
      expect(describeHttpStatus(404, 'h'), contains('no es el backend de EnRuta'));
      expect(describeHttpStatus(530, 'h'), contains('túnel'));
      expect(describeHttpStatus(500, 'h'), contains('falló (HTTP 500)'));
      expect(describeHttpStatus(422, 'h', serverMessage: 'Dato inválido'), 'Dato inválido');
    });
  });

  group('ConnectionProbe', () {
    late HttpServer server;
    int status = 200;
    Object body = {};
    final paths = <String>[];
    setUp(() async {
      server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      paths.clear();
      status = 200;
      server.listen((req) async {
        paths.add(req.uri.path);
        req.response
          ..statusCode = status
          ..headers.contentType = ContentType.json
          ..write(body is String ? body : jsonEncode(body));
        await req.response.close();
      });
    });
    tearDown(() => server.close(force: true));
    String url() => 'http://127.0.0.1:${server.port}';
    const probe = ConnectionProbe(allowInsecureHttp: true);

    test('backend de EnRuta: /api/v1/health responde ok y avisa si no tiene Firebase', () async {
      body = {'ok': true, 'firebase': {'enabled': false}};
      final r = await probe.probe('${url()}/api'); // acepta la URL con /api
      expect(r.ok, isTrue);
      expect(paths, ['/api/v1/health']);
      expect(r.firebaseEnabled, isFalse);
      expect(r.message, contains('NO tiene Firebase activo'));
      body = {'ok': true, 'firebase': {'enabled': true, 'projectId': 'enruta-app-f9773'}};
      final ok = await probe.probe(url());
      expect([ok.ok, ok.firebaseEnabled, ok.firebaseProject], [true, true, 'enruta-app-f9773']);
    });

    test('backend anterior sin /v1/health: cae a /api/health; otra web → mensaje claro; túnel caído → mensaje de túnel', () async {
      var first = true;
      server.close(force: true);
      server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      server.listen((req) async {
        paths.add(req.uri.path);
        final legacy = req.uri.path == '/api/health';
        req.response
          ..statusCode = legacy ? 200 : 404
          ..headers.contentType = ContentType.json
          ..write(jsonEncode(legacy ? {'ok': true} : {}));
        await req.response.close();
      });
      expect((await probe.probe(url())).ok, isTrue);
      expect(paths, ['/api/v1/health', '/api/health']);
      server.close(force: true);
      server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      server.listen((req) async {
        req.response
          ..statusCode = 200
          ..headers.contentType = ContentType.html
          ..write('<html>otra cosa</html>');
        await req.response.close();
      });
      expect((await probe.probe(url())).message, contains('no es el backend de EnRuta'));
      expect(first, isTrue);
      server.close(force: true);
      server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      server.listen((req) async {
        req.response.statusCode = 530;
        await req.response.close();
      });
      expect((await probe.probe(url())).message, contains('túnel'));
    });

    test('puerto cerrado, URL inválida o sin https en producción', () async {
      final closed = server.port;
      await server.close(force: true);
      expect((await probe.probe('http://127.0.0.1:$closed')).message, contains('rechazó la conexión'));
      expect((await probe.probe('no es una url')).ok, isFalse);
      expect((await const ConnectionProbe().probe('http://api.ejemplo.com')).message, contains('https://'));
    });
  });

  group('ServerPullService: 200 / 401 / 500 y fallos de red con motivo', () {
    test('500 con página de error de túnel y servidor caído no se reportan como «sin conexión» genérico', () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      server.listen((req) async {
        req.response
          ..statusCode = 500
          ..write('boom');
        await req.response.close();
      });
      final base = 'http://127.0.0.1:${server.port}/api';
      await expectLater(const ServerPullService().pull(base, 't'), throwsA(isA<PullFailure>().having((e) => e.message, 'm', contains('falló (HTTP 500)'))));
      await server.close(force: true);
      await expectLater(const ServerPullService().pull(base, 't'), throwsA(isA<PullFailure>().having((e) => e.message, 'm', contains('rechazó la conexión'))));
      await expectLater(const ServerPullService().pull('http://no-existe.invalid/api', 't'), throwsA(isA<PullFailure>().having((e) => e.message, 'm', contains('No se encontró el servidor no-existe.invalid'))));
    });
  });

  group('Firebase: motivo exacto', () {
    test('errores de Auth y Firestore traducidos a causa y acción', () {
      expect(describeFirebaseError(FirebaseException(plugin: 'cloud_firestore', code: 'permission-denied'), path: 'empresas/c1/usuarios/u1'), allOf(contains('permission-denied'), contains('empresas/c1/usuarios/u1'), contains('firestore.rules')));
      expect(describeFirebaseError(FirebaseException(plugin: 'cloud_firestore', code: 'unavailable')), contains('Internet'));
      expect(const FirebaseInitResult.failed('x', hint: 'h').ok, isFalse);
      expect(const FirebaseInitResult.ok().ok, isTrue);
    });
  });

  testWidgets('Sincronización muestra el motivo exacto de Firebase (no un «Inactivo» genérico), el servidor actual y permite probarlo/cambiarlo', (tester) async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    var probes = 0;
    server.listen((req) async {
      await utf8.decodeStream(req);
      Object reply = {};
      final path = req.uri.path.replaceFirst('/api', '');
      if (path == '/mobile/v1/auth/login') {
        reply = {
          'ok': true, 'token': 't', 'company': {'id': 'c0', 'code': 'ENR-AB12', 'name': 'Acme'},
          'user': {'id': '9f1c2d3e-aaaa-bbbb-cccc-000000000001', 'name': 'Chofer', 'email': 'chofer@acme.mx', 'phone': null, 'role': 'Repartidor', 'permissions': ['deliveries.execute'], 'pinVersion': 1},
        };
      } else if (path == '/v1/health') {
        probes++;
        reply = {'ok': true, 'firebase': {'enabled': true, 'projectId': 'enruta-app-f9773'}};
      } else if (path == '/v1/sync/pull') {
        reply = {'serverTime': 't', 'full': true, 'products': [], 'clients': []};
      } else if (path == '/mobile/v1/routes') {
        reply = [];
      }
      req.response
        ..headers.contentType = ContentType.json
        ..write(jsonEncode(reply));
      await req.response.close();
    });
    addTearDown(() => server.close(force: true));
    final url = 'http://127.0.0.1:${server.port}';
    tester.view.physicalSize = const Size(900, 3200);
    final h = await pumpApp(tester, size: const Size(450, 1600));
    h.go('/login');
    await settle(tester);
    await tester.enterText(find.byType(TextField).at(0), 'ENR-AB12');
    await tester.enterText(find.byType(TextField).at(1), 'chofer@acme.mx');
    await tester.enterText(find.byType(TextField).at(2), url);
    await tester.ensureVisible(find.text('Probar conexión'));
    await tester.pump(const Duration(milliseconds: 200));
    await tester.tap(find.text('Probar conexión'));
    await tester.pump(const Duration(milliseconds: 200));
    await waitFor(tester, () => find.textContaining('Conexión correcta').evaluate().isNotEmpty);
    expect(probes, 1);
    for (final d in ['4', '8', '2', '7']) {
      await tapText(tester, d);
    }
    await waitFor(tester, () => h.location != '/login');
    h.go('/sync');
    await settle(tester);
    await waitFor(tester, () => find.textContaining('Firebase no se inicializó').evaluate().isNotEmpty);
    // el estado NO es un «Inactivo» genérico: dice qué pasó y cómo reintentar
    expect(find.text('Error'), findsWidgets);
    expect(find.textContaining('Firebase no se inicializó en esta ejecución'), findsWidgets);
    expect(find.textContaining('Toca para reintentar'), findsOneWidget);
    expect(find.text('Inactivo'), findsNothing);
    // el servidor actual se ve y se puede cambiar/probar
    expect(find.textContaining(url), findsWidgets);
    await tapText(tester, 'Servidor');
    await waitFor(tester, () => find.text('Servidor de EnRuta').evaluate().isNotEmpty);
    await tapText(tester, 'Probar');
    await waitFor(tester, () => find.textContaining('Conexión correcta').evaluate().isNotEmpty);
    expect(probes, 2);
    await tapText(tester, 'Guardar');
    await waitFor(tester, () => find.text('Servidor de EnRuta').evaluate().isEmpty);
    expect(h.container.read(apiBaseProvider), '$url/api');
    await drive(tester, () => h.container.read(sessionProvider.notifier).logout());
    await waitFor(tester, () => h.container.read(sessionProvider).signedIn == false);
    await tester.pump(const Duration(seconds: 25)); // vence el temporizador de red del cierre de sesión remoto
    await settle(tester);
  });
}
