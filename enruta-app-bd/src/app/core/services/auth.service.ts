// src/app/core/services/auth.service.ts
// Login con código de empresa + usuario + PIN (validado por el backend).
// Si el backend devuelve un Custom Token y Firebase está configurado, se inicia sesión en
// Firebase Auth y las peticiones usan el ID Token de Firebase; si no, el token local del backend.
import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Auth, signInWithCustomToken, signOut } from '@angular/fire/auth';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { API, nuevoId } from '../api';
import { Empresa, LoginRespuesta, RegistroNegocioSolicitud, Rol, Usuario } from '../models';

interface SesionGuardada {
  apiToken: string;
  expiraEn: string;
  usuario: Usuario;
  empresa: Empresa;
  firebase: boolean;
}

const CLAVE_SESION = 'enruta.sesion';
const CLAVE_DISPOSITIVO = 'enruta.dispositivo';
const CLAVE_EMPRESA = 'enruta.ultimaEmpresa';

function leerSesion(): SesionGuardada | null {
  try {
    const s = JSON.parse(localStorage.getItem(CLAVE_SESION) ?? 'null') as SesionGuardada | null;
    return s && new Date(s.expiraEn) > new Date() ? s : null;
  } catch {
    return null;
  }
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);
  private router = inject(Router);
  private fbAuth = inject(Auth, { optional: true });

  private readonly sesion = signal<SesionGuardada | null>(leerSesion());
  readonly usuario = computed(() => this.sesion()?.usuario ?? null);
  readonly empresa = computed(() => this.sesion()?.empresa ?? null);
  readonly rol = computed<Rol | null>(() => this.usuario()?.rol ?? null);
  readonly usandoFirebase = computed(() => this.sesion()?.firebase ?? false);
  /** Mensaje para la pantalla de login (ej. sesión expirada). */
  readonly aviso = signal<string | null>(null);

  estaAutenticada(): boolean {
    const s = this.sesion();
    return !!s && new Date(s.expiraEn) > new Date();
  }

  get ultimaEmpresa(): string {
    return localStorage.getItem(CLAVE_EMPRESA) ?? '';
  }

  /** Código estable del dispositivo/navegador (se registra en el backend). */
  get dispositivoCodigo(): string {
    let c = localStorage.getItem(CLAVE_DISPOSITIVO);
    if (!c) {
      c = `WEB-${nuevoId().slice(0, 8).toUpperCase()}`;
      localStorage.setItem(CLAVE_DISPOSITIVO, c);
    }
    return c;
  }

  async login(empresaCodigo: string, usuario: string, pin: string): Promise<Usuario> {
    const r = await firstValueFrom(
      this.http.post<LoginRespuesta>(`${API}/auth/login`, { empresaCodigo, usuario, pin, dispositivoCodigo: this.dispositivoCodigo }),
    );
    return this.iniciarSesion(r);
  }

  /** Registro de un negocio nuevo desde la app (queda pendiente de aprobación) e inicio de sesión. */
  async registrarNegocio(sol: Omit<RegistroNegocioSolicitud, 'dispositivoCodigo'>): Promise<Usuario> {
    const r = await firstValueFrom(
      this.http.post<LoginRespuesta>(`${API}/auth/registro-negocio`, { ...sol, dispositivoCodigo: this.dispositivoCodigo }),
    );
    return this.iniciarSesion(r);
  }

  /** Actualiza el nombre mostrado tras editar "Mi cuenta". */
  actualizarNombre(nombre: string) {
    const s = this.sesion();
    if (!s) return;
    const nueva = { ...s, usuario: { ...s.usuario, nombre } };
    localStorage.setItem(CLAVE_SESION, JSON.stringify(nueva));
    this.sesion.set(nueva);
  }

  private async iniciarSesion(r: LoginRespuesta): Promise<Usuario> {
    let firebase = false;
    if (r.firebaseCustomToken && this.fbAuth) {
      try {
        await signInWithCustomToken(this.fbAuth, r.firebaseCustomToken);
        firebase = true;
      } catch (e) {
        console.warn('No se pudo iniciar sesión en Firebase; se usará el token local del backend.', e);
      }
    }
    const s: SesionGuardada = { apiToken: r.apiToken, expiraEn: r.expiraEn, usuario: r.usuario, empresa: r.empresa, firebase };
    localStorage.setItem(CLAVE_SESION, JSON.stringify(s));
    localStorage.setItem(CLAVE_EMPRESA, r.empresa.codigo);
    this.sesion.set(s);
    this.aviso.set(null);
    return r.usuario;
  }

  /** Refleja cambios de nombre/zona de la empresa hechos en Configuración. */
  actualizarEmpresa(empresa: Empresa) {
    const s = this.sesion();
    if (!s) return;
    const nueva = { ...s, empresa };
    localStorage.setItem(CLAVE_SESION, JSON.stringify(nueva));
    this.sesion.set(nueva);
  }

  /** Token para "Authorization: Bearer": ID Token de Firebase si hay sesión, si no el token local. */
  async token(): Promise<string | null> {
    if (this.fbAuth && this.usandoFirebase()) {
      try {
        await this.fbAuth.authStateReady();
        const t = await this.fbAuth.currentUser?.getIdToken();
        if (t) return t;
      } catch {
        /* sin red para refrescar: usar token local */
      }
    }
    return this.sesion()?.apiToken ?? null;
  }

  async cerrarSesion(aviso: string | null = null) {
    if (this.fbAuth) await signOut(this.fbAuth).catch(() => undefined);
    localStorage.removeItem(CLAVE_SESION);
    this.sesion.set(null);
    this.aviso.set(aviso);
    await this.router.navigateByUrl('/m/login');
  }

  /** Pantalla de inicio según el rol. */
  inicioPorRol(rol: Rol | null = this.rol()): string {
    switch (rol) {
      case 'REPARTIDOR':
        return '/m/jornada';
      case 'NEGOCIO':
        return '/m/negocio';
      case 'SUPERVISOR':
      case 'ADMIN':
        return '/web/torre';
      default:
        return '/m/login';
    }
  }
}
