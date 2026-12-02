// W-14 · Configuración de la empresa (ADMIN): módulos, formularios, catálogos, reglas y marca.
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { mensajeError } from '../core/api';
import { CampoEntrega, Catalogos, Coordenadas, ModuloEmpresa } from '../core/models';
import { CatalogoService } from '../core/services/catalogo.service';
import { EstadoComponent } from '../shared/estado.component';
import { MapComponent, MapPin } from '../shared/map.component';
import { PillComponent } from '../shared/pill.component';
import { PaginaComponent } from './pagina.component';

const TABS = ['Módulos', 'Formularios', 'Catálogos', 'Reglas', 'Marca'] as const;
type Tab = (typeof TABS)[number];
/** Campos que la app de entrega ya captura (los demás se muestran como próximamente). */
const CAMPOS_SOPORTADOS = ['FIRMA', 'FOTO'];

@Component({
  selector: 'app-config',
  standalone: true,
  imports: [PaginaComponent, EstadoComponent, PillComponent, RouterLink, MapComponent],
  template: `
    <app-pagina [titulo]="'Configuración de ' + nombre()">
      <div class="row" style="flex-wrap: wrap">
        @for (t of tabs; track t) {
          <button type="button" class="chip" [class.chip--on]="tab() === t" (click)="tab.set(t)">{{ t }}</button>
        }
      </div>
      <app-estado [cargando]="cargando()" [error]="error()" (reintentar)="cargar()" />

      @if (!cargando() && !error()) {
        @switch (tab()) {
          @case ('Módulos') {
            <div class="row" style="align-items: stretch; flex-wrap: wrap">
              @for (m of modulos(); track m.id) {
                <div class="card" style="flex: 1; min-width: 220px">
                  <div class="row">
                    <span class="v sp">{{ m.nombre }}</span>
                    <button type="button" class="switch" [class.on]="m.activo" role="switch" [attr.aria-checked]="m.activo" [attr.aria-label]="m.nombre" (click)="toggleModulo(m.id)"><span></span></button>
                  </div>
                  <p class="k">{{ m.descripcion }}</p>
                </div>
              }
            </div>
          }
          @case ('Formularios') {
            <p class="section-label">Campos de la pantalla de entrega</p>
            @for (c of campos(); track c.id) {
              <div class="card">
                <div class="row">
                  <span class="sp">{{ c.etiqueta }}</span>
                  @if (soportado(c.clave)) {
                    <button type="button" class="chip" [class.chip--on]="c.obligatorio" [attr.aria-pressed]="c.obligatorio" (click)="toggleCampo(c.id)">{{ c.obligatorio ? 'Obligatorio' : 'Opcional' }}</button>
                  } @else {
                    <app-pill>La app aún no lo captura</app-pill>
                  }
                </div>
              </div>
            }
            <p class="k">Firma y foto obligatorias se validan en la app del repartidor y en el backend.</p>
          }
          @case ('Catálogos') {
            <div class="row" style="align-items: stretch; flex-wrap: wrap">
              <a class="card card--link" style="flex: 1; min-width: 200px" routerLink="/web/catalogo" [queryParams]="{ tab: 'productos' }">
                <p class="v">Productos</p><p class="k">{{ cat()?.productos?.length ?? 0 }} activos · precios por caja</p>
              </a>
              <a class="card card--link" style="flex: 1; min-width: 200px" routerLink="/web/catalogo" [queryParams]="{ tab: 'unidades' }">
                <p class="v">Unidades</p><p class="k">{{ cat()?.unidades?.length ?? 0 }} activas · placas y kilometraje</p>
              </a>
              <a class="card card--link" style="flex: 1; min-width: 200px" routerLink="/web/catalogo" [queryParams]="{ tab: 'motivos' }">
                <p class="v">Motivos</p><p class="k">{{ cat()?.motivos?.length ?? 0 }} activos · no entrega, faltantes e incidencias</p>
              </a>
              <a class="card card--link" style="flex: 1; min-width: 200px" routerLink="/web/clientes">
                <p class="v">Clientes</p><p class="k">Alta, baja y ubicación en mapa</p>
              </a>
            </div>
          }
          @case ('Reglas') {
            <div class="panel" style="max-width: 560px">
              <div class="field">
                <label for="tol">Tolerancia de diferencia de efectivo en el corte (MXN)</label>
                <input id="tol" type="number" min="0" step="0.01" class="input" [value]="tolerancia()" (input)="tolerancia.set($any($event.target).value); sucio.set(true)" />
                <span class="hint">Si la diferencia la supera, el corte pide justificación y queda pendiente de aprobación.</span>
              </div>
              <div class="field">
                <label for="fotos">Máximo de fotos por entrega</label>
                <input id="fotos" type="number" min="1" max="10" class="input" [value]="maxFotos()" (input)="maxFotos.set(+$any($event.target).value || 1); sucio.set(true)" />
              </div>
              <div class="field">
                <label for="radio">Radio de geocerca (metros)</label>
                <input id="radio" type="number" min="10" max="10000" class="input" [value]="radio()" (input)="radio.set(+$any($event.target).value || 10); sucio.set(true)" />
                <span class="hint">Una entrega registrada más lejos del cliente genera la alerta "Visita fuera de sitio".</span>
              </div>
            </div>
            <div class="panel" style="max-width: 760px">
              <p class="v">Bodega y horarios (optimizador de rutas y Carta Porte)</p>
              <div class="mapa-picker">
                <span class="k">Haz clic en el mapa para marcar la bodega: de ahí salen las rutas optimizadas y es el origen de la Carta Porte.</span>
                <app-map [pins]="pinBodega()" (mapClick)="bodega.set($event); sucio.set(true)" label="Ubicación de la bodega" />
              </div>
              <div class="form-grid">
                <div class="field span-2"><label for="bdir">Dirección de la bodega</label><input id="bdir" class="input" [value]="bodegaDireccion()" (input)="bodegaDireccion.set($any($event.target).value); sucio.set(true)" /></div>
                <div class="field"><label for="bcp">Código postal de la bodega</label><input id="bcp" class="input" inputmode="numeric" maxlength="5" [value]="bodegaCp()" (input)="bodegaCp.set($any($event.target).value); sucio.set(true)" /></div>
                <div class="field"><label for="hs">Hora de salida de las rutas</label><input id="hs" type="time" class="input" [value]="horaSalida()" (change)="horaSalida.set($any($event.target).value); sucio.set(true)" /></div>
                <div class="field"><label for="ms">Minutos de servicio por parada</label><input id="ms" type="number" min="0" max="240" class="input" [value]="minServicio()" (input)="minServicio.set(+$any($event.target).value || 0); sucio.set(true)" /></div>
              </div>
            </div>
          }
          @case ('Marca') {
            <div class="panel" style="max-width: 560px">
              <div class="field"><label for="enom">Nombre de la empresa</label><input id="enom" class="input" [value]="empresaNombre()" (input)="empresaNombre.set($any($event.target).value); sucio.set(true)" /></div>
              <div class="field"><label for="ezona">Zona operativa</label><input id="ezona" class="input" [value]="empresaZona()" (input)="empresaZona.set($any($event.target).value); sucio.set(true)" /></div>
              <p class="k" style="font-weight: 600; margin-top: 6px">Datos fiscales (emisor de la Carta Porte simulada)</p>
              <div class="field"><label for="rs">Razón social</label><input id="rs" class="input" [value]="razonSocial()" (input)="razonSocial.set($any($event.target).value); sucio.set(true)" /></div>
              <div class="form-grid">
                <div class="field"><label for="erfc">RFC</label><input id="erfc" class="input" maxlength="13" [value]="rfc()" (input)="rfc.set($any($event.target).value.toUpperCase()); sucio.set(true)" /></div>
                <div class="field"><label for="reg">Régimen fiscal (clave)</label><input id="reg" class="input" inputmode="numeric" maxlength="3" placeholder="601" [value]="regimen()" (input)="regimen.set($any($event.target).value); sucio.set(true)" /></div>
                <div class="field"><label for="ecp">Código postal fiscal</label><input id="ecp" class="input" inputmode="numeric" maxlength="5" [value]="empresaCp()" (input)="empresaCp.set($any($event.target).value); sucio.set(true)" /></div>
              </div>
              <div class="field"><label>Código de empresa (para iniciar sesión)</label><input class="input" disabled [value]="cat()?.empresa?.codigo ?? ''" /></div>
              <div class="field"><label>Zona horaria</label><input class="input" disabled [value]="cat()?.empresa?.zonaHoraria ?? ''" /></div>
            </div>
          }
        }

        @if (guardarError()) { <p class="form-error" role="alert">{{ guardarError() }}</p> }
        <div class="row" style="margin-top: 8px">
          <p class="k sp">Los cambios llegan a las apps en la siguiente sincronización, sin publicar una versión nueva.</p>
          <button type="button" class="btn btn--sm" style="width: 120px" [disabled]="guardando() || !sucio() || !!invalido()" (click)="guardar()">
            {{ guardando() ? 'Guardando…' : sucio() ? 'Guardar' : 'Guardado' }}
          </button>
        </div>
        @if (invalido()) { <p class="form-error">{{ invalido() }}</p> }
      }
    </app-pagina>
  `,
})
export class ConfigComponent implements OnInit {
  private catalogos = inject(CatalogoService);
  readonly tabs = TABS;
  tab = signal<Tab>('Módulos');
  cargando = signal(true);
  error = signal<string | null>(null);
  guardando = signal(false);
  guardarError = signal<string | null>(null);
  sucio = signal(false);

