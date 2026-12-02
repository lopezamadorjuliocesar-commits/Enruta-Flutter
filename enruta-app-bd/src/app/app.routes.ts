// src/app/app.routes.ts
import { Routes } from '@angular/router';
import { authGuard, invitadoGuard, rolGuard } from './core/guards/auth.guard';
import { MobileLayoutComponent } from './mobile/mobile-layout.component';

const repartidor = [authGuard, rolGuard('REPARTIDOR')];

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'm/login' },
  {
    path: 'm',
    component: MobileLayoutComponent,
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'login' },
      // W-01 · Acceso
      { path: 'login', canActivate: [invitadoGuard], loadComponent: () => import('./mobile/login.component').then((m) => m.LoginComponent) },
      { path: 'registro', canActivate: [invitadoGuard], loadComponent: () => import('./mobile/registro.component').then((m) => m.RegistroComponent) },
      { path: 'cuenta', canActivate: [authGuard, rolGuard('REPARTIDOR', 'NEGOCIO')], loadComponent: () => import('./mobile/cuenta.component').then((m) => m.CuentaComponent) },
      // Repartidor
      { path: 'jornada', canActivate: repartidor, loadComponent: () => import('./mobile/jornada.component').then((m) => m.JornadaComponent) }, // W-02
      { path: 'ruta', canActivate: repartidor, loadComponent: () => import('./mobile/ruta.component').then((m) => m.RutaComponent) }, // M-01
      { path: 'mapa', canActivate: repartidor, loadComponent: () => import('./mobile/mapa.component').then((m) => m.MapaComponent) }, // M-02
      { path: 'parada/:id', canActivate: repartidor, loadComponent: () => import('./mobile/cliente.component').then((m) => m.ClienteComponent) }, // W-05
      { path: 'parada/:id/entrega', canActivate: repartidor, loadComponent: () => import('./mobile/entrega.component').then((m) => m.EntregaComponent) }, // M-03
      { path: 'parada/:id/evidencia', canActivate: repartidor, loadComponent: () => import('./mobile/evidencia.component').then((m) => m.EvidenciaComponent) }, // M-04
      { path: 'parada/:id/no-entrega', canActivate: repartidor, loadComponent: () => import('./mobile/no-entrega.component').then((m) => m.NoEntregaComponent) }, // W-08
      { path: 'parada/:id/cobro', canActivate: repartidor, loadComponent: () => import('./mobile/cobro.component').then((m) => m.CobroComponent) }, // W-09
      { path: 'documentos', canActivate: repartidor, loadComponent: () => import('./mobile/documentos.component').then((m) => m.DocumentosComponent) },
      { path: 'corte', canActivate: repartidor, loadComponent: () => import('./mobile/corte.component').then((m) => m.CorteComponent) }, // M-05
      // Negocio receptor
      { path: 'negocio', canActivate: [authGuard, rolGuard('NEGOCIO')], loadComponent: () => import('./mobile/negocio.component').then((m) => m.NegocioComponent) }, // M-06
      { path: 'pedir', canActivate: [authGuard, rolGuard('NEGOCIO')], loadComponent: () => import('./mobile/pedir.component').then((m) => m.PedirComponent) },
      { path: 'reportar', canActivate: [authGuard, rolGuard('NEGOCIO')], loadComponent: () => import('./mobile/reportar.component').then((m) => m.ReportarComponent) }, // W-12
    ],
  },
  // Web (supervisión / administración)
  { path: 'web', pathMatch: 'full', redirectTo: 'web/torre' },
  { path: 'web/torre', canActivate: [authGuard, rolGuard('SUPERVISOR', 'ADMIN')], loadComponent: () => import('./web/torre.component').then((m) => m.TorreComponent) }, // M-07 / W-13
  { path: 'web/rutas', canActivate: [authGuard, rolGuard('ADMIN')], loadComponent: () => import('./web/rutas-admin.component').then((m) => m.RutasAdminComponent) },
  { path: 'web/clientes', canActivate: [authGuard, rolGuard('ADMIN')], loadComponent: () => import('./web/clientes-admin.component').then((m) => m.ClientesAdminComponent) },
  { path: 'web/catalogo', canActivate: [authGuard, rolGuard('ADMIN')], loadComponent: () => import('./web/catalogo-admin.component').then((m) => m.CatalogoAdminComponent) },
  { path: 'web/liquidaciones', canActivate: [authGuard, rolGuard('SUPERVISOR', 'ADMIN')], loadComponent: () => import('./web/liquidaciones.component').then((m) => m.LiquidacionesComponent) },
  { path: 'web/reportes', canActivate: [authGuard, rolGuard('SUPERVISOR', 'ADMIN')], loadComponent: () => import('./web/reportes.component').then((m) => m.ReportesComponent) },
  { path: 'web/config', canActivate: [authGuard, rolGuard('ADMIN')], loadComponent: () => import('./web/config.component').then((m) => m.ConfigComponent) }, // W-14
  { path: '**', redirectTo: 'm/login' },
];
