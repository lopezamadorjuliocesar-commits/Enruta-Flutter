// Mi cuenta (operador y negocio): datos personales, licencia del operador, datos del negocio y PIN.
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { LucideAngularModule, LocateFixed } from 'lucide-angular';
import { mensajeError } from '../core/api';
import { ActualizarCuentaSolicitud, Coordenadas, CuentaRespuesta } from '../core/models';
import { AuthService } from '../core/services/auth.service';
import { CuentaService } from '../core/services/cuenta.service';
import { GeoService } from '../core/services/geo.service';
import { EstadoComponent } from '../shared/estado.component';
import { MapComponent, MapPin } from '../shared/map.component';
import { PillComponent } from '../shared/pill.component';
import { ScreenComponent } from './screen.component';

interface Form {
  nombre: string;
  email: string;
  telefono: string;
  rfc: string;
  curp: string;
  domicilio: string;
  licenciaNumero: string;
  licenciaTipo: string;
  licenciaVigencia: string;
  nNombre: string;
  nDireccion: string;
  nColonia: string;
  nCp: string;
  nContacto: string;
  nTelefono: string;
  nCierre: string;
  nRfc: string;
  nEmail: string;
  nUbicacion: Coordenadas | null;
}

@Component({
  selector: 'app-cuenta',
  standalone: true,
  imports: [ScreenComponent, EstadoComponent, MapComponent, PillComponent, LucideAngularModule],
  host: { class: 'route-host' },
  template: `
    <app-screen title="Mi cuenta" [sub]="cuenta()?.empresa?.nombre ?? ''" [tabs]="esNegocio() ? 'negocio' : 'repartidor'" [tone]="esNegocio() ? 'client' : ''" [salir]="true" [actions]="!!cuenta()">
      <app-estado [cargando]="cargando()" [error]="error()" [desdeCache]="desdeCache()" (reintentar)="cargar()" />

      @if (cuenta(); as c) {
        <div class="card">
          <div class="row"><span class="v sp">{{ c.usuario.usuario }}</span><app-pill tone="blue">{{ rolTexto() }}</app-pill></div>
          @if (c.cliente?.registroPendiente) { <p class="k">Tu registro está en revisión por el distribuidor.</p> }
        </div>

        <p class="section-label">Datos personales</p>
        <div class="field"><label for="nom">Nombre completo</label><input id="nom" class="input" [value]="f().nombre" (input)="set('nombre', $any($event.target).value)" /></div>
        <div class="field"><label for="tel">Teléfono</label><input id="tel" class="input" inputmode="tel" [value]="f().telefono" (input)="set('telefono', $any($event.target).value)" /></div>
        <div class="field"><label for="mail">Correo</label><input id="mail" class="input" type="email" [value]="f().email" (input)="set('email', $any($event.target).value)" /></div>

        @if (esOperador()) {
          <p class="section-label">Datos de operador (Carta Porte / SICT)</p>
          <div class="field"><label for="rfc">RFC</label><input id="rfc" class="input" autocapitalize="characters" maxlength="13" [value]="f().rfc" (input)="set('rfc', $any($event.target).value.toUpperCase())" /></div>
          <div class="field"><label for="curp">CURP</label><input id="curp" class="input" autocapitalize="characters" maxlength="18" [value]="f().curp" (input)="set('curp', $any($event.target).value.toUpperCase())" /></div>
          <div class="field"><label for="dom">Domicilio</label><input id="dom" class="input" [value]="f().domicilio" (input)="set('domicilio', $any($event.target).value)" /></div>
          <div class="row">
            <div class="field sp"><label for="lic">Núm. de licencia federal</label><input id="lic" class="input" [value]="f().licenciaNumero" (input)="set('licenciaNumero', $any($event.target).value)" /></div>
            <div class="field" style="width: 90px"><label for="lt">Tipo</label><input id="lt" class="input" maxlength="5" [value]="f().licenciaTipo" (input)="set('licenciaTipo', $any($event.target).value.toUpperCase())" /></div>
          </div>
          <div class="field"><label for="lv">Vigencia de la licencia</label><input id="lv" class="input" type="date" [value]="f().licenciaVigencia" (change)="set('licenciaVigencia', $any($event.target).value)" /></div>
        }

        @if (esNegocio()) {
          <p class="section-label">Datos del negocio</p>
          <div class="field"><label for="nn">Nombre del negocio</label><input id="nn" class="input" [value]="f().nNombre" (input)="set('nNombre', $any($event.target).value)" /></div>
          <div class="field"><label for="nd">Calle y número</label><input id="nd" class="input" [value]="f().nDireccion" (input)="set('nDireccion', $any($event.target).value)" /></div>
          <div class="row">
            <div class="field sp"><label for="nc">Colonia</label><input id="nc" class="input" [value]="f().nColonia" (input)="set('nColonia', $any($event.target).value)" /></div>
            <div class="field" style="width: 110px"><label for="ncp">C.P.</label><input id="ncp" class="input" inputmode="numeric" maxlength="5" [value]="f().nCp" (input)="set('nCp', $any($event.target).value)" /></div>
          </div>
          <div class="row">
            <div class="field sp"><label for="nct">Persona que recibe</label><input id="nct" class="input" [value]="f().nContacto" (input)="set('nContacto', $any($event.target).value)" /></div>
            <div class="field" style="width: 120px"><label for="nci">Cierra a las</label><input id="nci" class="input" type="time" [value]="f().nCierre" (change)="set('nCierre', $any($event.target).value)" /></div>
          </div>
          <div class="field"><label for="ntl">Teléfono del negocio</label><input id="ntl" class="input" inputmode="tel" [value]="f().nTelefono" (input)="set('nTelefono', $any($event.target).value)" /></div>
          <div class="row">
            <div class="field sp"><label for="nrfc">RFC (para facturar)</label><input id="nrfc" class="input" maxlength="13" [value]="f().nRfc" (input)="set('nRfc', $any($event.target).value.toUpperCase())" /></div>
          </div>
          <div class="field"><label for="nml">Correo de facturación</label><input id="nml" class="input" type="email" [value]="f().nEmail" (input)="set('nEmail', $any($event.target).value)" /></div>
          <div class="field">
            <div class="row"><span class="k sp" style="font-weight: 600">Ubicación del negocio</span>
              <button type="button" class="link" (click)="usarMiUbicacion()"><lucide-icon [img]="LocateIcon" [size]="14" />Usar mi ubicación</button></div>
            <app-map style="height: 180px" [pins]="pinNegocio()" (mapClick)="set('nUbicacion', $event)" label="Ubicación del negocio" />
          </div>
        }

        @if (guardarError()) { <p class="form-error" role="alert">{{ guardarError() }}</p> }
        @if (guardado()) { <p class="aviso-ok" role="status">Datos guardados.</p> }

        <p class="section-label">Cambiar PIN</p>
        <div class="row">
          <input class="input input--pin sp" type="password" inputmode="numeric" maxlength="4" placeholder="Actual" aria-label="PIN actual" [value]="pinActual()" (input)="pinActual.set(digitos($any($event.target).value))" />
          <input class="input input--pin sp" type="password" inputmode="numeric" maxlength="4" placeholder="Nuevo" aria-label="PIN nuevo" [value]="pinNuevo()" (input)="pinNuevo.set(digitos($any($event.target).value))" />
          <button type="button" class="btn btn--ghost" style="width: 100px; min-height: 46px" [disabled]="pinActual().length !== 4 || pinNuevo().length !== 4 || cambiandoPin()" (click)="cambiarPin()">Cambiar</button>
        </div>
        @if (pinMensaje()) { <p class="k" role="status">{{ pinMensaje() }}</p> }
      }

      <div data-actions class="contents">
        <button type="button" class="btn" style="flex: 1" [disabled]="guardando() || !!invalido()" (click)="guardar()">{{ guardando() ? 'Guardando…' : 'Guardar cambios' }}</button>
      </div>
    </app-screen>
  `,
})
export class CuentaComponent implements OnInit {
  private svc = inject(CuentaService);
  private auth = inject(AuthService);
  private geo = inject(GeoService);
  readonly LocateIcon = LocateFixed;

