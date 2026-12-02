// Registro de un negocio nuevo desde la app (queda pendiente de aprobación del distribuidor).
import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucideAngularModule, LocateFixed } from 'lucide-angular';
import { mensajeError } from '../core/api';
import { Coordenadas } from '../core/models';
import { AuthService } from '../core/services/auth.service';
import { GeoService } from '../core/services/geo.service';
import { MapComponent, MapPin } from '../shared/map.component';
import { ScreenComponent } from './screen.component';

@Component({
  selector: 'app-registro',
  standalone: true,
  imports: [ScreenComponent, MapComponent, RouterLink, LucideAngularModule],
  host: { class: 'route-host' },
  template: `
    <app-screen title="Registrar mi negocio" back="/m/login" tone="client" [actions]="true">
      <p class="k">Tu negocio quedará en revisión. Cuando el distribuidor lo apruebe podrás hacer pedidos desde la app.</p>

      <p class="section-label">Tu negocio</p>
      <div class="field"><label for="emp">Código del distribuidor</label><input id="emp" class="input" autocapitalize="none" [value]="empresa()" (input)="empresa.set($any($event.target).value)" /></div>
      <div class="field"><label for="neg">Nombre del negocio</label><input id="neg" class="input" [value]="negocio()" (input)="negocio.set($any($event.target).value)" /></div>
      <div class="field"><label for="dir">Calle y número</label><input id="dir" class="input" [value]="direccion()" (input)="direccion.set($any($event.target).value)" /></div>
      <div class="row">
        <div class="field sp"><label for="col">Colonia</label><input id="col" class="input" [value]="colonia()" (input)="colonia.set($any($event.target).value)" /></div>
        <div class="field" style="width: 110px"><label for="cp">C.P.</label><input id="cp" class="input" inputmode="numeric" maxlength="5" [value]="cp()" (input)="cp.set($any($event.target).value)" /></div>
      </div>
      <div class="field">
        <div class="row"><span class="k sp" style="font-weight: 600">Ubicación · toca el mapa para marcar tu negocio</span>
          <button type="button" class="link" (click)="usarMiUbicacion()"><lucide-icon [img]="LocateIcon" [size]="14" />Usar mi ubicación</button></div>
        <app-map style="height: 200px" [pins]="pinMapa()" (mapClick)="ubicacion.set($event)" label="Ubicación del negocio" />
        @if (avisoGeo()) { <span class="k">{{ avisoGeo() }}</span> }
      </div>

      <p class="section-label">Tus datos de acceso</p>
      <div class="field"><label for="nom">Tu nombre</label><input id="nom" class="input" autocomplete="name" [value]="nombre()" (input)="nombre.set($any($event.target).value)" /></div>
      <div class="field"><label for="tel">Teléfono</label><input id="tel" class="input" inputmode="tel" autocomplete="tel" [value]="telefono()" (input)="telefono.set($any($event.target).value)" /></div>
      <div class="field"><label for="mail">Correo (opcional)</label><input id="mail" class="input" type="email" autocomplete="email" [value]="email()" (input)="email.set($any($event.target).value)" /></div>
      <div class="field"><label for="usr">Usuario</label><input id="usr" class="input" autocapitalize="none" autocomplete="username" placeholder="ej. abarrotes.lupita" [value]="usuario()" (input)="usuario.set($any($event.target).value)" /></div>
      <div class="row">
        <div class="field sp"><label for="pin">PIN (4 dígitos)</label><input id="pin" class="input input--pin" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password" [value]="pin()" (input)="pin.set(soloDigitos($any($event.target).value))" /></div>
        <div class="field sp"><label for="pin2">Repite el PIN</label><input id="pin2" class="input input--pin" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password" [value]="pin2()" (input)="pin2.set(soloDigitos($any($event.target).value))" /></div>
      </div>

      @if (error()) { <p class="form-error" role="alert">{{ error() }}</p> }
      <p class="k">¿Ya tienes cuenta? <a routerLink="/m/login">Entrar</a></p>

      <div data-actions class="contents">
        <span class="k sp">{{ faltante() }}</span>
        <button type="button" class="btn" style="width: 150px" [disabled]="!!faltante() || enviando()" (click)="registrar()">{{ enviando() ? 'Enviando…' : 'Registrarme' }}</button>
      </div>
    </app-screen>
  `,
})
export class RegistroComponent {
  private auth = inject(AuthService);
  private geo = inject(GeoService);
  private router = inject(Router);
  readonly LocateIcon = LocateFixed;

  empresa = signal(this.auth.ultimaEmpresa);
  negocio = signal('');
  direccion = signal('');
  colonia = signal('');
  cp = signal('');
  ubicacion = signal<Coordenadas | null>(null);
  nombre = signal('');
  telefono = signal('');
  email = signal('');
  usuario = signal('');
  pin = signal('');
  pin2 = signal('');
  enviando = signal(false);
  error = signal<string | null>(null);
  avisoGeo = signal<string | null>(null);

  pinMapa = computed<MapPin[]>(() => {
    const u = this.ubicacion();
    return u ? [{ id: 'negocio', ubicacion: u, label: '●', status: 'next', title: this.negocio() || 'Tu negocio' }] : [];
  });
  faltante = computed(() => {
    if (!this.empresa().trim()) return 'Falta el código del distribuidor';
    if (this.negocio().trim().length < 2 || this.direccion().trim().length < 3) return 'Faltan los datos del negocio';
    if (this.cp() && !/^\d{5}$/.test(this.cp())) return 'El C.P. debe tener 5 dígitos';
    if (!this.ubicacion()) return 'Marca la ubicación en el mapa';
    if (this.nombre().trim().length < 3 || this.telefono().trim().length < 8) return 'Faltan tu nombre o teléfono';
    if (!/^[a-z0-9._-]{3,30}$/.test(this.usuario().trim().toLowerCase())) return 'Usuario: 3 a 30 letras, números, punto o guion';
    if (this.pin().length !== 4) return 'El PIN debe tener 4 dígitos';
    if (this.pin() !== this.pin2()) return 'Los PIN no coinciden';
    return '';
  });

  soloDigitos(v: string) {
    return v.replace(/\D/g, '').slice(0, 4);
  }

  async usarMiUbicacion() {
    this.avisoGeo.set('Obteniendo ubicación…');
    const l = await this.geo.obtener(10_000);
    if (l) {
      this.ubicacion.set(l.ubicacion);
      this.avisoGeo.set(`Ubicación tomada (precisión ±${l.precisionMetros ?? '?'} m). Ajusta tocando el mapa si hace falta.`);
    } else {
      this.avisoGeo.set('No se pudo obtener tu ubicación; marca el punto tocando el mapa.');
    }
  }

  async registrar() {
    if (this.faltante()) return;
    this.enviando.set(true);
    this.error.set(null);
    try {
      await this.auth.registrarNegocio({
        empresaCodigo: this.empresa().trim().toLowerCase(),
        usuario: this.usuario().trim().toLowerCase(),
        pin: this.pin(),
        nombre: this.nombre().trim(),
        telefono: this.telefono().trim(),
        email: this.email().trim() || null,
        negocio: { nombre: this.negocio().trim(), direccion: this.direccion().trim(), colonia: this.colonia().trim(), codigoPostal: this.cp() || null, ubicacion: this.ubicacion()! },
      });
      await this.router.navigateByUrl('/m/negocio');
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.enviando.set(false);
    }
  }
}
