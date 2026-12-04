import 'dart:convert';
import 'dart:io';

import 'package:enruta/app/providers.dart';
import 'package:enruta/sync/pull_controller.dart';
import 'package:enruta/sync/remote_session_guard.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'support/app_harness.dart';

/// Servidor falso de EnRuta (API pública): login por código de empresa + correo + PIN, sesión y descarga.
class FakeApi {
  late HttpServer server;
  String pin = '4827';
  bool sessionRevoked = false;
  int pulls = 0;
  String? lastPullAuth;
  String get url => 'http://127.0.0.1:${server.port}';

  Future<void> start() async {
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((req) async {
      final body = await utf8.decodeStream(req);
      Object reply = {};
      var status = 200;
      final path = req.uri.path;
      if (path == '/api/mobile/v1/auth/login') {
        final b = jsonDecode(body) as Map<String, Object?>;
        if ((b['companyCode'] as String).toUpperCase() == 'ENR-AB12' && (b['email'] as String).toLowerCase() == 'chofer@acme.mx' && b['pin'] == pin) {
          reply = {
            'ok': true,
            'token': 'sess-token',
            'user': {'id': '9f1c2d3e-aaaa-bbbb-cccc-000000000001', 'name': 'Chofer Uno', 'email': 'chofer@acme.mx', 'phone': null, 'role': 'Repartidor', 'permissions': ['deliveries.execute'], 'pinVersion': 1},
            'company': {'id': 'c0mpany-1', 'code': 'ENR-AB12', 'name': 'Acme Distribuciones SA'},
          };
        } else {
          status = 401;
          reply = {'code': 'INVALID_CREDENTIALS', 'error': 'Código de empresa, correo o PIN incorrectos, o cuenta bloqueada temporalmente.'};
        }
      } else if (path == '/api/mobile/v1/auth/session') {
        if (sessionRevoked) {
          status = 401;
          reply = {'code': 'SESSION_REVOKED', 'error': 'Tu sesión fue cerrada.'};
        } else {
          reply = {'ok': true, 'user': {'pinVersion': 1}};
        }
      } else if (path == '/api/v1/sync/pull') {
        pulls++;
        lastPullAuth = req.headers.value('authorization');
        reply = {
          'serverTime': '2026-12-03T10:00:00.000Z',
          'full': true,
          'products': [{'id': 'sp1', 'sku': 'AG-1', 'name': 'Agua 1L', 'category': 'Bebidas', 'presentation': 'Botella', 'priceCents': 1250, 'active': true}],
          'clients': [{'id': '12345678-aaaa', 'code': null, 'name': 'Tienda Don Pepe', 'phone': '', 'active': true}],
        };
      } else if (path == '/api/auth/logout') {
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
  // TestWidgetsFlutterBinding bloquea HttpClient (responde 400): aquí se necesita HTTP real contra el servidor falso local.
  setUpAll(() => HttpOverrides.global = null);

  testWidgets('Código de empresa + correo + PIN contra el servidor: sesión, descarga y cierre cuando el administrador cambia el acceso', (tester) async {
    final api = FakeApi();
    await tester.runAsync(api.start);
    addTearDown(() => api.server.close(force: true));
    final h = await pumpApp(tester);
    h.go('/login');
    await settle(tester);
    expect(find.text('Correo electrónico'), findsOneWidget);

    // PIN incorrecto: el mensaje es el del servidor y no se entra (tampoco con cuentas locales).
    await tester.enterText(find.byType(TextField).at(0), 'enr-ab12');
    await tester.enterText(find.byType(TextField).at(1), 'chofer@acme.mx');
    await tester.enterText(find.byType(TextField).at(2), api.url);
    for (final d in ['1', '1', '1', '1']) {
      await tapText(tester, d);
    }
    await waitFor(tester, () => find.textContaining('PIN incorrectos').evaluate().isNotEmpty);
    expect(h.location, '/login');
    expect(h.container.read(remoteSessionProvider), isNull);

    // PIN correcto: entra, guarda la sesión y la cuenta queda reflejada en SQLite con los ids del servidor.
    for (final d in ['4', '8', '2', '7']) {
      await tapText(tester, d);
    }
    await waitFor(tester, () => h.location != '/login');
    expect(h.location, '/permissions'); // conductor, primera vez
    final remote = h.container.read(remoteSessionProvider)!;
    expect([remote.token, remote.companyCode, remote.companyId, remote.email], ['sess-token', 'ENR-AB12', 'c0mpany-1', 'chofer@acme.mx']);
    expect(h.container.read(sessionProvider).company!.name, 'Acme Distribuciones SA');
    expect(h.container.read(sessionProvider).user!.id, remote.userId);
    expect(h.container.read(apiBaseProvider), '${api.url}/api');

    // El pull inicial se ejecuta solo al iniciar sesión, con la sesión del usuario (Bearer de la sesión, no de un dispositivo).
    await waitFor(tester, () => api.pulls >= 1);
    expect(api.pulls, 1);
    expect(api.lastPullAuth, 'Bearer sess-token');
    expect((await h.container.read(catalogRepoProvider).products('c0mpany-1')).map((p) => p.name), ['Agua 1L'], reason: 'el catálogo ya está descargado al entrar');
    api.lastPullAuth = null;
    final out = await drive(tester, () => h.container.read(pullControllerProvider).run());
    expect(out.ok, isTrue, reason: out.message);
    expect(api.lastPullAuth, 'Bearer sess-token');
    expect((await h.container.read(catalogRepoProvider).products('c0mpany-1')).map((p) => p.name), ['Agua 1L']);

    // Sesión vigente: la comprobación no hace nada.
    expect(await drive(tester, () => h.container.read(remoteSessionGuardProvider).verify()), isTrue);
    expect(h.container.read(sessionProvider).signedIn, isTrue);

    // El administrador cambia el PIN / desactiva al usuario: la siguiente comprobación cierra la sesión y avisa en el login.
    api.sessionRevoked = true;
    expect(await drive(tester, () => h.container.read(remoteSessionGuardProvider).verify()), isFalse);
    await settle(tester);
    expect(h.location, '/login');
    expect(h.container.read(sessionProvider).signedIn, isFalse);
    expect(h.container.read(remoteSessionProvider), isNull);
    expect(find.textContaining('Tu administrador cambió tu acceso'), findsOneWidget);

    // La siguiente descarga ya no tiene sesión: pide iniciar sesión.
    final after = await drive(tester, () => h.container.read(pullControllerProvider).run());
    expect(after.ok, isFalse);
  });

  testWidgets('sin servidor configurado la pantalla pide la URL y sin ella usa cuentas locales de demostración', (tester) async {
    final h = await pumpApp(tester);
    h.go('/login');
    await settle(tester);
    expect(find.text('Servidor (solo la primera vez)'), findsOneWidget);
    await tester.enterText(find.byType(TextField).at(0), 'DEMO');
    await tester.enterText(find.byType(TextField).at(1), 'chofer');
    await tester.enterText(find.byType(TextField).at(2), 'esto no es una url');
    for (final d in ['1', '1', '1', '1']) {
      await tapText(tester, d);
    }
    await waitFor(tester, () => find.textContaining('URL del servidor no es válida').evaluate().isNotEmpty);
    expect(h.location, '/login');
  });
}
