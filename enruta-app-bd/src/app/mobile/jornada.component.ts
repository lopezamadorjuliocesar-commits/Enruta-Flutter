// W-02 · Inicio de jornada (unidad, kilometraje y conteo de carga) / inventario de la unidad
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { LucideAngularModule, AlertCircle, Check, ChevronRight } from 'lucide-angular';
import { mensajeError } from '../core/api';
import { Id, Unidad } from '../core/models';
import { CatalogoService } from '../core/services/catalogo.service';
import { GeoService } from '../core/services/geo.service';
import { RutaService } from '../core/services/ruta.service';
import { BottomSheetComponent } from '../shared/bottom-sheet.component';
import { EstadoComponent } from '../shared/estado.component';
import { diaLargo } from '../shared/fechas';
import { OptionListComponent } from '../shared/option-list.component';
import { PillComponent } from '../shared/pill.component';
import { StepperComponent } from '../shared/stepper.component';
import { ScreenComponent } from './screen.component';

type Status = 'pending' | 'ok' | 'diff';
interface Linea {
  productoId: Id;
  nombre: string;
  cargadas: number;
  contadas: number | null;
  motivoId: Id | null;
}

@Component({
  selector: 'app-jornada',
  standalone: true,
  imports: [ScreenComponent, PillComponent, StepperComponent, OptionListComponent, BottomSheetComponent, EstadoComponent, LucideAngularModule],
  host: { class: 'route-host' },
  template: `
    <app-screen
      [title]="editable() ? 'Inicio de jornada' : 'Inventario de la unidad'"
      [sub]="ruta() ? 'Ruta ' + ruta()!.ruta.codigo + ' · ' + fecha() : ''"
      [sync]="true"
      [salir]="true"
      [tabs]="editable() ? '' : 'repartidor'"
      [actions]="editable()"
    >
      <app-estado [cargando]="cargando()" [error]="error()" [desdeCache]="rutas.desdeCache()" (reintentar)="cargar()" />

      @if (sinRuta()) {
        <div class="card"><p class="v">No tienes una ruta asignada para hoy.</p><p class="k">Consulta con tu supervisor.</p></div>
      }

      @if (ruta() && !cargando()) {
        <div class="card">
          <div class="row">
            <div class="sp">
              <div class="k">Unidad</div>
              <div class="v">{{ unidad() ? unidad()!.nombre + ' — ' + unidad()!.placa : 'Sin unidad' }}</div>
            </div>
            @if (editable()) {
              <button type="button" class="btn btn--ghost" style="min-height: 36px; padding: 0 14px; font-size: 13px" (click)="unitSheet.set(true)">Cambiar</button>
            }
          </div>
          <hr class="divider" />
          <div class="field">
            <label for="km">Kilometraje inicial</label>
            <div class="input-suffix">
              <input id="km" class="input" inputmode="numeric" [disabled]="!editable()" [value]="km()" (input)="km.set(soloNumero($any($event.target).value))" />
              <span>km</span>
            </div>
            @if (editable() && unidad() && km() < unidad()!.kilometraje) {
              <span class="form-error">Debe ser al menos {{ unidad()!.kilometraje }} km (último registrado).</span>
            }
          </div>
        </div>

        <div class="row" style="margin-top: 4px">
          <h2 class="section-label sp">Confirmar carga · {{ lines().length }} SKU</h2>
          @if (editable() && pendingCount() > 0) {
            <button type="button" class="link" (click)="confirmPending()">Confirmar {{ pendingCount() }} pendientes</button>
          }
        </div>
        <div class="prog"><i [style.width.%]="lines().length ? (confirmedCount() / lines().length) * 100 : 0"></i></div>
        <p class="k">{{ confirmedCount() }} de {{ lines().length }} productos contados</p>

        @for (l of lines(); track l.productoId) {
          <div class="card" [class.card--link]="editable()" [class.card--ok]="statusOf(l) === 'ok'" [class.card--bad]="statusOf(l) === 'diff' && !l.motivoId" [class.card--hl]="statusOf(l) === 'diff' && !!l.motivoId" (click)="editable() && openCount(l)">
            <div class="row">
              <div class="sp">
                <div class="v">{{ l.nombre }}</div>
                <div class="k">{{ statusOf(l) === 'diff' ? 'Cargado ' + l.cargadas + ' · contado ' + l.contadas : 'Cargado ' + l.cargadas + (l.cargadas === 1 ? ' caja' : ' cajas') }}</div>
                @if (statusOf(l) === 'diff') {
                  <div class="k" [class.k--bad]="!l.motivoId">{{ l.motivoId ? 'Motivo: ' + motivoTexto(l.motivoId) : 'Elige el motivo de la diferencia' }}</div>
                }
              </div>
              @if (statusOf(l) === 'ok') {
                <app-pill tone="ok"><lucide-icon [img]="CheckIcon" [size]="12" />OK</app-pill>
              }
              @if (statusOf(l) === 'diff') {
                <app-pill tone="bad"><lucide-icon [img]="AlertIcon" [size]="12" />Diferencia</app-pill>
              }
              @if (statusOf(l) === 'pending') {
                <app-pill>Pendiente</app-pill>
              }
              @if (editable()) {
                <lucide-icon [img]="ChevronIcon" [size]="18" class="chev" />
              }
            </div>
          </div>
        }
        @if (editable()) {
          <p class="k">Toda diferencia exige motivo antes de iniciar la ruta.</p>
        } @else {
          <p class="k">La ruta {{ rutas.estadoRuta() === 'CERRADA' ? 'ya fue liquidada' : 'está en curso' }}; la carga ya no se puede modificar.</p>
        }
        @if (envioError()) {
          <p class="form-error" role="alert">{{ envioError() }}</p>
        }
      }

      <div data-actions class="contents">
        <button type="button" class="btn btn--ghost" style="flex: 1" [disabled]="!firstDiff()" (click)="firstDiff() && openCount(firstDiff()!)">Reportar</button>
        <button type="button" class="btn" style="flex: 2" [disabled]="!ready() || enviando()" (click)="iniciar()">{{ enviando() ? 'Iniciando…' : 'Iniciar ruta' }}</button>
      </div>
    </app-screen>

    <app-bottom-sheet [open]="editingId() !== null" [title]="editing() ? 'Contar · ' + editing()!.nombre : 'Contar'" (closed)="editingId.set(null)">
      @if (editing(); as l) {
        <div class="row">
          <div class="sp">
            <div class="k">Cargado en almacén</div>
            <div class="v">{{ l.cargadas }} {{ l.cargadas === 1 ? 'caja' : 'cajas' }}</div>
          </div>
          <div>
            <div class="k" style="text-align: right">Contado en la unidad</div>
            <app-stepper [value]="draft().contadas" [label]="'cajas contadas'" (valueChange)="draft.set({ contadas: $event, motivoId: $event === l.cargadas ? null : draft().motivoId })" />
          </div>
        </div>
        @if (hasDiff()) {
          <p class="alert-line">
            <lucide-icon [img]="AlertIcon" [size]="16" />
            Diferencia de {{ diffAbs() }} {{ diffAbs() === 1 ? 'caja' : 'cajas' }}. Elige el motivo.
          </p>
          <app-option-list [options]="opcionesMotivo()" [value]="draft().motivoId" label="Motivo de la diferencia" (valueChange)="draft.set({ contadas: draft().contadas, motivoId: $event })" />
        } @else {
          <p class="k">El conteo coincide con lo cargado.</p>
        }
      }
      <div data-foot>
        <button type="button" class="btn" style="width: 100%" [disabled]="hasDiff() && !draft().motivoId" (click)="saveCount()">Guardar conteo</button>
      </div>
    </app-bottom-sheet>

    <app-bottom-sheet [open]="unitSheet()" title="Cambiar unidad" (closed)="unitSheet.set(false)">
      <div class="options">
        @for (u of unidades(); track u.id) {
          <button type="button" role="radio" [attr.aria-checked]="u.id === unidad()?.id" class="option option--two" (click)="elegirUnidad(u)">
            <span class="option__dot" aria-hidden="true"></span>
            <span>
              <span class="v" style="display: block">{{ u.nombre }} — {{ u.placa }}</span>
              <span class="k">Último kilometraje {{ u.kilometraje.toLocaleString('es-MX') }} km</span>
            </span>
          </button>
        }
      </div>
    </app-bottom-sheet>
  `,
})
export class JornadaComponent implements OnInit {
  router = inject(Router);
  rutas = inject(RutaService);
  private catalogos = inject(CatalogoService);
  private geo = inject(GeoService);

