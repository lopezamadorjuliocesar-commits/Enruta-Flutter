// Administración de clientes: alta, edición, baja lógica y reactivación. Ubicación con clic en el mapa.
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { LucideAngularModule, Plus } from 'lucide-angular';
import { mensajeError } from '../core/api';
import { ClienteAdmin, Coordenadas, GuardarClienteSolicitud } from '../core/models';
import { AdminService } from '../core/services/admin.service';
import { EstadoComponent } from '../shared/estado.component';
import { MapComponent, MapPin } from '../shared/map.component';
import { MoneyPipe } from '../shared/money.pipe';
import { PillComponent } from '../shared/pill.component';
import { PaginaComponent } from './pagina.component';

const DIAS = [
  { id: 'L', etiqueta: 'Lu' }, { id: 'M', etiqueta: 'Ma' }, { id: 'X', etiqueta: 'Mi' }, { id: 'J', etiqueta: 'Ju' },
  { id: 'V', etiqueta: 'Vi' }, { id: 'S', etiqueta: 'Sá' }, { id: 'D', etiqueta: 'Do' },
];

interface Form {
  codigo: string;
  nombre: string;
  direccion: string;
  colonia: string;
  canal: string;
  diasVisita: string[];
  horaCierre: string;
  contactoNombre: string;
  contactoTelefono: string;
  limitePesos: string;
  ubicacion: Coordenadas | null;
  rfc: string;
  email: string;
  codigoPostal: string;
}
const VACIO: Form = {
  codigo: '', nombre: '', direccion: '', colonia: '', canal: 'Tienda tradicional', diasVisita: [], horaCierre: '',
  contactoNombre: '', contactoTelefono: '', limitePesos: '0', ubicacion: null, rfc: '', email: '', codigoPostal: '',
};

