# EnRuta · Guía local

## Requisitos
- Node.js 22 o superior y npm 10+.
- PostgreSQL 16: con Docker (`npm run db:up`, usa `docker-compose.yml`) o un servidor propio (ajusta `DATABASE_URL` en `backend/.env`).
- Chrome/Chromium solo para las pruebas del frontend y el humo E2E.
- Internet solo para los mosaicos del mapa (Mapbox). Sin Internet el resto funciona.

## 1. Instalar

```bash
npm install
npm install --prefix backend
cp backend/.env.example backend/.env     # opcional: los valores por defecto sirven para desarrollo
```

`backend/.env` está ignorado por git. **No guardes secretos en `.env.example`.**
Una variable vacía (`IDOO_API_KEY=`) cuenta como *no definida*: nunca pisa una clave real.

## 2. Datos

La base es **PostgreSQL 16** (`DATABASE_URL`, por defecto `postgresql://enruta:enruta@localhost:5432/enruta`, el mismo usuario que crea `docker-compose.yml`) y las fotos/evidencias van a disco (`backend/storage/`).
**Arrancar nunca borra datos**: solo aplica migraciones pendientes (`backend/migrations`, con checksum).

```bash
npm run db:up        # docker compose up -d postgres (volumen enruta_pg: los datos sobreviven a reinicios)
npm run verificar:bd # comprueba conexión, migraciones, datos y, si está configurado, Firebase
```

```bash
npm run migrate      # opcional: aplica migraciones sin arrancar el servidor
npm run seed:reset   # REINICIA los datos demo (borra el esquema de la BD y storage). Detén el backend antes.
```

`seed:reset` crea dos empresas ficticias (contraseña de todos: `Demo12345678`):

| Empresa | Usuarios |
|---|---|
| EnRuta Demo SA de CV (centros Matriz, Norte, Sur) | `demo@enruta.mx` (Administrador), `supervisor@enruta.mx`, `repartidor@enruta.mx`, `repartidor2@enruta.mx`, `preventista@enruta.mx` |
| Distribuidora Norte SA de CV (Matriz, Monterrey) | `admin@norte.mx`, `repartidor@norte.mx` |

Se niega a correr con `NODE_ENV=production`.

## 3. Arrancar

```bash
npm run start:backend    # API en 0.0.0.0:3000
npm start                # web en 0.0.0.0:4200 (proxy /api → 127.0.0.1:3000)
```

Abre http://localhost:4200. La sesión es una cookie HttpOnly validada por el backend; no hay llaves en el navegador.

## 4. Correo local (recuperación de contraseña)

Con `MAIL_MODE=local` (por defecto fuera de producción) **no se envía ningún correo**. Los mensajes quedan en la bandeja de desarrollo:
- Vista: http://localhost:4200/dev/correo (sin sesión: ábrela desde **otro navegador** para probar la recuperación)
- API: `GET /api/dev/mailbox[?to=correo]`

Está rotulada «MODO LOCAL». Con `MAIL_MODE=smtp` la bandeja no existe.

## 5. URLs públicas / QR desde cualquier red

Web, app móvil y backend **no dependen de una red local**: el teléfono puede estar en datos móviles o en otro Wi-Fi. Todo pasa por la **API pública** (HTTPS) conectada a **PostgreSQL** y, opcionalmente, **Firebase**. El backend escucha en `0.0.0.0` y no usa IPs privadas (`localhost`, `10.x`, `192.168.x`) en el QR.

Publica el backend y la web en un dominio, túnel o nube con HTTPS (Render, Codespaces público, ngrok, Cloudflare Tunnel…) y configura:

| Dónde | Variable | Ejemplo |
|---|---|---|
| `backend/.env` | `PUBLIC_WEB_URL` | `https://app.tu-dominio.com` (la web; se usa en el QR y en los correos) |
| `backend/.env` | `PUBLIC_API_URL` | `https://api.tu-dominio.com` (va **dentro del QR**; el teléfono la toma de ahí) |
| `backend/.env` | `CORS_ORIGINS` | `https://panel.tu-dominio.com,https://*.vercel.app` (orígenes web extra; `PUBLIC_WEB_URL` ya está incluido) |
| `backend/.env` | `COOKIE_SECURE=true` | Con HTTPS. Si web y API están en dominios distintos la cookie usa `SameSite=None` automáticamente (`COOKIE_SAMESITE` lo fuerza) |
| `public/enruta-config.js` (web) | `window.ENRUTA_CONFIG = { apiUrl: 'https://api.tu-dominio.com' }` | Se lee al cargar la web: no hay que recompilar. Vacío = la API está en el mismo dominio (`/api`) |
| Flutter (opcional) | `--dart-define=ENRUTA_API_BASE_URL=https://api.tu-dominio.com` | Solo respaldo: la app guarda la URL que trae el QR |
| `ng serve` (solo desarrollo) | `API_PROXY_TARGET=https://api.tu-dominio.com npm start` | Apunta el proxy de desarrollo a una API pública |

En producción (`NODE_ENV=production`) `PUBLIC_WEB_URL` y `PUBLIC_API_URL` son **obligatorias y deben ser `https://`**; si faltan o son locales, el backend no arranca. En desarrollo, sin definir, se usan `http://localhost:4200` y `http://localhost:3000`.

**Flujo del QR (vía nube):**
1. *Dispositivos → Vincular dispositivo QR*: el backend registra en **PostgreSQL** un token temporal (`device_link_tokens`: empresa, rol `Repartidor`, `expires_at` 15 min, estado `pending`; solo se guarda su hash) y, si Firebase está activo, publica su estado en Firestore (`empresas/{id}/vinculaciones/{jti}`; el secreto del QR **nunca** va a Firebase).
2. El QR contiene `https://<web>/repartidor/vincular#t=<token>&api=<PUBLIC_API_URL>` (la app Flutter también acepta `{"v":1,"api":"…","token":"…"}`).
3. El teléfono (cualquier red) llama a `POST <PUBLIC_API_URL>/api/mobile/v1/link`; el backend valida el token contra PostgreSQL, registra el dispositivo y entrega su credencial persistente. En la app Flutter: **Sincronización → Vinculación con el panel → escanear**.
4. La web lo detecta al instante: Firestore (si está activo), SSE y sondeo de respaldo. *Desvincular* corta su acceso de inmediato.

**Sincronización de la app Flutter:** con el dispositivo vinculado, cada operación de la cola offline se envía a `POST <PUBLIC_API_URL>/api/v1/sync/operations` (credencial del dispositivo + `Idempotency-Key`) y se guarda en PostgreSQL (`sync_operations`, idempotente por empresa). El panel y la vista de repartidor leen y escriben contra esa misma API, sin estado local aislado.

## 5b. Firebase en tiempo real (proyecto `enruta-app-f9773`)

Opcional: sin `backend/firebase-service-account.json` (ignorado por git; nunca se sube) todo funciona con SSE y descarga manual. Con él:

| Qué | Dónde | Quién escribe → quién lee |
|---|---|---|
| Estado del QR | Firestore `empresas/{id}/vinculaciones/{jti}` | backend → web |
| Teléfono (estado `active/revoked`, `datosVersion`) | `empresas/{id}/dispositivos/{deviceId}` | backend → **el propio teléfono** (Custom Token, uid = id del dispositivo) |
| GPS por dispositivo | `empresas/{id}/dispositivos/{deviceId}/posicion/actual` | backend (desde `POST /api/v1/sync/positions`) → torre de control |
| GPS de rutas / alertas | `empresas/{id}/posiciones/{ruta}`, `empresas/{id}/alertas/{id}` | backend → web (alertas: toda la empresa) |
| Push (FCM de **datos**, sin notificación visible) | `{type:'pull', reason}` | backend → teléfono: solo descarga |