  cargando = signal(true);
  error = signal<string | null>(null);
  desdeCache = signal(false);
  cuenta = signal<CuentaRespuesta | null>(null);
  f = signal<Form>(this.vacio());
  guardando = signal(false);
  guardado = signal(false);
  guardarError = signal<string | null>(null);
  pinActual = signal('');
  pinNuevo = signal('');
  cambiandoPin = signal(false);
  pinMensaje = signal<string | null>(null);

  esOperador = computed(() => this.auth.rol() === 'REPARTIDOR');
  esNegocio = computed(() => this.auth.rol() === 'NEGOCIO');
  rolTexto = computed(() => ({ REPARTIDOR: 'Operador', NEGOCIO: 'Negocio', SUPERVISOR: 'Supervisor', ADMIN: 'Administrador' })[this.auth.rol() ?? 'NEGOCIO']);
  pinNegocio = computed<MapPin[]>(() => {
    const u = this.f().nUbicacion;
    return u ? [{ id: 'n', ubicacion: u, label: '●', status: 'next', title: this.f().nNombre }] : [];
  });
  invalido = computed(() => {
    const f = this.f();
    if (f.nombre.trim().length < 3) return 'Escribe tu nombre';
    if (this.esNegocio() && (f.nNombre.trim().length < 2 || f.nDireccion.trim().length < 3 || !f.nUbicacion)) return 'Completa los datos del negocio';
    return null;
  });

