// Catálogo: productos, unidades y motivos (alta, edición, baja y reactivación).
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { LucideAngularModule, Plus } from 'lucide-angular';
import { mensajeError } from '../core/api';
import { MotivoAdmin, ProductoAdmin, TipoMotivo, UnidadAdmin } from '../core/models';
import { AdminService } from '../core/services/admin.service';
import { EstadoComponent } from '../shared/estado.component';
import { MoneyPipe } from '../shared/money.pipe';
import { PillComponent } from '../shared/pill.component';
import { PaginaComponent } from './pagina.component';

type Pestana = 'productos' | 'unidades' | 'motivos';
const TIPOS: { id: TipoMotivo; etiqueta: string }[] = [
  { id: 'DIFERENCIA_PRODUCTO', etiqueta: 'Faltante / diferencia de carga' },
  { id: 'NO_ENTREGA', etiqueta: 'No entrega' },
  { id: 'INCIDENCIA', etiqueta: 'Incidencia del cliente' },
];

interface Form {
  id: string | null;
  // producto
  sku: string;
  nombre: string;
  precioPesos: string;
  // unidad
  placa: string;
  kilometraje: string;
  claveProdServSat: string;
  claveUnidadSat: string;
  pesoKg: string;
  // SICT
  permisoSict: string;
  numPermisoSict: string;
  configVehicular: string;
  pesoBruto: string;
  anio: string;
  aseguradora: string;
  poliza: string;
  polizaVigencia: string;
  // motivo
  tipo: TipoMotivo;
  descripcion: string;
  orden: string;
}
const VACIO: Form = {
  id: null, sku: '', nombre: '', precioPesos: '', placa: '', kilometraje: '0', tipo: 'NO_ENTREGA', descripcion: '', orden: '100',
  claveProdServSat: '', claveUnidadSat: 'XBX', pesoKg: '0',
  permisoSict: '', numPermisoSict: '', configVehicular: '', pesoBruto: '', anio: '', aseguradora: '', poliza: '', polizaVigencia: '',
};

