import 'dart:convert';
import 'dart:io';

import 'package:enruta/services/device_link_service.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('parseLinkPayload', () {
    test('URL del panel: token y URL pública de la API en el fragmento', () {
      final p = parseLinkPayload('https://app.enruta.example/repartidor/vincular#t=abc123&api=${Uri.encodeComponent('https://api.enruta.example')}')!;
      expect(p.token, 'abc123');
      expect(p.apiUrl, 'https://api.enruta.example');
    });
    test('JSON {v, api, token}', () {
      final p = parseLinkPayload('{"v":1,"api":"https://api.enruta.example","token":"tok"}')!;
      expect([p.token, p.apiUrl], ['tok', 'https://api.enruta.example']);
    });
    test('sin api en el QR: solo token', () {
      expect(parseLinkPayload('https://app.enruta.example/repartidor/vincular#t=solo')!.apiUrl, isNull);
    });
    test('un código de barras o texto cualquiera no es un QR de vinculación', () {
      for (final raw in ['7501055300075', 'hola', '', '{"x":1}', '{roto', 'https://ejemplo.com/sin-token']) {
        expect(parseLinkPayload(raw), isNull, reason: raw);
      }
    });
  });

  group('normalizeApiOrigin', () {
    test('acepta URL pública HTTPS con o sin /api y barras finales', () {
      for (final raw in ['https://api.enruta.example', 'https://api.enruta.example/', 'https://api.enruta.example/api', 'https://api.enruta.example/api/']) {
        expect(normalizeApiOrigin(raw), 'https://api.enruta.example', reason: raw);
      }
      expect(normalizeApiOrigin('https://api.enruta.example:8443/api'), 'https://api.enruta.example:8443');
    });
    test('HTTP solo con permiso explícito de depuración; vacío o inválido → null', () {
      expect(normalizeApiOrigin('http://api.enruta.example'), isNull);
      expect(normalizeApiOrigin('http://api.enruta.example', allowInsecureHttp: true), 'http://api.enruta.example');
      expect(normalizeApiOrigin(''), isNull);
      expect(normalizeApiOrigin(null), isNull);
      expect(normalizeApiOrigin('no es url'), isNull);
    });
  });

  group('DeviceLinkService', () {
    late HttpServer server;
    late String origin;
    Map<String, Object?>? received;
    String? clientHeader;
    int status = 200;
    Object response = {};

    setUp(() async {
      server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      origin = 'http://127.0.0.1:${server.port}';
      received = null;
      status = 200;
      server.listen((req) async {
        received = jsonDecode(await utf8.decodeStream(req)) as Map<String, Object?>;
        clientHeader = req.headers.value('x-enruta-client');
        req.response
          ..statusCode = status
          ..headers.contentType = ContentType.json
          ..write(jsonEncode(response));
        await req.response.close();
      });
    });
    tearDown(() => server.close(force: true));

    test('valida el token contra la API del QR, envía el hardware y devuelve la credencial persistente', () async {
      response = {
        'ok': true,
        'deviceToken': 'secreto-dispositivo',
        'device': {'id': 'dev-1', 'alias': 'Google Pixel 9'},
        'apiUrl': origin,
      };
      final svc = const DeviceLinkService(allowInsecureHttp: true);
      final r = await svc.link(LinkPayload(token: 'qr-token', apiUrl: origin), hardware: {'brand': 'Google', 'model': 'Pixel 9', 'serial': 'inst-1234', 'os': null});
      expect(r.baseUrl, '$origin/api');
      expect(r.deviceToken, 'secreto-dispositivo');
      expect([r.deviceId, r.alias], ['dev-1', 'Google Pixel 9']);
      expect(received, {'token': 'qr-token', 'brand': 'Google', 'model': 'Pixel 9', 'serial': 'inst-1234'});
      expect(clientHeader, 'mobile');
    });

    test('QR vencido o inválido → mensaje claro', () async {
      final svc = const DeviceLinkService(allowInsecureHttp: true);
      status = 410;
      response = {'code': 'LINK_USED'};
      await expectLater(svc.link(LinkPayload(token: 'x', apiUrl: origin)), throwsA(isA<DeviceLinkException>().having((e) => e.message, 'message', contains('expiró'))));
      status = 401;
      await expectLater(svc.link(LinkPayload(token: 'x', apiUrl: origin)), throwsA(isA<DeviceLinkException>().having((e) => e.message, 'message', contains('no es válido'))));
    });

    test('sin URL pública (QR sin api y sin configuración) no intenta conectarse a ninguna red local', () async {
      await expectLater(const DeviceLinkService().link(const LinkPayload(token: 'x')), throwsA(isA<DeviceLinkException>().having((e) => e.message, 'message', contains('URL pública'))));
      await expectLater(const DeviceLinkService().link(const LinkPayload(token: 'x', apiUrl: 'http://192.168.1.50:3000')), throwsA(isA<DeviceLinkException>()));
    });

    test('usa la URL pública de compilación si el QR no trae api', () async {
      response = {'deviceToken': 't', 'device': {'id': 'd', 'alias': 'a'}};
      final r = await DeviceLinkService(allowInsecureHttp: true, fallbackApiUrl: '$origin/api').link(const LinkPayload(token: 'x'));
      expect(r.baseUrl, '$origin/api');
    });
  });
}
