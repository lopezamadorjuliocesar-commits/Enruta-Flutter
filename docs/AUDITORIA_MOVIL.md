# Auditoría funcional y técnica de la app móvil (Flutter)

Alcance: solo la app móvil Flutter (`lib/`, `test/`). No se tocó la web Angular ni su vista responsive,
ni dependencias, ni configuración nativa. La app es *local-first* (SQLite) y **no usa Firebase**; la
sincronización con un servidor está definida por contrato (`lib/sync/`) y no hay servidor configurado.

## Método
Recorridos de usuario sobre la app real (widgets + SQLite FFI + servicios del dispositivo simulados) a 420×900 y
320×568, además de una compilación web usada solo como vehículo para ver la interfaz en un navegador móvil.

## Errores encontrados y corregidos
| # | Error | Dónde | Corrección |
|---|-------|-------|-----------|
| 1 | Los avisos flotantes (SnackBar) tapaban el botón principal del pie ~4 s tras un error o confirmación: no se podía reintentar. | `EnScaffold` (todas las pantallas con pie) | El pie pasa a `bottomNavigationBar` (elevado sobre el teclado) y los avisos quedan encima. |
| 2 | Carga: si faltaba o era inválido el kilometraje, el error aparecía arriba, fuera de pantalla tras contar productos: "no pasaba nada". | `load_screen.dart` | Aviso visible + desplazamiento al campo. |
| 3 | Registro: errores del servidor (invitación inválida, usuario duplicado) quedaban al final del formulario, fuera de pantalla; además `validate()` no revisaba campos no construidos por la lista perezosa. | `register_screens.dart` | Formulario en `SingleChildScrollView` (valida todos los campos) y aviso arriba con desplazamiento. |
| 4 | Recuperar PIN: el error de código/PIN se pintaba debajo del teclado numérico. | `recover_screen.dart` | Aviso junto a las casillas. |
| 5 | Pantallas a las que se llega con `go` (resultado de entrega/no entrega, etc.) mostraban una flecha atrás que no hacía nada y el botón atrás de Android cerraba la app. | `EnScaffold.leaveScreen` + `PopScope` | Vuelve al inicio del rol. |
| 6 | Botones principales deshabilitados sin explicación (no entrega, auditoría, cobro, reporte del negocio). | varias | El botón indica qué falta ("Falta: motivo y foto"). |
| 7 | Botones +/− sin nombre de producto para lectores de pantalla. | `QtyStepper` | Tooltip/semántica con el producto. |

## Pruebas
`flutter analyze`: sin avisos. `flutter test`: 63 pruebas, todas correctas. Nuevas: `test/ui_driver_journey_test.dart`,
`test/ui_client_journey_test.dart` (carga→salida; entrega con foto y firma→cobro→comprobante; corte excepcional;
no entrega; cambio de PIN y cierre de sesión; preventa y auditoría; registro completo con PIN y verificación;
recuperar PIN en 320×568; pedir→cancelar→reportar problema con foto).

## No verificado / pendiente
- Dispositivo físico o emulador Android/iOS (no disponibles): cámara real, GPS real, escáner de códigos,
  rendimiento y fluidez, Xcode/iOS.
- Mapa: requiere token de Mapbox no configurado.
- Sincronización con servidor y SMS/correo reales: no hay servidor ni proveedor; en modo local el código de
  verificación solo se muestra con `ENRUTA_DEV_TOOLS=true`, por lo que sin proveedor de SMS un usuario en una
  compilación sin esa bandera no puede recibir el código (limitación de producto, no de código).
- Firebase: no existe en el proyecto; no se evaluaron reglas.