Avisos al teléfono (Firestore + FCM): ruta publicada/asignada o cancelada, cambios de precios/catálogo/clientes, configuración publicada y dispositivo desvinculado. El token FCM del teléfono se guarda en `devices.fcm_token` (se limpia si FCM lo da por caducado). El GPS también queda en PostgreSQL (`device_positions`) y se lee con `GET /api/devices/positions`.

Reglas: `firestore.rules` (solo el backend escribe; un teléfono solo lee su documento). Despliegue: `firebase deploy --only firestore:rules`.

### Vista de repartidor
`/repartidor` (móvil, una columna): sin dispositivo vinculado muestra las instrucciones; con él pide correo y contraseña de un usuario con permiso de **Repartidor**, descarga las rutas que le asignaron y estén **Publicadas**, muestra sus paradas (llamar, cómo llegar) y permite **iniciar la ruta**. Visitas, entregas, cobros y evidencias llegan en la Fase 3 y la vista **no los simula**.

## 6. Modos simulados (honestidad operativa)

| Integración | Local (por defecto) | Real |
|---|---|---|
| Validación de RFC | `RFC_MODE=local`: determinista. Prefijo `REJ…` rechaza, `MIS…` no coincide, `ERR…` error, `TMO…` timeout; otro → **SIMULADO** | `RFC_MODE=idoo` + `IDOO_API_KEY` (`idoo_sk_live_…` consulta real; `idoo_sk_test_…` sigue siendo simulado) |
| Correo | `MAIL_MODE=local` | `MAIL_MODE=smtp` + `SMTP_*` |
| Timbrado Carta Porte | `PAC_MODE=local`: estado **Simulado**, sin UUID fiscal | `PAC_MODE=live` + `PAC_API_URL` + `PAC_API_TOKEN` |

Una empresa registrada con validación simulada queda con `fiscal_status=SIMULATED` y la interfaz lo declara.

## 7. Cola de trabajos

`jobs_queue` (PostgreSQL) con estados `PENDING/RUNNING/SUCCEEDED/DEAD`, reintentos con backoff exponencial (2 s, 4 s… tope 5 min, 5 intentos) y recuperación al reiniciar (un trabajo interrumpido vuelve a `PENDING` cuando vence su lease). Consulta: `GET /api/queue/jobs` (permiso `config.manage`).

## 8. Pruebas

```bash
npm run test:backend                         # 201 pruebas node:test (PostgreSQL: cada prueba en su propio esquema; TEST_DATABASE_URL opcional)
npm run test:scenarios                       # los 20 escenarios críticos como un solo recorrido (esquema propio, con reinicio del backend)
npm run verify:phase4                        # build + backend + 20 escenarios + Karma, con informe (código 1 si algo falla)
npm test                                     # Karma (CHROME_BIN=/ruta/a/chrome si no está en el PATH)
npm run seed:reset && npm run start:backend  # y en otra terminal: npm start
npm run e2e:phase1                           # humo E2E (Fase 1, 12 pasos) con Playwright
npm run e2e:phase2                           # humo E2E (Fase 2, 15 pasos: rutas, QR, móvil, tiempo real)
npm run e2e:phase3b                          # humo E2E (Fase 3 · puntos 11–13, 14 pasos: precios, inventario, módulos, liquidación, indicadores)
npm run e2e:phase3                           # humo E2E (Fase 3 · puntos 8–10, 17 pasos: formularios, publicación, entrega, cobro, GPS, simulador)
npm run e2e:portal                           # portal de negocios (7 pasos: registro, aprobación, pedir, pedir más, pedidos, Mi cuenta, redirección)
npm run e2e:operador                         # datos de operador en Mi perfil y su uso en la Carta Porte (2 pasos)
```