  ngOnInit() {
    void this.cargar();
  }

  private vacio(): Form {
    return {
      nombre: '', email: '', telefono: '', rfc: '', curp: '', domicilio: '', licenciaNumero: '', licenciaTipo: '', licenciaVigencia: '',
      nNombre: '', nDireccion: '', nColonia: '', nCp: '', nContacto: '', nTelefono: '', nCierre: '', nRfc: '', nEmail: '', nUbicacion: null,
    };
  }

  private llenar(c: CuentaRespuesta) {
    const u = c.usuario;
    const n = c.cliente;
    this.f.set({
      nombre: u.nombre, email: u.email ?? '', telefono: u.telefono ?? '', rfc: u.rfc ?? '', curp: u.curp ?? '', domicilio: u.domicilio ?? '',
      licenciaNumero: u.licenciaNumero ?? '', licenciaTipo: u.licenciaTipo ?? '', licenciaVigencia: u.licenciaVigencia ?? '',
      nNombre: n?.nombre ?? '', nDireccion: n?.direccion ?? '', nColonia: n?.colonia ?? '', nCp: n?.codigoPostal ?? '', nContacto: n?.contactoNombre ?? '',
      nTelefono: n?.contactoTelefono ?? '', nCierre: n?.horaCierre ?? '', nRfc: n?.rfc ?? '', nEmail: n?.email ?? '', nUbicacion: n?.ubicacion ?? null,
    });
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const r = await this.svc.cargar();
      this.cuenta.set(r.datos);
      this.desdeCache.set(r.desdeCache);
      this.llenar(r.datos);
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  set<K extends keyof Form>(campo: K, valor: Form[K]) {
    this.f.update((f) => ({ ...f, [campo]: valor }));
    this.guardado.set(false);
  }
  digitos(v: string) {
    return v.replace(/\D/g, '').slice(0, 4);
  }

  async usarMiUbicacion() {
    const l = await this.geo.obtener(10_000);
    if (l) this.set('nUbicacion', l.ubicacion);
  }

  async guardar() {
    if (this.invalido()) return;
    const f = this.f();
    const v = (s: string) => s.trim() || null;
    const sol: ActualizarCuentaSolicitud = { nombre: f.nombre.trim(), email: v(f.email), telefono: v(f.telefono) };
    if (this.esOperador()) {
      Object.assign(sol, {
        rfc: v(f.rfc), curp: v(f.curp), domicilio: v(f.domicilio), licenciaNumero: v(f.licenciaNumero), licenciaTipo: v(f.licenciaTipo), licenciaVigencia: v(f.licenciaVigencia),
      });
    }
    if (this.esNegocio()) {
      sol.negocio = {
        nombre: f.nNombre.trim(), direccion: f.nDireccion.trim(), colonia: f.nColonia.trim(), codigoPostal: v(f.nCp), ubicacion: f.nUbicacion!,
        contactoNombre: f.nContacto.trim(), contactoTelefono: f.nTelefono.trim(), horaCierre: v(f.nCierre), rfc: v(f.nRfc), email: v(f.nEmail),
      };
    }
    this.guardando.set(true);
    this.guardarError.set(null);
    try {
      const r = await this.svc.guardar(sol);
      this.cuenta.set(r);
      this.llenar(r);
      this.guardado.set(true);
    } catch (e) {
      this.guardarError.set(mensajeError(e));
    } finally {
      this.guardando.set(false);
    }
  }

  async cambiarPin() {
    this.cambiandoPin.set(true);
    this.pinMensaje.set(null);
    try {
      await this.svc.cambiarPin(this.pinActual(), this.pinNuevo());
      this.pinMensaje.set('PIN actualizado.');
      this.pinActual.set('');
      this.pinNuevo.set('');
    } catch (e) {
      this.pinMensaje.set(mensajeError(e));
    } finally {
      this.cambiandoPin.set(false);
    }
  }
}
