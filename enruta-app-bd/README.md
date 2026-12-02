# EnRuta

Distribución y entrega directa: app móvil del repartidor y del negocio receptor (Angular 18, PWA-ready) + consola web de supervisión, con backend propio.

## Arquitectura

| Capa | Tecnología | Responsabilidad |
|---|---|---|
| Frontend (`src/`) | Angular 18 (standalone + signals), `HttpClient` con `withFetch()` | 14 pantallas, capa de servicios, cola offline en IndexedDB (`idb`) |
| Backend (`backend/`) | Node.js + Express 5 + TypeScript + Zod + Multer | API REST `/api/v1`, idempotencia, subida de archivos |
| Base de datos | PostgreSQL 16 + Prisma | **Fuente de verdad** relacional y transaccional (multi-empresa, `Decimal(12,2)`) |
| Archivos | Disco del backend: `backend/uploads/{evidencias,firmas,incidencias}` | Fotos de evidencia, firmas del `<canvas>` e incidencias (servidos en `/uploads`) |
| Firebase | Authentication + Firestore (sin Storage) | Identidad (Custom Tokens) y telemetría en vivo de la torre (alertas y posiciones GPS) |

## Puesta en marcha (desarrollo)

Requisitos: Node 20+, Docker.

```bash
# 1) PostgreSQL 16
docker compose up -d

# 2) Backend: dependencias, migración + seed
cd backend
cp .env.example .env
npm install
npx prisma migrate dev --name init     # crea prisma/migrations/, aplica el esquema, genera el cliente y corre el seed
npm run dev                            # API en http://localhost:3000/api/v1  (salud: /api/v1/salud)

# 3) Frontend (otra terminal, en la raíz del repo)
npm install
npm start                              # http://localhost:4200
```

Volver a sembrar datos: `cd backend && npm run db:reset` (borra la base, reaplica migraciones y corre el seed).
Haz commit de la carpeta `backend/prisma/migrations/` que genera el primer `migrate dev`.

### Usuarios de prueba (empresa `distribuidora-norte`, PIN `1234`)

| Usuario | Rol | Qué ver |
|---|---|---|
| `lmartinez` | Repartidor (R-114) | Inicio de jornada → ruta → entrega → evidencia → cobro → corte |
| `dona.mari` | Negocio | Próxima entrega, historial, saldo y reporte de incidencias |
| `supervisor` | Supervisor | Torre de control (`/web/torre`) |
| `admin` | Admin | Torre + configuración (`/web/config`) |

El seed crea las rutas **del día en que se ejecuta** (zona `America/Mexico_City`).

## Consola web (`/web`)

| Módulo | Ruta | Roles | Qué permite |
|---|---|---|---|
| Torre de control | `/web/torre` | SUPERVISOR, ADMIN | Avance del día en mapa, alertas en vivo |
| Rutas | `/web/rutas` | ADMIN | Crear y **editar** rutas (también iniciadas o cerradas, reabriendo), **optimizador por calles**, pedidos de clientes por programar, Carta Porte |
| Clientes | `/web/clientes` | ADMIN | Alta, edición, baja, reactivación y **aprobación de negocios registrados desde la app** |
| Catálogo | `/web/catalogo` | ADMIN | Productos (precio, claves SAT, peso), unidades (datos SICT y seguro) y motivos |
| Liquidaciones | `/web/liquidaciones` | SUPERVISOR, ADMIN | Cortes por periodo y estado, detalle, aprobar/rechazar con comentario, CSV |
| Reportes | `/web/reportes` | SUPERVISOR, ADMIN | Ventas, cobranza (antigüedad de saldos) y efectividad de entregas, CSV |
| Configuración | `/web/config` | ADMIN | Módulos, campos obligatorios, reglas (tolerancia, fotos, geocerca) y marca |

### App móvil

- **Operador:** Ruta, Mapa (ubicación en vivo), Corte, **Docs** (Carta Porte 3.1 *simulada* y datos SICT de unidad y licencia) y **Cuenta** (datos personales, RFC, CURP, licencia, PIN).
- **Negocio:** Entregas, **Pedir** (pedido con fecha deseada; el admin lo programa en una ruta) y **Mi cuenta** (datos personales y del negocio, ubicación, PIN).
- **Registro de negocios:** desde el login ("Regístralo aquí"). El negocio queda *por aprobar* hasta que el admin lo aprueba en Clientes.

### Optimizador de rutas

Usa OSRM (servicio `trip`, perfil auto), que respeta calles de un solo sentido y vueltas prohibidas de OpenStreetMap. Sale de la **bodega** (Configuración → Reglas) y calcula orden, horas estimadas y trazo por calles. Por defecto usa el servidor público de pruebas (`OSRM_URL` en `backend/.env`); para uso real levanta el tuyo: `./osrm/preparar.sh` y `docker compose --profile osrm up -d`. Si el servidor no responde, propone un orden aproximado en línea recta y lo indica en pantalla. Prueba sin red: `cd backend && npm test`.

### Carta Porte (simulación)

Se llena automáticamente con los datos de la ruta, la empresa, la unidad (SICT), el operador y los productos (claves SAT). **No se timbra ante el SAT** ni tiene validez fiscal: es un ejercicio escolar.