### Resultados verificados (integración PostgreSQL + Firebase + portal, 2026-12-02)
| Comprobación | Resultado |
|---|---|
| `ng build` producción | sin errores ni advertencias (bundle inicial ≈ 1.0 MB; Firebase y portal en chunks diferidos) |
| Backend (`test:backend`, PostgreSQL 16) | 201 de 201 |
| Escenarios críticos (`test:scenarios`) | 20 de 20 |
| Karma (`npm test`) | 46 correctas, 1 omitida |
| E2E fases 1 / 2 / 3 / 3b sobre PostgreSQL | 12/12 · 15/15 · 17/17 · 14/14 |
| E2E portal / operador | 7/7 · 2/2 |

Cada fase E2E se corre sobre datos recién sembrados (`npm run seed:reset` y reinicia el backend): la fase 1 desactiva al repartidor demo.

### Resultados verificados (Fase 4, con SQLite — histórico)
| Comprobación | Resultado |
|---|---|
| `ng build` producción | sin errores ni advertencias (bundle inicial 976 kB) |
| Backend (`test:backend`) | 189 de 189 |
| Escenarios críticos (`test:scenarios`) | 20 de 20 |
| Karma (`npm test`) | 42 correctas, 1 omitida |
| E2E fases 1 / 2 / 3 / 3b | 12/12 · 15/15 · 17/17 · 14/14 |

Los E2E necesitan el stack levantado (`seed:reset`, `npm run start:backend`, `npm start`) y Playwright con un Chromium (`CHROME_BIN` si no está en el PATH). El detalle por escenario está en `ESTADO_IMPLEMENTACION.md` §2. `.env.example` se valida automáticamente (`backend/test/env-example.test.js`): toda variable nueva del backend debe documentarse ahí.

## 9. Firebase (opcional): Authentication + GPS y alertas en Firestore

PostgreSQL es la fuente de verdad; Firebase es opcional y sin él todo funciona igual (sesiones propias + SSE).
1. En Firebase Console → ⚙ Configuración del proyecto → **Cuentas de servicio** → «Generar nueva clave privada».
2. Guarda el archivo como **`backend/firebase-service-account.json`** (está en `.gitignore`; nunca lo subas). La ruta se puede cambiar con `GOOGLE_APPLICATION_CREDENTIALS`.
3. La configuración **web** (pública) es la del proyecto `enruta-app-f9773`; para otro proyecto define `FIREBASE_WEB_*` en `backend/.env` (debe ser el mismo proyecto que la cuenta de servicio).
4. Publica las reglas: `firebase deploy --only firestore:rules` (archivo `firestore.rules` en la raíz).
5. `npm run verificar:bd` confirma Firebase Admin, Authentication, Firestore y que la web y el backend usan el mismo proyecto.

Con la cuenta de servicio, el backend: emite un **Custom Token** (`GET /api/firebase/token`, claims `empresaId`, `torre`, `centros`) con el que el panel inicia sesión en Firebase; copia la **última posición de cada ruta** en `empresas/{empresa}/posiciones/{ruta}` y **cada alerta** en `empresas/{empresa}/alertas/{id}` (espera máxima 3 s). La torre de control escucha Firestore y muestra el indicador «Firestore»; SSE sigue como respaldo.

## 10. Portal web de negocios y datos de operador

- **Portal** (`/negocio`, mobile-first): un cliente con usuario del rol de sistema **Negocio** (permiso `portal.use`) pide —o «pide más» sobre su pedido abierto—, ve sus pedidos, próximas visitas y entregas, y actualiza **Mi cuenta**. Los precios son los efectivos para ese cliente (lista → promoción).
- **Registro** (`/negocio/registro`): el negocio da el RFC de su distribuidor; cliente y usuario quedan **pendientes** hasta que alguien con `clients.write` los aprueba en **Clientes → Solicitudes del portal**. Desde Clientes también se da acceso al portal a un cliente existente.
- Un negocio que entra por el login del panel va directo a `/negocio`. Los pedidos del portal llegan con `origin: PORTAL` y una notificación.
- API: `POST /api/portal/register` · `GET /api/portal/pending` · `POST /api/clients/:id/portal/approve|reject|access` · `GET|PUT /api/portal/me` · `GET /api/portal/catalog` · `GET|POST /api/portal/orders` (con `Idempotency-Key`) · `POST /api/portal/orders/:id/cancel` · `GET /api/portal/deliveries`.
- **Operador** (Mi perfil → «Operador (Carta Porte)»): RFC, CURP y licencia federal (tipo y vigencia, con aviso si vence en 30 días o menos). En **Carta Porte**, «Llenar con un operador» copia esos datos a la figura de transporte. API: `GET|PUT /api/profile/operator`, `GET /api/operators`.