@Component({
  selector: 'app-clientes-admin',
  standalone: true,
  imports: [PaginaComponent, EstadoComponent, PillComponent, MoneyPipe, MapComponent, LucideAngularModule],
  template: `
    <app-pagina titulo="Clientes">
      <button data-acciones type="button" class="btn btn--sm" (click)="abrir(null)"><lucide-icon [img]="PlusIcon" [size]="16" />Nuevo cliente</button>

      <div class="toolbar">
        <div class="field sp"><label for="q">Buscar</label><input id="q" class="input" placeholder="Nombre, código o dirección" [value]="q()" (input)="buscar($any($event.target).value)" /></div>
        <label class="row" style="gap: 6px; padding-bottom: 12px"><input type="checkbox" [checked]="inactivos()" (change)="inactivos.set($any($event.target).checked); cargar()" />Mostrar dados de baja</label>
        <label class="row" style="gap: 6px; padding-bottom: 12px"><input type="checkbox" [checked]="pendientes()" (change)="pendientes.set($any($event.target).checked); cargar()" />Sólo por aprobar</label>
      </div>
      <app-estado [cargando]="cargando()" [error]="error()" (reintentar)="cargar()" />
      @if (avisoError()) { <p class="form-error" role="alert">{{ avisoError() }}</p> }

      @if (!cargando() && !error()) {
        <div class="tabla-wrap">
          <table class="tabla">
            <thead><tr><th>Código</th><th>Cliente</th><th>Dirección</th><th>Visita</th><th class="num">Saldo</th><th class="num">Límite</th><th>Estado</th><th></th></tr></thead>
            <tbody>
              @for (c of clientes(); track c.id) {
                <tr [class.inactivo]="!c.activo">
                  <td>{{ c.codigo }}</td>
                  <td><b>{{ c.nombre }}</b><div class="k">{{ c.contactoNombre }} {{ c.contactoTelefono }}</div></td>
                  <td>{{ c.direccion }}<div class="k">{{ c.colonia }}</div></td>
                  <td>{{ c.diasVisita.join(' ') || '—' }}</td>
                  <td class="num" [class.neg]="c.saldoCentavos > 0">{{ c.saldoCentavos | money }}</td>
                  <td class="num">{{ c.limiteCreditoCentavos | money }}</td>
                  <td>
                    @if (c.registroPendiente) { <app-pill tone="wait">Por aprobar</app-pill> }
                    @else { <app-pill [tone]="c.activo ? 'ok' : 'bad'">{{ c.activo ? 'Activo' : 'Baja' }}</app-pill> }
                  </td>
                  <td class="acciones">
                    @if (c.registroPendiente) { <button type="button" class="btn btn--sm" (click)="aprobar(c)">Aprobar</button> }
                    <button type="button" class="btn btn--ghost btn--sm" (click)="abrir(c)">Editar</button>
                    @if (c.activo) {
                      <button type="button" class="btn btn--ghost btn--sm" (click)="baja(c)">Dar de baja</button>
                    } @else {
                      <button type="button" class="btn btn--ghost btn--sm" (click)="reactivar(c)">Reactivar</button>
                    }
                  </td>
                </tr>
              } @empty {
                <tr><td colspan="8" class="k">No hay clientes que coincidan.</td></tr>
              }
            </tbody>
          </table>
        </div>
      }
    </app-pagina>

    @if (editando() !== undefined) {
      <div class="modal">
        <div class="modal__caja" role="dialog" aria-modal="true" [attr.aria-label]="editando() ? 'Editar cliente' : 'Nuevo cliente'">
          <h2 class="v" style="font-size: 18px">{{ editando() ? 'Editar ' + editando()!.nombre : 'Nuevo cliente' }}</h2>
          <div class="form-grid">
            <div class="field"><label for="nombre">Nombre comercial</label><input id="nombre" class="input" [value]="f().nombre" (input)="set('nombre', $any($event.target).value)" /></div>
            <div class="field"><label for="codigo">Código (vacío = automático)</label><input id="codigo" class="input" [value]="f().codigo" (input)="set('codigo', $any($event.target).value)" /></div>
            <div class="field"><label for="dir">Dirección</label><input id="dir" class="input" [value]="f().direccion" (input)="set('direccion', $any($event.target).value)" /></div>
            <div class="field"><label for="col">Colonia</label><input id="col" class="input" [value]="f().colonia" (input)="set('colonia', $any($event.target).value)" /></div>
            <div class="field"><label for="canal">Canal</label><input id="canal" class="input" [value]="f().canal" (input)="set('canal', $any($event.target).value)" /></div>
            <div class="field"><label for="cierre">Hora de cierre</label><input id="cierre" type="time" class="input" [value]="f().horaCierre" (change)="set('horaCierre', $any($event.target).value)" /></div>
            <div class="field"><label for="cnom">Contacto</label><input id="cnom" class="input" [value]="f().contactoNombre" (input)="set('contactoNombre', $any($event.target).value)" /></div>
            <div class="field"><label for="ctel">Teléfono</label><input id="ctel" class="input" inputmode="tel" [value]="f().contactoTelefono" (input)="set('contactoTelefono', $any($event.target).value)" /></div>
            <div class="field"><label for="rfc">RFC</label><input id="rfc" class="input" maxlength="13" [value]="f().rfc" (input)="set('rfc', $any($event.target).value.toUpperCase())" /></div>
            <div class="field"><label for="mail">Correo</label><input id="mail" type="email" class="input" [value]="f().email" (input)="set('email', $any($event.target).value)" /></div>
            <div class="field"><label for="cp">Código postal</label><input id="cp" class="input" inputmode="numeric" maxlength="5" [value]="f().codigoPostal" (input)="set('codigoPostal', $any($event.target).value)" /></div>
            <div class="field"><label for="lim">Límite de crédito (MXN)</label><input id="lim" type="number" min="0" step="0.01" class="input" [value]="f().limitePesos" (input)="set('limitePesos', $any($event.target).value)" /></div>
            <div class="field">
              <span class="k" style="font-weight: 600">Días de visita</span>
              <div class="row" style="flex-wrap: wrap; gap: 6px">
                @for (d of dias; track d.id) {
                  <button type="button" class="chip" [class.chip--on]="f().diasVisita.includes(d.id)" [attr.aria-pressed]="f().diasVisita.includes(d.id)" (click)="toggleDia(d.id)">{{ d.etiqueta }}</button>
                }
              </div>
            </div>
            <div class="field span-2 mapa-picker">
              <span class="k" style="font-weight: 600">Ubicación · haz clic en el mapa para marcar el negocio</span>
              <app-map [pins]="pinUbicacion()" (mapClick)="set('ubicacion', $event)" label="Ubicación del cliente" />
              <span class="k">{{ f().ubicacion ? 'Lat ' + f().ubicacion!.lat.toFixed(6) + ' · Lng ' + f().ubicacion!.lng.toFixed(6) : 'Sin ubicación marcada' }}</span>
            </div>
          </div>
          @if (formError()) { <p class="form-error" role="alert">{{ formError() }}</p> }
          <div class="row">
            <span class="k sp">{{ validacion() }}</span>
            <button type="button" class="btn btn--ghost btn--sm" (click)="editando.set(undefined)">Cancelar</button>
            <button type="button" class="btn btn--sm" [disabled]="!!validacion() || guardando()" (click)="guardar()">{{ guardando() ? 'Guardando…' : 'Guardar' }}</button>
          </div>
        </div>
      </div>
    }
  `,
})
export class ClientesAdminComponent implements OnInit {
  private admin = inject(AdminService);
  readonly PlusIcon = Plus;
  readonly dias = DIAS;

  cargando = signal(true);
  error = signal<string | null>(null);
  avisoError = signal<string | null>(null);
  q = signal('');
  inactivos = signal(false);
  pendientes = signal(false);
  clientes = signal<ClienteAdmin[]>([]);
  private temporizador: ReturnType<typeof setTimeout> | null = null;

