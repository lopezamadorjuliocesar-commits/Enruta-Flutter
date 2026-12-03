> **Rama `EnRuta-movil`: solo la app móvil (Flutter/Android).** El panel web (Angular) y el backend (Node.js + PostgreSQL + Firebase) viven en la rama
> `auditoria-movil` y se consumen por su **URL pública HTTPS** (`PUBLIC_API_URL`), sin red local: el teléfono Android y la laptop pueden estar en la
> misma red o en redes distintas. Vincula el teléfono escaneando el QR del panel (*Sincronización → Vinculación con el panel*) y usa
> *Descargar datos del servidor* para traer catálogo y clientes. Contratos: `docs/ARQUITECTURA.md`.

# EnRuta

App Flutter de gestión de rutas, reparto, entregas, cobranza e inventario con dos
experiencias que comparten la misma base local:

- **Conductor/repartidor** (azul marino + ámbar): carga, salida, ruta, mapa,
  entregas con evidencia, no entregas, devoluciones, cobros, preventa,
  auditorías, inventario de la unidad, corte e historial.
- **Negocio/cliente** (esmeralda): catálogo con carrito persistente, pedidos con
  folio y seguimiento, entregas y comprobantes, saldo y pagos, reportes de
  problemas.

Funciona **sin servidor**: SQLite es la base operativa y la fuente de verdad. La
sincronización remota está preparada (cola persistente + contrato HTTP), pero
**no hay servidor conectado** y nada se marca como enviado.

> **Importante:** SQLite vive dentro de cada teléfono. Los datos **no** se
> comparten automáticamente con otros teléfonos ni con el panel Angular. El flujo
> compartido cliente → pedido → conductor → entrega se prueba **en una misma
> instalación**, cambiando de cuenta. No existe seguimiento remoto entre
> dispositivos mientras no se implemente un transporte.

Documentación: [arquitectura y guía de integración](docs/ARQUITECTURA.md) ·
[matriz de pantallas](docs/MATRIZ.md).

## Requisitos

- Flutter **3.50.1** (stable) / Dart 3.14 — verificado con esa versión.
- Android: compileSdk 37 (platform `android-37`), targetSdk 36, mínimo API 24, JDK 17+.
- iOS: macOS con Xcode, iOS 15.0 o superior.

## Ejecutar

```bash
flutter pub get
```

```bash
cp config/env.example.json config/env.json
```

Edita `config/env.json` (opcional):

| Clave | Uso |
|---|---|
| `MAPBOX_ACCESS_TOKEN` | Token público `pk.*` de Mapbox. Vacío ⇒ el mapa indica “no configurado” y la app sigue operando desde la lista. |
| `ENRUTA_API_BASE_URL` | URL pública (HTTPS) de la API, con o sin `/api` (la misma que `PUBLIC_API_URL` del backend). Opcional: al escanear el QR del panel la app guarda la URL que trae el QR. Vacío y sin vincular ⇒ servidor “no configurado”. Nunca una IP de red local. |
| `ENRUTA_DEV_TOOLS` | `true` muestra cuentas demo y herramientas locales también en release. En debug siempre están activas. |

```bash
flutter run --dart-define-from-file=config/env.json
```

Pruebas y análisis:

```bash
flutter analyze
```

```bash
flutter test
```

Compilaciones:

```bash
flutter build apk --release --dart-define-from-file=config/env.json
```

```bash
flutter build ios --release --dart-define-from-file=config/env.json
```

> El token de Mapbox que estaba incrustado en `lib/core/config.dart` se eliminó
> del código, pero sigue en el historial de git: **revócalo o rótalo** en la
> cuenta de Mapbox y restringe el nuevo token por URL/app.

### Ejecutar en el navegador (Flutter Web)

La versión web usa SQLite compilado a WebAssembly (`web/sqlite3.wasm`) en un
*shared worker* (`web/sqflite_sw.js`), con los datos persistidos en IndexedDB del
navegador. Ambos archivos están versionados; si actualizas `sqflite_common_ffi_web`,
regenéralos con:

```bash
dart run sqflite_common_ffi_web:setup
```

```bash
flutter run -d chrome --dart-define-from-file=config/env.json
```

Diferencias en web (por limitaciones de la plataforma, no simuladas):

- Fotos y firmas se guardan dentro de SQLite (tabla `file_blobs`), no en archivos.
- El mapa Mapbox (WebView) no está disponible: se muestra un aviso y la operación
  sigue con la lista de paradas y la navegación externa.
- La sincronización HTTP no se activa en web (usa `dart:io`); los datos quedan en
  el navegador.
- El PIN usa 15 000 iteraciones de PBKDF2 (sin isolates en web).
- “Abrir ajustes” no existe en el navegador: los permisos los concede el propio navegador.
- CanvasKit se sirve desde la app (`web/flutter_bootstrap.js`), así que la app
  arranca sin internet; la fuente Roboto la descarga Flutter de Google la primera
  vez (sin red se usa la tipografía de respaldo).
- Cada navegador/perfil tiene su propia base: los datos no se comparten con los
  teléfonos.

## Cuentas y datos de demostración

Al primer arranque se inserta (una sola vez) la empresa ficticia
**Distribuidora Demo del Golfo** (código `DEMO`). Los registros demo llevan
`is_demo = 1` y las cuentas se marcan “Cuenta de demostración” en la app.

| Rol | Usuario | PIN | Negocio |
|---|---|---|---|
| Conductor | `chofer` | `2580` | — |
| Negocio (crédito $15,000) | `esperanza` | `1357` | Abarrotes La Esperanza |
| Negocio (crédito $8,000) | `elsol` | `2468` | Minisúper El Sol |

Invitaciones para registrar cuentas nuevas (quedan *pendientes* hasta aprobarlas):
`CHOFER-DEMO` (conductor, 10 usos), `NEGOCIO-VACA` (Cremería La Vaca, 1 uso),
`NEGOCIO-PEPE` (Tienda Don Pepe, contado, 1 uso).

Datos: 8 productos con EAN-13 válidos (prefijo 750), 4 clientes en Xalapa con
coordenadas, vehículos U-07 y U-12, facturas previas (algunas vencidas), jornada
de hoy `R-01` con 3 paradas/pedidos asignados y 1 pedido del negocio sin asignar.

**Herramientas de desarrollo** (`/dev`, desde el acceso o “Mi cuenta”):
aprobar/rechazar solicitudes de acceso, aprobar/rechazar cortes, cambiar el
estado de incidencias, ver el buzón local de SMS/correos simulados y
**restablecer los datos demo** (pide escribir `RESTABLECER`).

## Recorrido sugerido (A–G) en una sola instalación

1. **A.** Entra como `esperanza` → *Pedir* → agrega productos → *Ver carrito* →
   *Confirmar pedido* → consulta el pedido y su seguimiento.
2. **B.** Cierra sesión, entra como `chofer` → *Mi cuenta → Planeación local* →
   asigna el pedido a la ruta R-01 → *Confirmar carga* (cuenta cada producto,
   motivo en diferencias, km ≥ 48,210) → *Iniciar ruta*.
3. **C.** Atiende una parada → *Entregar pedido* (ajusta cantidades, registra una
   devolución) → evidencia (1–3 fotos, firma, nombre) → *Confirmar entrega*.
   Revisa *Inventario* y el saldo del cliente.
4. **D.** *Cobrar* → elige documentos → efectivo con cambio o transferencia con
   referencia → comprobante PDF. El *Corte* refleja el cobro.
5. **E.** Entra como `esperanza` → *Mis pedidos → Anteriores* → detalle y
   comprobante de la entrega.
6. **F.** Cierra la app por completo y vuelve a abrirla: jornada, borradores,
   carrito y resultados permanecen.
