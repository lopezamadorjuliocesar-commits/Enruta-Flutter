import 'package:enruta/app/providers.dart';
import 'package:enruta/core/widgets/common.dart';
import 'package:enruta/core/widgets/numeric_pad.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'support/app_harness.dart';

/// Un mensaje de error cuenta como "visible" si está dentro de la pantalla.
bool _onScreen(WidgetTester tester, Finder f) {
  if (f.evaluate().isEmpty) return false;
  final r = tester.getRect(f.first);
  final size = tester.view.physicalSize / tester.view.devicePixelRatio;
  return r.top >= 0 && r.bottom <= size.height - 56;
}

/// Escribe en un campo desplazando la lista hasta que sea visible (como una persona).
Future<void> enter(WidgetTester tester, String label, String text) async {
  final f = find.widgetWithText(TextFormField, label);
  if (f.evaluate().isEmpty) {
    await tester.scrollUntilVisible(
      f,
      120,
      scrollable: find.byType(Scrollable).first,
      maxScrolls: 30,
    );
  }
  await tester.ensureVisible(f);
  await tester.enterText(f, text);
  await settle(tester, 3);
}

void main() {
  testWidgets('Registro: un error de invitación se ve en pantalla pequeña', (
    tester,
  ) async {
    final h = await pumpApp(tester, size: const Size(320, 568));
    h.go('/register');
    await settle(tester);
    await enter(tester, 'Código de invitación', 'NO-EXISTE');
    await enter(tester, 'Nombre completo', 'Ana Torres');
    await enter(tester, 'Usuario para iniciar sesión', 'anatorres');
    await enter(tester, 'Teléfono celular', '2281234567');
    await enter(tester, 'Correo electrónico', 'ana@correo.mx');
    await settle(tester);
    await tapFinder(tester, find.byType(CheckboxListTile));
    await tapFinder(tester, find.widgetWithText(ElevatedButton, 'Continuar'));
    await waitFor(
      tester,
      () => find.text('Código de invitación no válido.').evaluate().isNotEmpty,
      maxSteps: 100,
    );
    final banner = find.text('Código de invitación no válido.');
    expect(banner, findsOneWidget);
    expect(
      _onScreen(tester, banner),
      isTrue,
      reason: 'el error debe quedar a la vista tras pulsar Continuar',
    );
  });

  testWidgets(
    'Registro: un correo inválido fuera de pantalla se detecta al continuar',
    (tester) async {
      final h = await pumpApp(tester, size: const Size(320, 568));
      h.go('/register');
      await settle(tester);
      await enter(tester, 'Código de invitación', 'NEGOCIO-VACA');
      await enter(tester, 'Nombre completo', 'Ana Torres');
      await enter(tester, 'Usuario para iniciar sesión', 'anatorres');
      await enter(tester, 'Teléfono celular', '2281234567');
      await enter(tester, 'Correo electrónico', 'esto-no-es-correo');
      await tapFinder(tester, find.byType(CheckboxListTile));
      await tapFinder(tester, find.widgetWithText(ElevatedButton, 'Continuar'));
      await settle(tester);
      expect(
        h.location,
        '/register',
        reason: 'no debe avanzar con un correo inválido',
      );
      expect(find.textContaining('correo'), findsWidgets);
    },
  );

  testWidgets('Negocio: registro completo → PIN → verificación → pendiente', (
    tester,
  ) async {
    final h = await pumpApp(tester);
    h.go('/register');
    await settle(tester);
    await enter(tester, 'Código de invitación', 'NEGOCIO-VACA');
    await enter(tester, 'Nombre completo', 'Ana Torres');
    await enter(tester, 'Usuario para iniciar sesión', 'anatorres');
    await enter(tester, 'Teléfono celular', '2281234567');
    await enter(tester, 'Correo electrónico', 'ana@correo.mx');
    await tapFinder(tester, find.byType(CheckboxListTile));
    await tapFinder(tester, find.widgetWithText(ElevatedButton, 'Continuar'));
    await waitFor(tester, () => h.location == '/register/pin', maxSteps: 200);
    expect(h.location, '/register/pin');
    Future<void> pin(String digits) async {
      for (final d in digits.split('')) {
        await tapFinder(
          tester,
          find.descendant(of: find.byType(NumericPad), matching: find.text(d)),
        );
      }
      await settle(tester);
    }

    // PIN débil: se rechaza con mensaje y se vuelve a pedir.
    await pin('1234');
    expect(find.textContaining('PIN'), findsWidgets);
    expect(find.text('Confirma tu PIN'), findsNothing);
    // PIN válido: se pide confirmación; uno distinto no crea la cuenta.
    await pin('7391');
    expect(find.text('Confirma tu PIN'), findsOneWidget);
    await pin('7392');
    expect(h.location, '/register/pin');
    expect(
      find.text('Elige un PIN de 4 dígitos'),
      findsOneWidget,
      reason: 'tras no coincidir se reinicia',
    );
    await pin('7391');
    await pin('7391');
    await waitFor(
      tester,
      () => h.location.startsWith('/verify'),
      maxSteps: 300,
    );
    expect(h.location, startsWith('/verify'));
    // Verificación con el código del buzón local (no hay SMS real).
    await waitFor(
      tester,
      () => find.textContaining('Buzón local').evaluate().isNotEmpty,
      maxSteps: 200,
    );
    final body = tester.widget<Text>(find.textContaining('Buzón local')).data!;
    final code = RegExp(r'(\d{6})').firstMatch(body)!.group(1)!;
    // Un código equivocado no verifica.
    await pin(code == '000000' ? '111111' : '000000');
    await tapFinder(tester, find.widgetWithText(ElevatedButton, 'Verificar'));
    await waitFor(
      tester,
      () =>
          find.textContaining('incorrecto').evaluate().isNotEmpty ||
          !h.location.startsWith('/verify'),
      maxSteps: 100,
    );
    expect(h.location, startsWith('/verify'));
    expect(find.textContaining('incorrecto'), findsWidgets);
    // Con el código correcto avanza a la pantalla de pendiente.
    await pin(code);
    await tapFinder(tester, find.widgetWithText(ElevatedButton, 'Verificar'));
    await waitFor(
      tester,
      () => h.location.startsWith('/pending'),
      maxSteps: 200,
    );
    expect(h.location, startsWith('/pending'));
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'Negocio: pedir, cancelar, reportar un problema con foto y ver el reporte',
    (tester) async {
      final h = await pumpApp(tester);
      await loginAs(tester, h, 'Negocio · esperanza');
      await tapText(tester, 'Pedir');
      await tapFinder(tester, find.byTooltip(RegExp('^Agregar ')));
      await tapFinder(tester, find.textContaining('Ver carrito'));
      await tapFinder(tester, find.textContaining('Confirmar pedido'));
      await waitFor(
        tester,
        () => h.location.startsWith('/pedido/'),
        maxSteps: 300,
      );
      final orderPath = h.location;
      // Cancelar con confirmación; el estado cambia en pantalla y desaparecen las acciones.
      await tapFinder(
        tester,
        find
                .widgetWithText(ElevatedButton, 'Cancelar pedido')
                .evaluate()
                .isNotEmpty
            ? find.widgetWithText(ElevatedButton, 'Cancelar pedido')
            : find.widgetWithText(OutlinedButton, 'Cancelar pedido'),
      );
      expect(
        find.text('¿Cancelar PED-000005? Esta acción no se puede deshacer.'),
        findsOneWidget,
      );
      await tapFinder(
        tester,
        find.widgetWithText(TextButton, 'Cancelar pedido').evaluate().isNotEmpty
            ? find.widgetWithText(TextButton, 'Cancelar pedido')
            : find.widgetWithText(FilledButton, 'Cancelar pedido'),
      );
      await waitFor(
        tester,
        () => find.text('Pedido cancelado.').evaluate().isNotEmpty,
        maxSteps: 300,
      );
      expect(find.text('Cancelado'), findsWidgets);
      expect(find.text('Volver'), findsOneWidget);
      expect(
        find.widgetWithText(OutlinedButton, 'Cancelar pedido'),
        findsNothing,
      );
      expect(orderPath, startsWith('/pedido/'));

      // Reporte de un problema sobre un pedido vigente (el sembrado PED-000001).
      h.go(
        '/negocio/incidencia?order=${await drive(tester, () async {
          final rows = await h.container.read(dbProvider).db.query('orders', columns: ['id'], where: "folio = 'PED-000001'");
          return rows.first['id'] as String;
        })}',
      );
      await settle(tester);
      expect(
        find.text('Falta: tipo de problema, foto'),
        findsOneWidget,
        reason: 'el botón debe decir qué falta',
      );
      await tapFinder(tester, find.byType(ChoiceChip).first);
      await tapFinder(tester, find.text('Tomar foto'));
      await waitFor(
        tester,
        () => find.byTooltip('Eliminar fotografía').evaluate().isNotEmpty,
      );
      await tapFinder(
        tester,
        find.widgetWithText(ElevatedButton, 'Enviar reporte'),
      );
      expect(
        find.text('Describe el problema (mín. 10 caracteres).'),
        findsWidgets,
      );
      expect(h.location, startsWith('/negocio/incidencia'));
      await tester.enterText(
        find.widgetWithText(TextField, 'Cuéntanos el problema'),
        'Llegaron dos cajas dañadas',
      );
      await settle(tester);
      await tapFinder(
        tester,
        find.widgetWithText(ElevatedButton, 'Enviar reporte'),
      );
      await waitFor(
        tester,
        () => h.location.startsWith('/incidencia/'),
        maxSteps: 400,
      );
      expect(h.location, startsWith('/incidencia/'));
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'Recuperar PIN en pantalla pequeña: errores visibles, nuevo PIN y acceso con él',
    (tester) async {
      final h = await pumpApp(tester, size: const Size(320, 568));
      h.go('/recover');
      await settle(tester);
      // Cuenta inexistente: mensaje a la vista.
      await tester.enterText(
        find.widgetWithText(TextField, 'Código de empresa'),
        'DEMO',
      );
      await tester.enterText(
        find.widgetWithText(TextField, 'Usuario, correo o teléfono'),
        'nadie',
      );
      await settle(tester);
      await tapFinder(
        tester,
        find.widgetWithText(ElevatedButton, 'Generar código'),
      );
      await waitFor(
        tester,
        () => find.byType(InfoBanner).evaluate().length > 1,
        maxSteps: 100,
      );
      await tester.enterText(
        find.widgetWithText(TextField, 'Usuario, correo o teléfono'),
        'chofer',
      );
      await settle(tester);
      await tapFinder(
        tester,
        find.widgetWithText(ElevatedButton, 'Generar código'),
      );
      await waitFor(
        tester,
        () => find.textContaining('Paso 2 de 3').evaluate().isNotEmpty,
        maxSteps: 200,
      );
      final body = tester
          .widget<InfoBanner>(
            find.byWidgetPredicate(
              (w) => w is InfoBanner && w.text.startsWith('Buzón local'),
            ),
          )
          .text;
      final code = RegExp(r'(\d{6})').firstMatch(body)!.group(1)!;
      Future<void> keys(String digits) async {
        for (final d in digits.split('')) {
          await tapFinder(
            tester,
            find.descendant(
              of: find.byType(NumericPad),
              matching: find.text(d),
            ),
          );
        }
        await settle(tester);
      }

      // Código incorrecto: el aviso queda encima del teclado, visible.
      await keys(code == '000000' ? '111111' : '000000');
      await tapFinder(
        tester,
        find.widgetWithText(ElevatedButton, 'Verificar código'),
      );
      await waitFor(
        tester,
        () => find.byType(InfoBanner).evaluate().length > 2,
        maxSteps: 100,
      );
      final err = find.byWidgetPredicate(
        (w) => w is InfoBanner && w.tone == Tone.error,
      );
      expect(err, findsOneWidget);
      expect(_onScreen(tester, err), isTrue);
      await keys(code);
      await tapFinder(
        tester,
        find.widgetWithText(ElevatedButton, 'Verificar código'),
      );
      await waitFor(
        tester,
        () => find.text('Crea tu nuevo PIN').evaluate().isNotEmpty,
        maxSteps: 100,
      );
      await keys('7391');
      await tapFinder(tester, find.widgetWithText(ElevatedButton, 'Continuar'));
      await keys('7391');
      await tapFinder(
        tester,
        find.widgetWithText(ElevatedButton, 'Guardar nuevo PIN'),
      );
      await waitFor(
        tester,
        () => h.location.startsWith('/login'),
        maxSteps: 300,
      );
      expect(h.location, startsWith('/login'));
      expect(tester.takeException(), isNull);
    },
  );
}