@Component({
  selector: 'app-catalogo-admin',
  standalone: true,
  imports: [PaginaComponent, EstadoComponent, PillComponent, MoneyPipe, LucideAngularModule],
  template: `
    <app-pagina titulo="Catálogo">
      <button data-acciones type="button" class="btn btn--sm" (click)="abrir()"><lucide-icon [img]="PlusIcon" [size]="16" />{{ textoNuevo() }}</button>

      <div class="row">
        <button type="button" class="chip" [class.chip--on]="tab() === 'productos'" (click)="tab.set('productos')">Productos</button>
        <button type="button" class="chip" [class.chip--on]="tab() === 'unidades'" (click)="tab.set('unidades')">Unidades</button>
        <button type="button" class="chip" [class.chip--on]="tab() === 'motivos'" (click)="tab.set('motivos')">Motivos</button>
      </div>
      <app-estado [cargando]="cargando()" [error]="error()" (reintentar)="cargar()" />
      @if (avisoError()) { <p class="form-error" role="alert">{{ avisoError() }}</p> }

      @if (!cargando() && !error()) {
        <div class="tabla-wrap">
          @switch (tab()) {
            @case ('productos') {
              <table class="tabla">
                <thead><tr><th>SKU</th><th>Producto</th><th class="num">Precio por caja</th><th>Clave SAT</th><th class="num">Kg/caja</th><th>Estado</th><th></th></tr></thead>
                <tbody>
                  @for (p of productos(); track p.id) {
                    <tr [class.inactivo]="!p.activo">
                      <td>{{ p.sku }}</td><td><b>{{ p.nombre }}</b></td><td class="num">{{ p.precioCajaCentavos | money }}</td>
                      <td>{{ p.claveProdServSat || '—' }} · {{ p.claveUnidadSat }}</td><td class="num">{{ p.pesoKgCaja }}</td>
                      <td><app-pill [tone]="p.activo ? 'ok' : 'bad'">{{ p.activo ? 'Activo' : 'Baja' }}</app-pill></td>
                      <td class="acciones">
                        <button type="button" class="btn btn--ghost btn--sm" (click)="editarProducto(p)">Editar</button>
                        <button type="button" class="btn btn--ghost btn--sm" (click)="alternar('productos', p.id, p.activo)">{{ p.activo ? 'Dar de baja' : 'Reactivar' }}</button>
                      </td>
                    </tr>
                  } @empty { <tr><td colspan="7" class="k">Sin productos.</td></tr> }
                </tbody>
              </table>
            }
            @case ('unidades') {
              <table class="tabla">
                <thead><tr><th>Placa</th><th>Unidad</th><th class="num">Kilometraje</th><th>SICT</th><th>Póliza RC</th><th>Estado</th><th></th></tr></thead>
                <tbody>
                  @for (u of unidades(); track u.id) {
                    <tr [class.inactivo]="!u.activo">
                      <td>{{ u.placa }}</td><td><b>{{ u.nombre }}</b></td><td class="num">{{ u.kilometraje.toLocaleString('es-MX') }} km</td>
                      <td>{{ u.permisoSict || '—' }} · {{ u.configVehicular || '—' }}</td>
                      <td>{{ u.polizaRespCivil || '—' }}{{ u.polizaVigencia ? ' · vence ' + u.polizaVigencia : '' }}</td>
                      <td><app-pill [tone]="u.activo ? 'ok' : 'bad'">{{ u.activo ? 'Activa' : 'Baja' }}</app-pill></td>
                      <td class="acciones">
                        <button type="button" class="btn btn--ghost btn--sm" (click)="editarUnidad(u)">Editar</button>
                        <button type="button" class="btn btn--ghost btn--sm" (click)="alternar('unidades', u.id, u.activo)">{{ u.activo ? 'Dar de baja' : 'Reactivar' }}</button>
                      </td>
                    </tr>
                  } @empty { <tr><td colspan="7" class="k">Sin unidades.</td></tr> }
                </tbody>
              </table>
            }
            @case ('motivos') {
              <table class="tabla">
                <thead><tr><th>Tipo</th><th>Motivo</th><th class="num">Orden</th><th>Estado</th><th></th></tr></thead>
                <tbody>
                  @for (m of motivos(); track m.id) {
                    <tr [class.inactivo]="!m.activo">
                      <td>{{ tipoTexto(m.tipo) }}</td><td><b>{{ m.descripcion }}</b></td><td class="num">{{ m.orden }}</td>
                      <td><app-pill [tone]="m.activo ? 'ok' : 'bad'">{{ m.activo ? 'Activo' : 'Baja' }}</app-pill></td>
                      <td class="acciones">
                        <button type="button" class="btn btn--ghost btn--sm" (click)="editarMotivo(m)">Editar</button>
                        <button type="button" class="btn btn--ghost btn--sm" (click)="alternar('motivos', m.id, m.activo)">{{ m.activo ? 'Dar de baja' : 'Reactivar' }}</button>
                      </td>
                    </tr>
                  } @empty { <tr><td colspan="5" class="k">Sin motivos.</td></tr> }
                </tbody>
              </table>
            }
          }
        </div>
        @if (tab() === 'productos') {
          <p class="k">Cambiar un precio afecta sólo a los pedidos nuevos; los ya creados conservan su precio.</p>
        }
      }
    </app-pagina>

    @if (abierto()) {
      <div class="modal">
        <div class="modal__caja modal__caja--sm" role="dialog" aria-modal="true" [attr.aria-label]="tituloForm()">
          <h2 class="v" style="font-size: 18px">{{ tituloForm() }}</h2>
          @switch (tab()) {
            @case ('productos') {
              <div class="field"><label for="sku">SKU</label><input id="sku" class="input" [value]="f().sku" (input)="set('sku', $any($event.target).value)" /></div>
              <div class="field"><label for="nom">Nombre</label><input id="nom" class="input" [value]="f().nombre" (input)="set('nombre', $any($event.target).value)" /></div>
              <div class="field"><label for="pre">Precio por caja (MXN)</label><input id="pre" type="number" min="0" step="0.01" class="input" [value]="f().precioPesos" (input)="set('precioPesos', $any($event.target).value)" /></div>
              <p class="k" style="font-weight: 600">Carta Porte</p>
              <div class="field"><label for="csat">Clave producto/servicio SAT (8 dígitos)</label><input id="csat" class="input" inputmode="numeric" maxlength="8" placeholder="50181900" [value]="f().claveProdServSat" (input)="set('claveProdServSat', $any($event.target).value)" /></div>
              <div class="row">
                <div class="field sp"><label for="cuni">Clave de unidad SAT</label><input id="cuni" class="input" maxlength="5" [value]="f().claveUnidadSat" (input)="set('claveUnidadSat', $any($event.target).value.toUpperCase())" /></div>
                <div class="field sp"><label for="peso">Peso por caja (kg)</label><input id="peso" type="number" min="0" step="0.1" class="input" [value]="f().pesoKg" (input)="set('pesoKg', $any($event.target).value)" /></div>
              </div>
            }
            @case ('unidades') {
              <div class="field"><label for="unom">Nombre</label><input id="unom" class="input" placeholder="Camioneta 3.5T" [value]="f().nombre" (input)="set('nombre', $any($event.target).value)" /></div>
              <div class="field"><label for="placa">Placa</label><input id="placa" class="input" [value]="f().placa" (input)="set('placa', $any($event.target).value)" /></div>
              <div class="field"><label for="km">Kilometraje</label><input id="km" type="number" min="0" class="input" [value]="f().kilometraje" (input)="set('kilometraje', $any($event.target).value)" /></div>
              <p class="k" style="font-weight: 600">Datos SICT y seguro (Carta Porte)</p>
              <div class="row">
                <div class="field sp"><label for="perm">Tipo de permiso SICT</label><input id="perm" class="input" placeholder="TPAF01" [value]="f().permisoSict" (input)="set('permisoSict', $any($event.target).value.toUpperCase())" /></div>
                <div class="field sp"><label for="nperm">Núm. de permiso</label><input id="nperm" class="input" [value]="f().numPermisoSict" (input)="set('numPermisoSict', $any($event.target).value)" /></div>
              </div>
              <div class="row">
                <div class="field sp"><label for="cfg">Configuración vehicular</label><input id="cfg" class="input" placeholder="C2, VL…" [value]="f().configVehicular" (input)="set('configVehicular', $any($event.target).value.toUpperCase())" /></div>
                <div class="field sp"><label for="pbv">Peso bruto vehicular (t)</label><input id="pbv" type="number" min="0" step="0.1" class="input" [value]="f().pesoBruto" (input)="set('pesoBruto', $any($event.target).value)" /></div>
                <div class="field sp"><label for="anio">Año modelo</label><input id="anio" type="number" min="1950" class="input" [value]="f().anio" (input)="set('anio', $any($event.target).value)" /></div>
              </div>
              <div class="field"><label for="aseg">Aseguradora (responsabilidad civil)</label><input id="aseg" class="input" [value]="f().aseguradora" (input)="set('aseguradora', $any($event.target).value)" /></div>
              <div class="row">
                <div class="field sp"><label for="pol">Póliza</label><input id="pol" class="input" [value]="f().poliza" (input)="set('poliza', $any($event.target).value)" /></div>
                <div class="field sp"><label for="pv">Vigencia</label><input id="pv" type="date" class="input" [value]="f().polizaVigencia" (change)="set('polizaVigencia', $any($event.target).value)" /></div>
              </div>
            }
            @case ('motivos') {
              <div class="field">
                <label for="tipo">Tipo</label>
                <select id="tipo" class="select" [disabled]="!!f().id" [value]="f().tipo" (change)="set('tipo', $any($event.target).value)">
                  @for (t of tipos; track t.id) { <option [value]="t.id">{{ t.etiqueta }}</option> }
                </select>
              </div>
              <div class="field"><label for="desc">Descripción</label><input id="desc" class="input" [value]="f().descripcion" (input)="set('descripcion', $any($event.target).value)" /></div>
              <div class="field"><label for="ord">Orden en la lista</label><input id="ord" type="number" min="0" class="input" [value]="f().orden" (input)="set('orden', $any($event.target).value)" /></div>
            }
          }
          @if (formError()) { <p class="form-error" role="alert">{{ formError() }}</p> }
          <div class="row">
            <span class="sp"></span>
            <button type="button" class="btn btn--ghost btn--sm" (click)="abierto.set(false)">Cancelar</button>
            <button type="button" class="btn btn--sm" [disabled]="!valido() || guardando()" (click)="guardar()">{{ guardando() ? 'Guardando…' : 'Guardar' }}</button>
          </div>
        </div>
      </div>
    }
  `,
})
export class CatalogoAdminComponent implements OnInit {
  private admin = inject(AdminService);
  readonly PlusIcon = Plus;
  readonly tipos = TIPOS;