  cat = signal<Catalogos | null>(null);
  modulos = signal<ModuloEmpresa[]>([]);
  campos = signal<CampoEntrega[]>([]);
  tolerancia = signal('100.00');
  maxFotos = signal(3);
  radio = signal(150);
  empresaNombre = signal('');
  empresaZona = signal('');
  bodega = signal<Coordenadas | null>(null);
  bodegaDireccion = signal('');
  bodegaCp = signal('');
  horaSalida = signal('08:00');
  minServicio = signal(10);
  razonSocial = signal('');
  rfc = signal('');
  regimen = signal('');
  empresaCp = signal('');
  pinBodega = computed<MapPin[]>(() => {
    const b = this.bodega();
    return b ? [{ id: 'bodega', ubicacion: b, label: 'B', status: 'next', title: 'Bodega' }] : [];
  });
  nombre = computed(() => this.cat()?.empresa.nombre ?? 'la empresa');
  soportado = (clave: string) => CAMPOS_SOPORTADOS.includes(clave);

  invalido = computed(() => {
    if (!(parseFloat(this.tolerancia()) >= 0)) return 'La tolerancia debe ser un número mayor o igual a 0.';
    if (this.maxFotos() < 1 || this.maxFotos() > 10) return 'Las fotos por entrega deben estar entre 1 y 10.';
    if (this.radio() < 10 || this.radio() > 10000) return 'El radio de geocerca debe estar entre 10 y 10,000 m.';
    if (this.empresaNombre().trim().length < 2 || this.empresaZona().trim().length < 2) return 'Nombre y zona de la empresa son obligatorios.';
    if (this.bodegaCp() && !/^\d{5}$/.test(this.bodegaCp())) return 'El código postal de la bodega debe tener 5 dígitos.';
    if (this.empresaCp() && !/^\d{5}$/.test(this.empresaCp())) return 'El código postal fiscal debe tener 5 dígitos.';
    if (this.rfc() && !/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(this.rfc())) return 'El RFC no tiene un formato válido.';
    if (this.regimen() && !/^\d{3}$/.test(this.regimen())) return 'El régimen fiscal es una clave de 3 dígitos (ej. 601).';
    return null;
  });

