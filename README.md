# EnRuta · Panel administrador

Panel web Angular (22) con backend Node.js (22) y **PostgreSQL 16**. Firebase (opcional) solo para Authentication y la réplica en tiempo real de GPS y alertas en Firestore. Incluye el **portal web de negocios** (`/negocio`) y la vista de repartidor (`/repartidor`). La app móvil Flutter vive en este mismo repositorio (`lib/`, ver [README_MOVIL.md](README_MOVIL.md)) y no depende de este backend.

- Instalación, arranque, datos demo y red local (QR desde el móvil): **[README_LOCAL.md](README_LOCAL.md)**
- Decisiones técnicas y arquitectura: [DECISIONES_TECNICAS.md](DECISIONES_TECNICAS.md)
- Plan por fases y avance: [PLAN_AVANCE.md](PLAN_AVANCE.md)
- Estado real (pruebas, funciones terminadas, simulaciones y pendientes): [ESTADO_IMPLEMENTACION.md](ESTADO_IMPLEMENTACION.md)

## Arranque rápido

```bash
npm install && npm install --prefix backend
npm run db:up           # PostgreSQL 16 en Docker (docker compose up -d postgres)
npm run seed:reset      # datos demo (borra y repone el esquema de la BD y ./backend/storage)
npm run start:backend   # terminal 1 → http://localhost:3000
npm start               # terminal 2 → http://localhost:4200
```

Perfil demo: `demo@enruta.mx` / `Demo12345678` (solo existe tras `seed:reset`).

Comprobar conexiones (PostgreSQL, migraciones, datos y Firebase): `npm run verificar:bd`.
Portal de negocios: http://localhost:4200/negocio (registro en `/negocio/registro`; el administrador aprueba en **Clientes**).

## Pruebas

```bash
npm run test:backend    # node:test · PostgreSQL (un esquema temporal por prueba)
npm test                # Karma/Jasmine (requiere Chrome; CHROME_BIN opcional)
npm run e2e:phase1      # humo en navegador real (requiere backend + web en marcha y Playwright)
npm run e2e:portal      # portal de negocios: registro, aprobación, pedir, pedir más, Mi cuenta
```

## Estructura

- `src/app/` — Angular. `core/` (HTTP, sesión, RBAC, estado), `screens/` (una pantalla = un componente), `auth/`, `dev/` (bandeja de correo local).
- `backend/` — Express: `src/{config,db,repositories,services,adapters,queue,routes,middleware}`, `migrations/`, `scripts/`, `test/`.
- `backend/src/db/postgres.js` — conexión, migraciones y transacciones sobre PostgreSQL; `backend/migrations/` (001–013).
- `backend/src/integrations/firebase.js` — Firebase Admin opcional (Custom Tokens + réplica en Firestore); reglas en `firestore.rules`.
- `src/app/portal/` — portal de negocios; `src/app/operator/` — datos de operador para la Carta Porte.
- `backend/sql/legacy-postgres-schema.sql` — esquema PostgreSQL anterior (solo referencia histórica).
- `lib/`, `android/`, `ios/`, `web/`, `test/` (Dart) — app móvil Flutter (independiente del panel).

> **Rama `auditoria-movil`: panel web (Angular) + backend (Node.js, PostgreSQL, Firebase).** La app móvil Android (Flutter) vive en la rama
> **`EnRuta-movil`** y se conecta a este backend por su URL pública HTTPS (`PUBLIC_API_URL`), desde la misma red o desde redes distintas.
