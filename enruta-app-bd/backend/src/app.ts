// backend/src/app.ts — composición de la API Express.
import cors from 'cors';
import express, { Router } from 'express';
import { env } from './config/env';
import { ApiError } from './lib/errores';
import { firebaseHabilitado } from './lib/firebase-admin';
import './lib/tipos';
import { requerirAuth } from './middleware/auth';
import { manejarErrores } from './middleware/errores';
import { adminRutasRouter } from './modules/admin-rutas.routes';
import { adminRouter } from './modules/admin.routes';
import { authRouter } from './modules/auth.routes';
import { cartaPorteRouter } from './modules/carta-porte.routes';
import { catalogosRouter } from './modules/catalogos.routes';
import { cobrosRouter } from './modules/cobros.routes';
import { cuentaRouter } from './modules/cuenta.routes';
import { liquidacionesRouter } from './modules/liquidaciones.routes';
import { negocioRouter } from './modules/negocio.routes';
import { paradasRouter } from './modules/paradas.routes';
import { posicionesRouter } from './modules/posiciones.routes';
import { reportesRouter } from './modules/reportes.routes';
import { rutasRouter } from './modules/rutas.routes';
import { torreRouter } from './modules/torre.routes';
import { prepararCarpetasUploads, uploadsRouter } from './modules/uploads.routes';

export function crearApp() {
  prepararCarpetasUploads();
  const app = express();
  app.disable('x-powered-by');
  app.use(
    cors({
      origin: env.corsOrigins,
      allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
      exposedHeaders: ['Idempotent-Replayed'],
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  // Archivos subidos (fotos, firmas, incidencias). Nombres UUID no adivinables.
  app.use('/uploads', express.static(env.uploadDirAbs, { maxAge: '7d', index: false, dotfiles: 'deny' }));

  const api = Router();
  api.get('/salud', (_req, res) => {
    res.json({ ok: true, firebase: firebaseHabilitado, devAuthBypass: env.DEV_AUTH_BYPASS });
  });
  api.use('/auth', authRouter);
  api.use(requerirAuth);
  api.use(catalogosRouter);
  api.use(rutasRouter);
  api.use(paradasRouter);
  api.use(cobrosRouter);
  api.use(negocioRouter);
  api.use(torreRouter);
  api.use(posicionesRouter);
  api.use(uploadsRouter);
  api.use(cuentaRouter);
  api.use(cartaPorteRouter);
  api.use(adminRutasRouter);
  api.use(adminRouter);
  api.use(liquidacionesRouter);
  api.use(reportesRouter);
  api.use(() => {
    throw new ApiError(404, 'RUTA_INEXISTENTE', 'Endpoint no encontrado');
  });

  app.use('/api/v1', api);
  app.use(manejarErrores);
  return app;
}