  tab = signal<Pestana>((inject(ActivatedRoute).snapshot.queryParamMap.get('tab') as Pestana) || 'productos');
  cargando = signal(true);
  error = signal<string | null>(null);
  avisoError = signal<string | null>(null);
  productos = signal<ProductoAdmin[]>([]);
  unidades = signal<UnidadAdmin[]>([]);
  motivos = signal<MotivoAdmin[]>([]);

  abierto = signal(false);
  guardando = signal(false);
  formError = signal<string | null>(null);
  f = signal<Form>({ ...VACIO });

  textoNuevo = computed(() => ({ productos: 'Nuevo producto', unidades: 'Nueva unidad', motivos: 'Nuevo motivo' })[this.tab()]);
  tituloForm = computed(() => (this.f().id ? 'Editar' : this.textoNuevo()));
  valido = computed(() => {
    const f = this.f();
    if (this.tab() === 'productos') return f.sku.trim().length > 0 && f.nombre.trim().length > 1 && parseFloat(f.precioPesos) >= 0 && (!f.claveProdServSat || /^\d{8}$/.test(f.claveProdServSat));
    if (this.tab() === 'unidades') return f.nombre.trim().length > 1 && f.placa.trim().length > 1 && +f.kilometraje >= 0;
    return f.descripcion.trim().length > 1;
  });
  tipoTexto = (t: TipoMotivo) => TIPOS.find((x) => x.id === t)?.etiqueta ?? t;