Las bajas son lógicas: clientes, productos, unidades y motivos dados de baja conservan su historial y se pueden reactivar.

## Firebase (opcional, Auth + Firestore)

Sin configurar nada, la app funciona con el token de sesión del backend (`DEV_AUTH_BYPASS=true`) y la torre se actualiza por sondeo REST.

1. **Credenciales web** → pega tu objeto `firebaseConfig` en el bloque marcado `PEGAR AQUÍ TU OBJETO firebaseConfig DE FIREBASE CONSOLE` de:
   - `src/environments/environment.ts`
   - `src/environments/environment.development.ts`
2. **Cuenta de servicio** → coloca el JSON descargado como `backend/firebase-service-account.json` (ruta en `GOOGLE_APPLICATION_CREDENTIALS` de `backend/.env`; ver comentarios en `backend/.env.example` y `backend/src/lib/firebase-admin.ts`).
3. Habilita **Authentication** y **Firestore** en la consola y publica las reglas: `npx firebase-tools deploy --only firestore:rules` (usa `firebase.json` y `firestore.rules`).
4. Para exigir tokens de Firebase en producción: `DEV_AUTH_BYPASS=false`.

Flujo: el backend valida empresa + usuario + PIN (bcrypt) y devuelve un **Custom Token** con claims `empresaId` y `rol`; el frontend hace `signInWithCustomToken` y envía el ID Token en `Authorization: Bearer`. `firestore.rules` restringe la lectura por `empresaId` y rol; sólo el backend (Admin SDK) escribe.

## Modo offline

Toda escritura del repartidor y del negocio pasa por `ColaOfflineService` (`src/app/core/offline/`):

- Se guarda en IndexedDB con su **`Idempotency-Key`** y los **`Blob`** de fotos y firmas (la firma se exporta con `canvas.toBlob()`).
- Al haber señal: sube primero los archivos (`POST /api/v1/uploads`), inserta los ids en el cuerpo y envía la operación. Orden FIFO; un fallo de red detiene la sincronización para reintentarla después (cada 30 s y al evento `online`).
- El backend guarda la respuesta por clave (`IdempotencyRecord`), así un reintento nunca duplica entregas ni cobros.
- La franja superior muestra el contador real de operaciones pendientes / con error. Las lecturas se cachean en IndexedDB para consultarlas sin red.

## API REST (`/api/v1`)

| Método | Ruta | Rol |
|---|---|---|
| POST | `/auth/login` · GET `/auth/yo` | — |
| GET | `/catalogos` · PUT `/configuracion` | todos · ADMIN |
| GET | `/rutas/hoy` | REPARTIDOR |
| PUT / POST | `/rutas/:id/carga` · `/rutas/:id/iniciar` | REPARTIDOR |
| GET / POST | `/rutas/:id/corte` | REPARTIDOR (GET también SUPERVISOR/ADMIN) |
| GET | `/paradas/:id` · `/paradas/:id/cobro` | REPARTIDOR |
| POST | `/paradas/:id/llegada` · `/entrega` · `/no-entrega` | REPARTIDOR |
| POST | `/cobros` | REPARTIDOR |
| GET | `/negocio/resumen` · `/negocio/ultima-entrega` · POST `/incidencias` | NEGOCIO |
| GET / POST | `/torre/resumen` · `/torre/alertas/:id/aprobar` · `/resolver` | SUPERVISOR, ADMIN |
| POST | `/uploads?tipo=EVIDENCIA\|FIRMA\|INCIDENCIA` (multipart, campo `archivos`) | autenticado |
| POST | `/posiciones` | REPARTIDOR |

| GET/POST/DELETE | `/admin/rutas` · `/admin/rutas/:id` · GET `/admin/repartidores` | ADMIN |
| GET/POST/PUT/DELETE | `/admin/clientes` · `/admin/productos` · `/admin/unidades` · `/admin/motivos` | ADMIN |
| GET/POST | `/admin/liquidaciones` · `/:id` · `/:id/aprobar` · `/:id/rechazar` | SUPERVISOR, ADMIN |
| GET | `/admin/reportes/ventas` · `/cobranza` · `/entregas` (`?desde&hasta`) | SUPERVISOR, ADMIN |

Todas las escrituras de la app móvil aceptan el encabezado `Idempotency-Key`.
Importes en **centavos** (enteros) en la API; `Decimal(12,2)` en PostgreSQL.

## Scripts

| Dónde | Comando | Qué hace |
|---|---|---|
| raíz | `npm start` / `npm run build` | Servidor de desarrollo / build de producción |
| backend | `npm run dev` / `npm run build` / `npm start` | API en modo watch / compilar / ejecutar `dist/` |
| backend | `npm run typecheck` | Tipos de `src/` y `prisma/seed.ts` |
| backend | `npx prisma generate` · `npm run db:seed` · `npm run db:reset` | Cliente Prisma · seed · reinicio de la base |
| backend | `npm run verificar:bd` | Comprueba PostgreSQL (conexión, migraciones, datos), Firebase Auth, Firestore y que frontend y backend usen el mismo proyecto de Firebase |