## 11. Contrato REST para el móvil (Flutter)

La app Flutter de este repositorio funciona sin servidor (SQLite en el teléfono, ver README_MOVIL.md). Contrato `/api/mobile/v1` disponible (lo consume la vista web de repartidor):
- `POST /api/mobile/v1/link` (también `/api/mobile/link`) — `{ token, model, os, osVersion, brand?, serial?, fcmToken? }` → `{ ok, deviceToken, device, driver, vehicle }`. Sin cookies ni `X-EnRuta-Client`.
- Autenticación de usuario: `POST /api/auth/login` con `X-EnRuta-Client: mobile` devuelve `token` en el cuerpo → `Authorization: Bearer <token>`.
- Con sesión **y** `X-Device-Token: <deviceToken>`:
  - `GET /api/mobile/v1/me` — usuario, empresa y dispositivo.
  - `GET /api/mobile/v1/routes` — rutas **Publicadas** o **En ejecución** asignadas al usuario, con sus paradas (`seq`, nombre, dirección, teléfono, lat/lng).
  - `POST /api/mobile/v1/routes/:id/start` — inicia la ruta (idempotente; solo la versión aprobada).
- Errores de dispositivo: `403 DEVICE_REQUIRED`, `401 DEVICE_REVOKED`, `403 DEVICE_BLOCKED`, `403 DEVICE_DRIVER_MISMATCH`.
- Tiempo real: `GET /api/events` (SSE).
- Ejecución en campo (todas las que escriben exigen `Idempotency-Key`, 8–80 caracteres; reenviarla devuelve la respuesta original con `Idempotent-Replay: true`):
  - `GET /api/mobile/v1/products` · `GET /api/mobile/v1/incident-reasons` · `GET /api/mobile/v1/config` (versión publicada: módulos, formularios y parámetros efectivos) · `POST /api/mobile/v1/config/ack` `{ version }`.
  - `POST /api/mobile/v1/routes/:id/stops/:clientId/arrive` `{ lat, lng, outsideReason?, form?, formVersion? }` (`422 OUTSIDE_RADIUS` fuera del radio) · `…/skip` `{ reason }`.
  - `POST /api/mobile/v1/visits/:id/delivery` `{ lines:[{productId, qtyPlanned, qtyDelivered, discountBp?, reason?}], incidentReason?, notes?, form?, formVersion? }` · `…/evidences?kind=PHOTO|SIGNATURE` (cuerpo = imagen PNG/JPEG/WebP, `Content-Type` de la imagen) · `…/payments` `{ method: CASH|TRANSFER|CARD, amountCents, reference?, form? }` · `…/close`.
  - `POST /api/mobile/v1/routes/:id/finish` · `POST /api/mobile/v1/incidents` `{ routeId, reason, visitId?, detail? }`.
  - `POST /api/mobile/v1/positions` `{ routeId, positions:[{lat, lng, accuracy?, speed?, heading?, recordedAt}] }` (≤ 100; solo con la ruta en ejecución).
  - Cabecera `X-Client-Version`: si la versión mínima publicada es mayor → `426 UPGRADE_REQUIRED`. Otros códigos: `OUTSIDE_LOADING_WINDOW`, `CREDIT_BLOCKED`, `OVERPAYMENT`, `VISITS_PENDING`, `DELIVERY_REQUIRED`, `FORM_INVALID`.