  ngOnInit() {
    void this.cargar();
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const [p, u, m] = await Promise.all([this.admin.productos(), this.admin.unidades(), this.admin.motivos()]);
      this.productos.set(p);
      this.unidades.set(u);
      this.motivos.set(m);
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  set<K extends keyof Form>(campo: K, valor: Form[K]) {
    this.f.update((f) => ({ ...f, [campo]: valor }));
  }

  abrir() {
    this.formError.set(null);
    this.f.set({ ...VACIO });
    this.abierto.set(true);
  }
  editarProducto(p: ProductoAdmin) {
    this.formError.set(null);
    this.f.set({
      ...VACIO, id: p.id, sku: p.sku, nombre: p.nombre, precioPesos: (p.precioCajaCentavos / 100).toFixed(2),
      claveProdServSat: p.claveProdServSat ?? '', claveUnidadSat: p.claveUnidadSat, pesoKg: String(p.pesoKgCaja),
    });
    this.abierto.set(true);
  }
  editarUnidad(u: UnidadAdmin) {
    this.formError.set(null);
    this.f.set({
      ...VACIO, id: u.id, nombre: u.nombre, placa: u.placa, kilometraje: String(u.kilometraje),
      permisoSict: u.permisoSict ?? '', numPermisoSict: u.numPermisoSict ?? '', configVehicular: u.configVehicular ?? '',
      pesoBruto: u.pesoBrutoVehicularTon != null ? String(u.pesoBrutoVehicularTon) : '', anio: u.anioModelo != null ? String(u.anioModelo) : '',
      aseguradora: u.aseguradoraRespCivil ?? '', poliza: u.polizaRespCivil ?? '', polizaVigencia: u.polizaVigencia ?? '',
    });
    this.abierto.set(true);
  }
  editarMotivo(m: MotivoAdmin) {
    this.formError.set(null);
    this.f.set({ ...VACIO, id: m.id, tipo: m.tipo, descripcion: m.descripcion, orden: String(m.orden) });
    this.abierto.set(true);
  }

  async guardar() {
    const f = this.f();
    this.guardando.set(true);
    this.formError.set(null);
    try {
      if (this.tab() === 'productos') {
        const sol = {
          sku: f.sku.trim(), nombre: f.nombre.trim(), precioCajaCentavos: Math.round((parseFloat(f.precioPesos) || 0) * 100),
          claveProdServSat: f.claveProdServSat.trim() || null, claveUnidadSat: f.claveUnidadSat.trim() || 'XBX', pesoKgCaja: Math.max(0, parseFloat(f.pesoKg) || 0),
        };
        if (f.id) await this.admin.actualizarProducto(f.id, sol);
        else await this.admin.crearProducto(sol);
      } else if (this.tab() === 'unidades') {
        const num = (v: string) => (v.trim() === '' ? null : Number(v));
        const sol = {
          nombre: f.nombre.trim(), placa: f.placa.trim(), kilometraje: Math.max(0, Math.round(+f.kilometraje || 0)),
          permisoSict: f.permisoSict.trim() || null, numPermisoSict: f.numPermisoSict.trim() || null, configVehicular: f.configVehicular.trim() || null,
          pesoBrutoVehicularTon: num(f.pesoBruto), anioModelo: num(f.anio), aseguradoraRespCivil: f.aseguradora.trim() || null,
          polizaRespCivil: f.poliza.trim() || null, polizaVigencia: f.polizaVigencia || null,
        };
        if (f.id) await this.admin.actualizarUnidad(f.id, sol);
        else await this.admin.crearUnidad(sol);
      } else {
        const orden = Math.max(0, Math.round(+f.orden || 0));
        if (f.id) await this.admin.actualizarMotivo(f.id, { descripcion: f.descripcion.trim(), orden });
        else await this.admin.crearMotivo({ tipo: f.tipo, descripcion: f.descripcion.trim(), orden });
      }
      this.abierto.set(false);
      await this.cargar();
    } catch (e) {
      this.formError.set(mensajeError(e));
    } finally {
      this.guardando.set(false);
    }
  }

  async alternar(tipo: Pestana, id: string, activo: boolean) {
    this.avisoError.set(null);
    try {
      if (tipo === 'productos') await (activo ? this.admin.bajaProducto(id) : this.admin.actualizarProducto(id, { activo: true }));
      if (tipo === 'unidades') await (activo ? this.admin.bajaUnidad(id) : this.admin.actualizarUnidad(id, { activo: true }));
      if (tipo === 'motivos') await (activo ? this.admin.bajaMotivo(id) : this.admin.actualizarMotivo(id, { activo: true }));
      await this.cargar();
    } catch (e) {
      this.avisoError.set(mensajeError(e));
    }
  }
}
