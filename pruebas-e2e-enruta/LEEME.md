# Pruebas E2E de EnRuta con las bases de datos

Recorre la app como lo haría cada usuario y comprueba cada escritura directamente en PostgreSQL:

1. **Repartidor** (Android por defecto): inicia sesión con Firebase, confirma la carga, inicia la ruta, entrega con firma y foto, cobra y envía su GPS.
2. **Negocio** (iOS por defecto): inicia sesión con Firebase, ve su entrega y hace un pedido.
3. **Administrador** (web): ve el avance en la torre, el pedido del negocio en Rutas y los reportes.

## Requisitos
- Backend (`cd backend && npm run dev`) y frontend (`npm start`) corriendo, con la base recién sembrada (`npm run db:seed` sobre una base nueva).
- `psql` en el PATH y Playwright: `npm i -D playwright && npx playwright install chromium webkit`.

## Ejecutar
```bash
node enruta-e2e.cjs                                  # repartidor en Android, negocio en iOS
PERFIL_REP=ios PERFIL_NEG=android node enruta-e2e.cjs # al revés
DATABASE_URL=postgresql://enruta:enruta@localhost:5432/enruta node enruta-e2e.cjs
FB_AUTH_EMU=http://127.0.0.1:9099 node enruta-e2e.cjs # usar el emulador de Firebase Auth
```
Los perfiles usan los descriptores de dispositivo de Playwright (Pixel 7, iPhone 15). Para probar con el motor real de Safari, instala `webkit` y lanza `webkit` en lugar de `chromium` para el perfil iOS en `enruta-lib.cjs`.