  ngOnInit() {
    void this.cargar();
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const c = await this.catalogos.cargar(true);
      this.cat.set(c);
      this.modulos.set(c.configuracion.modulos.map((m) => ({ ...m })));
      this.campos.set(c.configuracion.camposEntrega.map((x) => ({ ...x })));
      this.tolerancia.set((c.configuracion.toleranciaEfectivoCentavos / 100).toFixed(2));
      this.maxFotos.set(c.configuracion.maxFotosEntrega);
      this.radio.set(c.configuracion.radioGeocercaMetros);
      this.empresaNombre.set(c.empresa.nombre);
      this.empresaZona.set(c.empresa.zona);
      this.bodega.set(c.configuracion.bodega);
      this.bodegaDireccion.set(c.configuracion.bodegaDireccion ?? '');
      this.bodegaCp.set(c.configuracion.bodegaCodigoPostal ?? '');
      this.horaSalida.set(c.configuracion.horaSalida);
      this.minServicio.set(c.configuracion.minutosServicio);
      this.razonSocial.set(c.empresa.razonSocial ?? '');
      this.rfc.set(c.empresa.rfc ?? '');
      this.regimen.set(c.empresa.regimenFiscal ?? '');
      this.empresaCp.set(c.empresa.codigoPostal ?? '');
      this.sucio.set(false);
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  toggleModulo(id: string) {
    this.modulos.update((ms) => ms.map((m) => (m.id === id ? { ...m, activo: !m.activo } : m)));
    this.sucio.set(true);
  }
  toggleCampo(id: string) {
    this.campos.update((cs) => cs.map((c) => (c.id === id ? { ...c, obligatorio: !c.obligatorio } : c)));
    this.sucio.set(true);
  }

  async guardar() {
    if (this.invalido()) return;
    this.guardando.set(true);
    this.guardarError.set(null);
    try {
      const r = await this.catalogos.guardarConfiguracion({
        modulos: this.modulos().map((m) => ({ clave: m.clave, activo: m.activo })),
        camposEntrega: this.campos().map((c) => ({ clave: c.clave, obligatorio: c.obligatorio })),
        reglas: {
          toleranciaEfectivoCentavos: Math.round(parseFloat(this.tolerancia()) * 100),
          maxFotosEntrega: this.maxFotos(),
          radioGeocercaMetros: this.radio(),
          bodega: this.bodega(),
          bodegaDireccion: this.bodegaDireccion().trim() || null,
          bodegaCodigoPostal: this.bodegaCp().trim() || null,
          horaSalida: this.horaSalida(),
          minutosServicio: this.minServicio(),
        },
        empresa: {
          nombre: this.empresaNombre().trim(),
          zona: this.empresaZona().trim(),
          razonSocial: this.razonSocial().trim() || null,
          rfc: this.rfc().trim() || null,
          regimenFiscal: this.regimen().trim() || null,
          codigoPostal: this.empresaCp().trim() || null,
        },
      });
      this.cat.update((c) => (c ? { ...c, configuracion: r.configuracion, empresa: r.empresa } : c));
      this.modulos.set(r.configuracion.modulos);
      this.campos.set(r.configuracion.camposEntrega);
      this.sucio.set(false);
    } catch (e) {
      this.guardarError.set(mensajeError(e));
    } finally {
      this.guardando.set(false);
    }
  }
}
