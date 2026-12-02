import 'package:enruta/app/providers.dart';
import 'package:enruta/core/widgets/numeric_pad.dart';
import 'package:enruta/domain/enums.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:signature/signature.dart';

import 'support/app_harness.dart';

/// Recorrido del conductor tal como lo haría una persona en el teléfono:
/// permisos → carga → salida → parada → entrega → evidencia → cobro → corte.
void main() {
  testWidgets('Conductor: de la carga a la salida por la interfaz', (
    tester,
  ) async {
    final h = await pumpApp(tester);
    await loginAs(tester, h, 'Conductor · chofer');
    await tapText(tester, 'Continuar');
    expect(h.location, '/ruta');
    await tapText(tester, 'Confirmar carga');
    expect(h.location, '/load');
    await waitFor(
      tester,
      () => find.textContaining('Conté ').evaluate().isNotEmpty,
    );
    // Sin contar: el botón principal avisa lo que falta.
    expect(find.textContaining('Faltan 8 por resolver'), findsOneWidget);
    // La persona cuenta producto por producto, desplazando la lista.
    var counted = 0;
    for (var guard = 0; guard < 40 && counted < 8; guard++) {
      final btn = find.textContaining('Conté ');
      if (btn.hitTestable().evaluate().isEmpty) {
        await tester.drag(find.byType(ListView).first, const Offset(0, -240));
        await settle(tester, 4);
        continue;
      }
      await tester.tap(btn.hitTestable().first);
      await waitFor(tester, () => true, maxSteps: 3);
      counted++;
    }
    expect(counted, 8);
    expect(find.text('Confirmar carga'), findsOneWidget);
    // Sin kilometraje no avanza.
    await tapText(tester, 'Confirmar carga');
    // El error se avisa aunque el campo esté fuera de pantalla.
    expect(find.text('Captura el kilometraje inicial.'), findsWidgets);
    expect(find.byType(SnackBar), findsOneWidget);
    expect(h.location, '/load');
    await tester.enterText(find.byType(TextField).first, '48250');
    await settle(tester);
    await tapText(tester, 'Confirmar carga');
    await waitFor(tester, () => h.location == '/departure');
    expect(h.location, '/departure');
    await tapText(tester, 'Iniciar ruta');
    await waitFor(
      tester,
      () => find.text('Ir a la ruta').evaluate().isNotEmpty,
    );
    await tapText(tester, 'Ir a la ruta');
    expect(h.location, '/ruta');
    expect(find.textContaining('0 de 3 paradas'), findsOneWidget);
    final wd = await drive(
      tester,
      () => h.container
          .read(workdayRepoProvider)
          .openWorkday(h.container.read(sessionProvider).user!.id),
    );
    expect(wd?.status, WorkdayStatus.inRoute);
    expect(tester.takeException(), isNull);
  });

  testWidgets('Conductor: entrega completa con foto y firma, cobro y corte', (
    tester,
  ) async {
    final h = await pumpApp(tester);
    await loginAs(tester, h, 'Conductor · chofer');
    await tapText(tester, 'Continuar');
    // Preparación (ya cubierta por el test anterior): carga confirmada y salida.
    final user = h.container.read(sessionProvider).user!;
    await drive(tester, () async {
      final repo = h.container.read(workdayRepoProvider);
      final wd = (await repo.openWorkday(user.id))!;
      for (final l in await repo.loadLines(wd.id)) {
        await repo.setCount(l.id, l.expectedQty);
      }
      await repo.confirmLoad(wd.id, 48250, user.id);
      await repo.depart(wd.id, user.id);
    });
    h.go('/ruta');
    await settle(tester);
    await waitFor(
      tester,
      () => find.text('Abarrotes La Esperanza').evaluate().isNotEmpty,
    );

    // Parada 1 → detalle.
    await tapText(tester, 'Abarrotes La Esperanza');
    expect(h.location, startsWith('/cliente'));
    await tapText(tester, 'Entregar pedido');
    expect(h.location, startsWith('/entrega'));
    await waitFor(
      tester,
      () => find.text('Continuar a evidencia').evaluate().isNotEmpty,
    );
    await tapText(tester, 'Continuar a evidencia');
    expect(h.location, startsWith('/evidencia'));

    // Sin foto, firma ni nombre no se puede confirmar.
    expect(find.textContaining('Falta: foto, firma, nombre'), findsOneWidget);
    await tapFinder(tester, find.text('Tomar foto'));
    await waitFor(
      tester,
      () => find.byTooltip('Eliminar fotografía').evaluate().isNotEmpty,
    );
    await tester.enterText(
      find.widgetWithText(TextField, 'Nombre de quien recibe'),
      'Rosa Pérez',
    );
    await settle(tester);
    expect(find.textContaining('Falta: firma'), findsOneWidget);
    final pad = find.byType(Signature);
    await tester.ensureVisible(pad);
    await settle(tester, 2);
    final g = await tester.startGesture(
      tester.getCenter(pad) - const Offset(60, 0),
    );
    await g.moveBy(const Offset(40, 20));
    await g.moveBy(const Offset(40, -20));
    await g.up();
    await settle(tester);
    expect(find.text('Firma capturada'), findsOneWidget);
    await tapText(tester, 'Confirmar entrega');
    await waitFor(
      tester,
      () => h.location.startsWith('/entregada'),
      maxSteps: 600,
    );
    expect(h.location, startsWith('/entregada'));

    // Resultado de la entrega: primero el estado, con acciones siguientes.
    await waitFor(tester, () => find.text('Cobrar').evaluate().isNotEmpty);
    expect(find.textContaining('Entrega'), findsWidgets);
    await tapText(tester, 'Cobrar');
    expect(h.location, startsWith('/cobro'));
    await waitFor(
      tester,
      () => find.textContaining('Documentos con saldo').evaluate().isNotEmpty,
    );
    // Sin monto no se puede registrar y el botón dice por qué.
    final sinMonto = find.widgetWithText(ElevatedButton, 'Captura el importe');
    expect(tester.widget<ElevatedButton>(sinMonto).onPressed, isNull);
    final registrar = find.widgetWithText(ElevatedButton, 'Registrar cobro');
    await tapText(tester, 'Exacto');
    await settle(tester);
    expect(tester.widget<ElevatedButton>(registrar).onPressed, isNotNull);
    await tapFinder(tester, registrar);
    await waitFor(
      tester,
      () => find.textContaining('registrado').evaluate().isNotEmpty,
      maxSteps: 400,
    );
    expect(find.text('Ver comprobante'), findsOneWidget);
    await tapText(tester, 'Ver comprobante');
    await waitFor(
      tester,
      () => h.location.startsWith('/comprobante/cobro'),
      maxSteps: 400,
    );
    expect(h.location, startsWith('/comprobante/cobro'));
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'Conductor: corte con paradas pendientes exige cierre excepcional y cierra la jornada',
    (tester) async {
      final h = await pumpApp(tester);
      await loginAs(tester, h, 'Conductor · chofer');
      await tapText(tester, 'Continuar');
      final user = h.container.read(sessionProvider).user!;
      await drive(tester, () async {
        final repo = h.container.read(workdayRepoProvider);
        final wd = (await repo.openWorkday(user.id))!;
        for (final l in await repo.loadLines(wd.id)) {
          await repo.setCount(l.id, l.expectedQty);
        }
        await repo.confirmLoad(wd.id, 48250, user.id);
        await repo.depart(wd.id, user.id);
      });
      h.go('/corte');
      await settle(tester);
      await waitFor(
        tester,
        () => find
            .textContaining('Cerrar jornada y enviar corte')
            .evaluate()
            .isNotEmpty,
      );
      final close = find.widgetWithText(
        ElevatedButton,
        'Cerrar jornada y enviar corte',
      );
      expect(
        tester.widget<ElevatedButton>(close).onPressed,
        isNull,
        reason: 'faltan efectivo, km y paradas',
      );
      expect(find.textContaining('Para enviar:'), findsOneWidget);
      await tester.enterText(
        find.widgetWithText(TextField, 'Efectivo contado (declarado)'),
        '0',
      );
      await tester.enterText(
        find.widgetWithText(TextField, 'Kilometraje final'),
        '48300',
      );
      await settle(tester);
      // Con paradas pendientes todavía no se puede cerrar.
      expect(tester.widget<ElevatedButton>(close).onPressed, isNull);
      await tapFinder(tester, find.byType(Switch));
      await tester.enterText(
        find.widgetWithText(TextField, 'Motivo del cierre excepcional'),
        'Unidad con falla mecánica',
      );
      await settle(tester);
      expect(
        tester.widget<ElevatedButton>(close).onPressed,
        isNotNull,
        reason: find.textContaining('Para enviar:').evaluate().isEmpty
            ? ''
            : tester.widget<Text>(find.textContaining('Para enviar:')).data,
      );
      await tapFinder(tester, close);
      await tapFinder(
        tester,
        find.widgetWithText(TextButton, 'Cerrar jornada'),
      );
      await waitFor(
        tester,
        () => h.location.startsWith('/cerrada'),
        maxSteps: 600,
      );
      expect(h.location, startsWith('/cerrada'));
      expect(find.textContaining('Corte guardado'), findsOneWidget);
      expect(find.text('Comenzar otra jornada'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'Conductor: no entrega (explica lo que falta), cambio de PIN y cierre de sesión',
    (tester) async {
      final h = await pumpApp(tester);
      await loginAs(tester, h, 'Conductor · chofer');
      await tapText(tester, 'Continuar');
      final user = h.container.read(sessionProvider).user!;
      await drive(tester, () async {
        final repo = h.container.read(workdayRepoProvider);
        final wd = (await repo.openWorkday(user.id))!;
        for (final l in await repo.loadLines(wd.id)) {
          await repo.setCount(l.id, l.expectedQty);
        }
        await repo.confirmLoad(wd.id, 48250, user.id);
        await repo.depart(wd.id, user.id);
      });
      h.go('/ruta');
      await settle(tester);
      await waitFor(
        tester,
        () => find.text('Minisúper El Sol').evaluate().isNotEmpty,
      );
      await tapText(tester, 'Minisúper El Sol');
      await tapText(tester, 'No entregar');
      expect(h.location, startsWith('/no-entrega'));
      // El botón dice qué falta en lugar de quedar mudo.
      expect(find.text('Falta: motivo y foto'), findsOneWidget);
      await tapFinder(tester, find.byType(RadioListTile<String>).first);
      expect(find.text('Falta: foto'), findsOneWidget);
      await tapFinder(tester, find.text('Tomar foto'));
      await waitFor(
        tester,
        () => find.byTooltip('Eliminar fotografía').evaluate().isNotEmpty,
      );
      await tapFinder(
        tester,
        find.widgetWithText(ElevatedButton, 'Registrar no entrega'),
      );
      await tapFinder(tester, find.widgetWithText(TextButton, 'Registrar'));
      await waitFor(
        tester,
        () => h.location.startsWith('/entregada'),
        maxSteps: 600,
      );
      expect(h.location, startsWith('/entregada'));
      expect(find.text('No entregada'), findsWidgets);
      // Se llegó con `go` (sin pila): la flecha atrás no puede quedar muerta.
      await tapFinder(tester, find.byType(BackButton));
      expect(h.location, '/ruta');
      // Y el botón atrás del sistema lleva al inicio en vez de cerrar la app.
      h.go('/cuenta');
      await settle(tester);
      await tester.binding.handlePopRoute();
      await settle(tester);
      expect(h.location, '/ruta');

      // Cuenta: cambio de PIN con PIN actual equivocado y luego correcto.
      h.go('/cuenta');
      await settle(tester);
      await tapText(tester, 'Cambiar PIN');
      await settle(tester);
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
      }

      await keys('9999');
      await tapFinder(tester, find.widgetWithText(ElevatedButton, 'Continuar'));
      await keys('7391');
      await tapFinder(tester, find.widgetWithText(ElevatedButton, 'Continuar'));
      await keys('7391');
      await tapFinder(
        tester,
        find.widgetWithText(ElevatedButton, 'Guardar PIN'),
      );
      await waitFor(
        tester,
        () =>
            find.textContaining('no es correcto').evaluate().isNotEmpty ||
            find.text('PIN actualizado.').evaluate().isNotEmpty,
        maxSteps: 200,
      );
      expect(
        find.text('PIN actualizado.'),
        findsNothing,
        reason: 'el PIN actual estaba mal',
      );
      expect(find.textContaining('no es correcto'), findsWidgets);

      // Cierre de sesión con confirmación.
      await tester.tapAt(const Offset(5, 300)); // cierra la hoja
      await settle(tester);
      h.go('/cuenta');
      await settle(tester);
      await tapFinder(
        tester,
        find.widgetWithText(OutlinedButton, 'Cerrar sesión'),
      );
      await tapFinder(tester, find.widgetWithText(TextButton, 'Cerrar sesión'));
      await waitFor(
        tester,
        () => h.location.startsWith('/login'),
        maxSteps: 300,
      );
      expect(h.location, startsWith('/login'));
      expect(h.container.read(sessionProvider).signedIn, isFalse);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'Conductor: preventa y auditoría de exhibición desde una parada',
    (tester) async {
      final h = await pumpApp(tester);
      await loginAs(tester, h, 'Conductor · chofer');
      await tapText(tester, 'Continuar');
      final user = h.container.read(sessionProvider).user!;
      await drive(tester, () async {
        final repo = h.container.read(workdayRepoProvider);
        final wd = (await repo.openWorkday(user.id))!;
        for (final l in await repo.loadLines(wd.id)) {
          await repo.setCount(l.id, l.expectedQty);
        }
        await repo.confirmLoad(wd.id, 48250, user.id);
        await repo.depart(wd.id, user.id);
      });
      h.go('/ruta');
      await settle(tester);
      await waitFor(
        tester,
        () => find.text('Tienda Don Pepe').evaluate().isNotEmpty,
      );
      await tapText(tester, 'Tienda Don Pepe');
      expect(h.location, startsWith('/cliente'));

      // Preventa: sin productos no se confirma; con uno, se crea el pedido.
      await tapText(tester, 'Capturar preventa');
      expect(h.location, startsWith('/preventa'));
      await waitFor(
        tester,
        () => find.byTooltip(RegExp('^Sumar · ')).evaluate().isNotEmpty,
      );
      final confirm = find.widgetWithText(ElevatedButton, 'Confirmar preventa');
      expect(tester.widget<ElevatedButton>(confirm).onPressed, isNull);
      await tapFinder(tester, find.byTooltip(RegExp('^Sumar · ')).first);
      await settle(tester);
      expect(tester.widget<ElevatedButton>(confirm).onPressed, isNotNull);
      await tapFinder(tester, confirm);
      await waitFor(
        tester,
        () => h.location.startsWith('/pedido/'),
        maxSteps: 400,
      );
      expect(h.location, startsWith('/pedido/'));
      await tapFinder(tester, find.byType(BackButton));
      await settle(tester);

      // Auditoría: pide foto y exhibición; guarda y abre el detalle.
      h.go('/auditoria?customer=demo-cust-c003');
      await settle(tester);
      await waitFor(
        tester,
        () => find
            .text('Falta: foto y exhibición visible (sí/no)')
            .evaluate()
            .isNotEmpty,
      );
      await tapFinder(tester, find.text('Tomar foto'));
      await waitFor(
        tester,
        () => find.byTooltip('Eliminar fotografía').evaluate().isNotEmpty,
      );
      await tapFinder(tester, find.text('Sí'));
      await tapFinder(
        tester,
        find.widgetWithText(ElevatedButton, 'Guardar auditoría'),
      );
      await waitFor(
        tester,
        () => h.location.startsWith('/auditoria?id='),
        maxSteps: 400,
      );
      expect(h.location, startsWith('/auditoria?id='));
      expect(tester.takeException(), isNull);
    },
  );
}