7. **G.** Como `chofer` → *Corte* (efectivo contado, conteo final, km,
   justificación o cierre excepcional) → *Cerrar jornada* → *Historial*. Aprueba
   el corte en `/dev`.

## Pruebas automatizadas

`flutter test` ejecuta 46 pruebas (ver resultados en el resumen de entrega):

| Archivo | Cobertura |
|---|---|
| `test/journeys_test.dart` | Recorridos A–G sobre SQLite real, idempotencia, no entrega, existencias, crédito, cancelación, seed único y restablecimiento |
| `test/auth_test.dart` | Login válido/inválido, bloqueo, PIN con hash, registro, verificación (incorrecto/expirado/intentos), aprobación/rechazo, recuperación, cambio de PIN |
| `test/migration_sync_test.dart` | Migración v1→v2 sin pérdida; cola sin falso éxito, dependencias, reintentos con espera y rechazos |
| `test/rules_test.dart` | Centavos, aplicación de pagos y cambio, reglas de carga/entrega/evidencia/corte, ubicación sin infinito, EAN-13 |
| `test/widget_flows_test.dart` | UI real: bienvenida, login inválido, permisos, separación de roles, mapa sin token, recorrido A en pantalla, cámara denegada, reintento de arranque, 320×568 con texto 200 % |
| `test/screens_with_data_test.dart` | Todas las pantallas operativas con datos reales (normal y 320×568 + 200 %), visibilidad entre roles y PDF |

## Servicios externos no conectados

- Backend de sincronización (API + PostgreSQL) y Firebase: solo contrato y cola.
- Autenticación remota, envío real de SMS/correo (códigos van al buzón local).
- Timbrado CFDI / Carta Porte (PAC): la hoja de salida y los comprobantes son
  documentos operativos locales, no fiscales.
- Procesamiento bancario o terminal de tarjeta: los cobros solo se registran.
- Almacenamiento remoto de fotos/firmas.
- Mapbox requiere token propio; no hay cálculo de tiempos estimados (ETA).
- Seguimiento del conductor en segundo plano y notificaciones push.

## Pendiente de validar en dispositivos

Ver la sección final del resumen de entrega y `docs/MATRIZ.md`: cámara real,
GPS real, escáner, WebView de Mapbox, compartir/imprimir PDF, permisos en
Android 13–15 e iOS 17–18, teclado y áreas seguras, y compilación iOS en Xcode.


## Firebase (tiempo real + push)

Proyecto `enruta-app-f9773`, app Android `com.enruta.movil` (`android/app/google-services.json`, plugin `com.google.gms.google-services`).
Todo es **opcional**: sin Firebase (o en web) la app funciona igual con «Descargar datos» y la descarga al abrir.

| Pieza | Qué hace |
|---|---|
| `services/firebase_live_service.dart` | Entra con el *Custom Token* del backend (`POST /api/v1/sync/firebase-token`, uid = id del dispositivo) y escucha **solo su** documento `empresas/{id}/dispositivos/{deviceId}`: `estado: revoked` → desvincula; `datosVersion` nuevo → descarga (`pull`). Registra y renueva su token FCM (`PUT /api/v1/sync/fcm-token`). |
| `services/background_push.dart` | Mensaje FCM de **datos** `{type:'pull'}` con la app cerrada: solo descarga, nunca abre pantallas. |
| `services/position_uplink.dart` | GPS en ruta → `POST /api/v1/sync/positions` (máx. 1 envío / 15 s, con buffer sin red). El backend lo guarda en PostgreSQL y lo replica a Firestore; la torre de control del panel lo muestra por dispositivo. |
| `sync/live_sync.dart`, `sync/pull_controller.dart` | Orquestan lo anterior y una única descarga a la vez. Estado visible en *Sincronización → Tiempo real (Firebase)*. |

El panel avisa al teléfono cuando: se publica/asigna una ruta, se cancela, cambian precios/catálogo/clientes, se publica configuración o se desvincula el dispositivo.


