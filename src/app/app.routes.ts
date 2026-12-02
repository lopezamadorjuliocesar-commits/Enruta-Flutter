import { Component } from '@angular/core';
import { Routes } from '@angular/router';
import { ForgotPasswordComponent } from './auth/forgot-password.component';
import { ResetPasswordComponent } from './auth/reset-password.component';
import { DevMailboxComponent } from './dev/mailbox.component';

/** Rutas sin contenido propio: el panel y el login los dibuja AppComponent según el estado de sesión. */
@Component({ selector: 'app-blank', standalone: true, template: '' })
export class BlankRouteComponent {}

export const routes: Routes = [
  { path: 'forgot-password', component: ForgotPasswordComponent, title: 'Recuperar contraseña · EnRuta' },
  { path: 'reset-password', component: ResetPasswordComponent, title: 'Nueva contraseña · EnRuta' },
  // Vista de repartidor (mobile-first): carga diferida; no forma parte del panel de administración.
  { path: 'repartidor/vincular', loadComponent: () => import('./driver/driver-link.component').then((m) => m.DriverLinkComponent), title: 'Vincular dispositivo · EnRuta' },
  { path: 'repartidor', loadComponent: () => import('./driver/driver-home.component').then((m) => m.DriverHomeComponent), title: 'Mi ruta · EnRuta' },
  // Portal web de negocios (mobile-first, carga diferida): pedir, pedidos y entregas, Mi cuenta y registro con aprobación.
  { path: 'negocio/registro', loadComponent: () => import('./portal/portal-register.component').then((m) => m.PortalRegisterComponent), title: 'Registra tu negocio · EnRuta' },
  { path: 'negocio', loadComponent: () => import('./portal/portal-home.component').then((m) => m.PortalHomeComponent), title: 'Mi negocio · EnRuta' },
  { path: 'dev/correo', component: DevMailboxComponent, title: 'Correo local (desarrollo) · EnRuta' },
  { path: 'login', component: BlankRouteComponent, title: 'Iniciar sesión · EnRuta' },
  { path: '**', component: BlankRouteComponent },
];