  cargando = signal(true);
  error = signal<string | null>(null);
  sinRuta = signal(false);
  enviando = signal(false);
  envioError = signal<string | null>(null);

  ruta = this.rutas.rutaDelDia;
  fecha = computed(() => diaLargo(this.ruta()?.ruta.fecha));
  editable = computed(() => this.rutas.estadoRuta() === 'PLANEADA');
  unidades = computed(() => this.catalogos.catalogos()?.unidades ?? []);
  opcionesMotivo = computed(() => this.catalogos.motivos('DIFERENCIA_PRODUCTO').map((m) => ({ id: m.id, etiqueta: m.descripcion })));

  lines = signal<Linea[]>([]);
  unidad = signal<Unidad | null>(null);
  km = signal(0);
  unitSheet = signal(false);
  editingId = signal<Id | null>(null);
  draft = signal<{ contadas: number; motivoId: Id | null }>({ contadas: 0, motivoId: null });

  readonly CheckIcon = Check;
  readonly AlertIcon = AlertCircle;
  readonly ChevronIcon = ChevronRight;

  ngOnInit() {
    void this.cargar();
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set(null);
    this.sinRuta.set(false);
    try {
      await this.catalogos.cargar();
      const { datos } = await this.rutas.cargarHoy();
      this.lines.set(datos.carga.map((c) => ({ productoId: c.productoId, nombre: c.producto.nombre, cargadas: c.cargadas, contadas: c.contadas, motivoId: c.motivoId })));
      const u = datos.unidad ?? this.unidades()[0] ?? null;
      this.unidad.set(u);
      this.km.set(datos.ruta.kmInicial ?? u?.kilometraje ?? 0);
      if (this.rutas.estadoRuta() === 'EN_CURSO') this.geo.seguir(datos.ruta.id);
    } catch (e) {
      if (e instanceof HttpErrorResponse && e.status === 404) this.sinRuta.set(true);
      else this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  soloNumero(v: string) {
    return Number(v.replace(/\D/g, '')) || 0;
  }

  elegirUnidad(u: Unidad) {
    this.unidad.set(u);
    this.km.set(Math.max(this.km(), u.kilometraje));
    this.unitSheet.set(false);
  }

  motivoTexto(id: Id) {
    return this.catalogos.motivos('DIFERENCIA_PRODUCTO').find((m) => m.id === id)?.descripcion ?? '';
  }

  statusOf(l: Linea): Status {
    if (l.contadas === null) return 'pending';
    return l.contadas === l.cargadas ? 'ok' : 'diff';
  }
  pendingCount = computed(() => this.lines().filter((l) => this.statusOf(l) === 'pending').length);
  confirmedCount = computed(() => this.lines().length - this.pendingCount());
  diffNoReasonCount = computed(() => this.lines().filter((l) => this.statusOf(l) === 'diff' && !l.motivoId).length);
  ready = computed(
    () => !!this.ruta() && this.lines().length > 0 && this.pendingCount() === 0 && this.diffNoReasonCount() === 0 && !!this.unidad() && this.km() >= (this.unidad()?.kilometraje ?? 0),
  );
  firstDiff = computed(() => this.lines().find((l) => this.statusOf(l) === 'diff' && !l.motivoId) ?? null);
  editing = computed(() => this.lines().find((l) => l.productoId === this.editingId()) ?? null);
  hasDiff = computed(() => !!this.editing() && this.draft().contadas !== this.editing()!.cargadas);
  diffAbs = computed(() => (this.editing() ? Math.abs(this.draft().contadas - this.editing()!.cargadas) : 0));

  openCount(l: Linea) {
    this.draft.set({ contadas: l.contadas ?? l.cargadas, motivoId: l.motivoId });
    this.editingId.set(l.productoId);
  }

  saveCount() {
    const id = this.editingId();
    const d = this.draft();
    this.lines.update((ls) => ls.map((l) => (l.productoId === id ? { ...l, contadas: d.contadas, motivoId: d.contadas === l.cargadas ? null : d.motivoId } : l)));
    this.editingId.set(null);
    this.persistirConteo();
  }

  confirmPending() {
    this.lines.update((ls) => ls.map((l) => (l.contadas === null ? { ...l, contadas: l.cargadas } : l)));
    this.persistirConteo();
  }

  private conteo() {
    return this.lines()
      .filter((l) => l.contadas !== null)
      .map((l) => ({ productoId: l.productoId, contadas: l.contadas!, motivoId: l.motivoId }));
  }

  /** Guarda el avance del conteo en el backend (o en la cola si no hay señal). */
  private persistirConteo() {
    const r = this.ruta();
    if (r) this.rutas.guardarConteo(r.ruta.id, this.conteo()).catch(() => undefined);
  }

  async iniciar() {
    const r = this.ruta();
    const u = this.unidad();
    if (!r || !u || !this.ready()) return;
    this.enviando.set(true);
    this.envioError.set(null);
    try {
      await this.rutas.iniciar(r.ruta.id, { unidadId: u.id, kmInicial: this.km(), conteo: this.conteo() });
      this.geo.seguir(r.ruta.id);
      await this.router.navigateByUrl('/m/ruta');
    } catch (e) {
      this.envioError.set(mensajeError(e));
    } finally {
      this.enviando.set(false);
    }
  }
}