- Panel (sesión + permisos): `GET /api/routes/:id/execution`, `GET /api/evidences/:id` (`tracking.read`); `GET /api/tracking/live`, `GET /api/tracking/routes/:id/history`; `POST|DELETE /api/routes/:id/simulation` (`simulator.run`); `GET /api/config`, `PUT /api/config/draft` (`config.manage`), `POST /api/config/publish` (`config.publish`), `GET /api/config/versions[/:v]`, `GET /api/parameters/effective?routeId=&zoneId=&userId=&centerId=&source=draft&inheritedFor=ZONA`.

### Precios, inventario, liquidaciones, indicadores
- Panel (permisos): `GET/POST/PUT/DELETE /api/price-lists|promotions|discount-rules` (`prices.*`), `GET /api/pricing/quote?clientId=&items=productoId:cantidad,…`; `GET /api/inventory/stock|movements`, `POST /api/inventory/adjust`, `GET|POST /api/routes/:id/load` (`inventory.*`); `GET|POST /api/orders`, `GET|POST /api/assets` y `/assets/:id/loan|return|retire`; `GET /api/display-audits`.
- Móvil: `GET /api/mobile/v1/products?clientId=` (precio efectivo), `POST …/visits/:id/delivery` con `orderId` (preventa) o `sale:true` (autoventa), `POST …/visits/:id/display-audit`, `POST …/visits/:id/assets/verify|loan|return`.
- Liquidaciones: `GET /api/settlements[/:id]`, `POST /api/routes/:id/settlement`, `POST /api/settlements/:id/deposits|submit|authorize|reject` (con `Idempotency-Key`).
- Indicadores y bitácora: `GET /api/reports/summary|export.csv?from=&to=&centerId=&routeId=&operatorId=`, `GET /api/audit?action=&entity=&q=&from=&to=`, `GET /api/audit/export.csv`; estado real de integraciones: `GET /api/integrations`.
- PAC local determinista: un folio que empiece por `REJ-`, `ERR-` o `TMO-` simula rechazo, error o timeout; cualquier otro queda «Simulado» (sin UUID fiscal).
- Nota: las empresas creadas antes de esta versión deben asignar `inventory.read`, `inventory.manage` y `orders.manage` a sus roles (o ejecutar `npm run seed:reset`).

### GPS, simulador y configuración
- Estado de un vehículo: **Ubicación real** (GPS del teléfono, dato de ≤ `GPS_STALE_SECONDS`), **Ubicación simulada** (simulador), **Desactualizado** (hasta `GPS_OFFLINE_SECONDS`) y **Desconectado**. «En vivo» solo aparece con al menos un vehículo real reciente.
- Simulador: Torre de control → «Simular recorrido» en una ruta **en ejecución** (requiere `SIMULATOR_ENABLED=true`, activo por defecto fuera de producción). Se rotula como simulado en la interfaz.
- Configuración: edita módulos, formularios y parámetros (se guardan como **borrador**) y publícalos en «Configuración → Revisar publicación». Los dispositivos solo ven lo **publicado** y confirman su recepción.

## 12. Producción (resumen)
Define `NODE_ENV=production`, `DATA_ENCRYPTION_KEY`, `MAIL_MODE=smtp`, `COOKIE_SECURE=true` y sirve web y API bajo el mismo dominio HTTPS (proxy inverso), con PostgreSQL gestionado o el servicio `postgres` de docker-compose con su volumen respaldado. La migración desde SQLite está en DECISIONES_TECNICAS.md §11.

## 13. Migración desde la versión anterior
Las cuentas, contraseñas y datos que la versión anterior guardaba en `localStorage` **no se importan** (hashes incompatibles y datos no verificables). Al primer arranque el navegador los elimina.
Clientes, productos, rutas, aprobaciones, usuarios, roles y dispositivos ya viven en el backend. Mientras la Fase 3 no migre el resto, los datos de precios, formularios, parámetros, liquidaciones manuales, marca, etc. se guardan **temporalmente en este navegador**, separados por empresa y centro (`enruta.interim.v1.<empresaId>.<centroId>`).