  /** undefined = cerrado · null = nuevo · cliente = edición */
  editando = signal<ClienteAdmin | null | undefined>(undefined);
  f = signal<Form>({ ...VACIO });
  guardando = signal(false);
  formError = signal<string | null>(null);

  pinUbicacion = computed<MapPin[]>(() => {
    const u = this.f().ubicacion;
    return u ? [{ id: 'cliente', ubicacion: u, label: '●', status: 'next', title: this.f().nombre || 'Cliente' }] : [];
  });
  validacion = computed(() => {
    const f = this.f();
    if (f.nombre.trim().length < 2) return 'Escribe el nombre del cliente.';
    if (f.direccion.trim().length < 3) return 'Escribe la dirección.';
    if (!f.ubicacion) return 'Marca la ubicación en el mapa.';
    return '';
  });

  ngOnInit() {
    void this.cargar();
  }

  buscar(texto: string) {
    this.q.set(texto);
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = setTimeout(() => void this.cargar(), 300);
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set(null);
    try {
      this.clientes.set(await this.admin.clientes(this.q().trim() || undefined, this.inactivos(), this.pendientes()));
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  set<K extends keyof Form>(campo: K, valor: Form[K]) {
    this.f.update((f) => ({ ...f, [campo]: valor }));
  }
  toggleDia(d: string) {
    this.f.update((f) => ({ ...f, diasVisita: f.diasVisita.includes(d) ? f.diasVisita.filter((x) => x !== d) : [...f.diasVisita, d] }));
  }

  abrir(c: ClienteAdmin | null) {
    this.formError.set(null);
    this.f.set(
      c
        ? {
            codigo: c.codigo, nombre: c.nombre, direccion: c.direccion, colonia: c.colonia, canal: c.canal, diasVisita: [...c.diasVisita],
            horaCierre: c.horaCierre ?? '', contactoNombre: c.contactoNombre, contactoTelefono: c.contactoTelefono,
            limitePesos: (c.limiteCreditoCentavos / 100).toFixed(2), ubicacion: c.ubicacion,
            rfc: c.rfc ?? '', email: c.email ?? '', codigoPostal: c.codigoPostal ?? '',
          }
        : { ...VACIO },
    );
    this.editando.set(c);
  }

  private solicitud(): GuardarClienteSolicitud {
    const f = this.f();
    return {
      codigo: f.codigo.trim() || null,
      nombre: f.nombre.trim(),
      direccion: f.direccion.trim(),
      colonia: f.colonia.trim(),
      ubicacion: f.ubicacion!,
      canal: f.canal.trim() || 'Tienda tradicional',
      diasVisita: ['L', 'M', 'X', 'J', 'V', 'S', 'D'].filter((d) => f.diasVisita.includes(d)),
      horaCierre: f.horaCierre || null,
      contactoNombre: f.contactoNombre.trim(),
      contactoTelefono: f.contactoTelefono.trim(),
      limiteCreditoCentavos: Math.max(0, Math.round((parseFloat(f.limitePesos) || 0) * 100)),
      rfc: f.rfc.trim() || null,
      email: f.email.trim() || null,
      codigoPostal: f.codigoPostal.trim() || null,
    };
  }

  async aprobar(c: ClienteAdmin) {
    this.avisoError.set(null);
    try {
      await this.admin.aprobarCliente(c.id);
      await this.cargar();
    } catch (e) {
      this.avisoError.set(mensajeError(e));
    }
  }

  async guardar() {
    if (this.validacion()) return;
    this.guardando.set(true);
    this.formError.set(null);
    try {
      const c = this.editando();
      if (c) await this.admin.actualizarCliente(c.id, this.solicitud());
      else await this.admin.crearCliente(this.solicitud());
      this.editando.set(undefined);
      await this.cargar();
    } catch (e) {
      this.formError.set(mensajeError(e));
    } finally {
      this.guardando.set(false);
    }
  }

  async baja(c: ClienteAdmin) {
    if (!confirm(`¿Dar de baja a ${c.nombre}? Se conserva su historial y su usuario de negocio queda desactivado.`)) return;
    this.avisoError.set(null);
    try {
      await this.admin.bajaCliente(c.id);
      await this.cargar();
    } catch (e) {
      this.avisoError.set(mensajeError(e));
    }
  }

  async reactivar(c: ClienteAdmin) {
    this.avisoError.set(null);
    try {
      await this.admin.actualizarCliente(c.id, {
        codigo: c.codigo, nombre: c.nombre, direccion: c.direccion, colonia: c.colonia, ubicacion: c.ubicacion, canal: c.canal,
        diasVisita: c.diasVisita, horaCierre: c.horaCierre, contactoNombre: c.contactoNombre, contactoTelefono: c.contactoTelefono,
        limiteCreditoCentavos: c.limiteCreditoCentavos, rfc: c.rfc, email: c.email, codigoPostal: c.codigoPostal, activo: true,
      });
      await this.cargar();
    } catch (e) {
      this.avisoError.set(mensajeError(e));
    }
  }
}