## Acceso: código de empresa + correo + PIN de 4 dígitos

El administrador comparte tres datos desde el panel web: el **código de empresa** (`ENR-XXXX`, en la barra lateral, *Mi perfil*, *Marca* y *Parámetros*), el **correo** del usuario y su **PIN** (se asigna en *Usuarios y roles → 🔑*, y solo se muestra una vez).

| Pieza | Qué hace |
|---|---|
| `features/auth/login_screen.dart` | Tres datos: código (mayúsculas), correo y PIN enmascarado. Con servidor configurado valida contra `POST /api/mobile/v1/auth/login` (PostgreSQL) desde cualquier red; la primera vez pide la URL del servidor si no viene de compilación (`ENRUTA_API_BASE_URL`) ni del QR. Sin servidor (demo) usa las cuentas locales. |
| `services/remote_auth_service.dart` | Login, `GET /mobile/v1/auth/session` (¿sigue vigente?), Custom Token de Firebase del usuario, logout. |
| `services/secure_store.dart` | El token y el perfil remoto viven en el almacenamiento seguro del sistema (Keystore/Keychain). |
| `data/repositories/remote_account_repository.dart` | Refleja empresa y usuario del servidor en SQLite (ids del servidor) para que el resto de la app, offline-first, use la misma sesión. El PIN solo se guarda como hash local. |
| `sync/remote_session_guard.dart`, `sync/live_sync.dart` | Si el administrador **cambia el PIN, desactiva al usuario o revoca la sesión**, la app cierra la sesión y pide volver a entrar: al abrir/volver a la app, cada 5 min y al instante por Firestore (`empresas/{id}/usuarios/{uid}`: `activo` / `pinVersion`). |
| `sync/pull_controller.dart` | La descarga de catálogo y clientes usa la **sesión del usuario** (`Bearer`), sin necesidad de vincular el dispositivo por QR. |

Sin Internet entra solo una cuenta que ya se sincronizó antes en ese teléfono (PIN local); si el servidor responde que no, **no** se cae a la cuenta local.


## Jornada en vivo (sesión con el servidor)

Con la sesión iniciada por código de empresa + correo + PIN, el conductor entra a **Mi jornada** (`/jornada`): todo se lee y se escribe contra la API pública
(`/api/mobile/v1/*`, PostgreSQL), así que el panel web lo ve en tiempo real y funciona desde cualquier red. **Requiere conexión** (cada escritura lleva `Idempotency-Key`:
un reintento por mala señal no duplica entregas ni cobros); el modo offline-first local (SQLite) sigue disponible para las cuentas locales.

| Pantalla | Qué hace |
|---|---|
| `/jornada` (`live_route_screen.dart`) | Vehículo asignado (placa, marca, modelo, año, tipo, n.º económico, capacidad; viene del módulo Vehículos del panel), ruta del servidor, **Iniciar ruta**, lista ordenada de paradas con su pedido y estado. |
| `/jornada/parada/:clientId` (`live_stop_screen.dart`) | **Registrar llegada** (GPS; si estás lejos pide motivo) → pedido del cliente con cantidades → **Entregado** (entrega total/parcial con motivo, cobro efectivo/transferencia/tarjeta, firma del cliente, cierre de visita) o **No entregado** (motivo de incidencia; sin llegada, omite la parada). |
| `/jornada/mapa` | Pines de las paradas (por estado) y tu ubicación en tiempo real, que también se envía cada 15 s a la torre de control (`POST /mobile/v1/positions`). |
| `/jornada/inventario` | Inventario a bordo: cargado, vendido, devuelto y restante (baja con cada entrega confirmada) + precios y promociones vigentes. |
| `/jornada/corte` | Corte del día: vendido, cobrado por método, por cobrar, entregados/parciales/no entregados, sobrante; **Enviar corte al panel** cierra la ruta y abre la liquidación. |
