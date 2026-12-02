// Administración de rutas: listado, detalle con mapa, creación y edición (incluso iniciadas o cerradas),
// optimizador por calles reales (OSRM), pedidos solicitados por los negocios y Carta Porte simulada.
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { LucideAngularModule, ArrowDown, ArrowUp, Plus, Route as RouteIcon, Trash2 } from 'lucide-angular';
import { mensajeError } from '../core/api';
import {
  CartaPorteRespuesta,
  ClienteAdmin,
  Coordenadas,
  CrearRutaSolicitud,
  EstadoParada,
  Id,
  OptimizacionRespuesta,
  PedidoAdmin,
  ProductoAdmin,
  Repartidor,
  RutaAdminDetalle,
  RutaListado,
  UnidadAdmin,
} from '../core/models';
import { AdminService } from '../core/services/admin.service';
import { CartaPorteService } from '../core/services/carta-porte.service';
import { CartaPorteVistaComponent } from '../shared/carta-porte-vista.component';
import { EstadoComponent } from '../shared/estado.component';
import { diaCorto, diaMas, distancia, hora } from '../shared/fechas';
import { MapComponent, MapPath, MapPin } from '../shared/map.component';
import { MoneyPipe } from '../shared/money.pipe';
import { PillComponent } from '../shared/pill.component';
import { PaginaComponent } from './pagina.component';

interface LineaForm { productoId: Id | ''; cantidad: number }
interface ParadaForm {
  id?: Id;
  /** Paradas ya resueltas: no se pueden quitar ni cambiar su pedido. */
  estado: EstadoParada;
  clienteId: Id | '';
  eta: string;
  nota: string;
  pedidoId: Id | null;
  folio: string | null;
  lineas: LineaForm[];
}

const ESTADO: Record<string, { texto: string; tono: '' | 'ok' | 'bad' | 'wait' | 'blue' }> = {
  PLANEADA: { texto: 'Planeada', tono: '' },
  EN_CURSO: { texto: 'En curso', tono: 'wait' },
  CERRADA: { texto: 'Cerrada', tono: 'ok' },
};

/** "HH:mm" + minutos → "HH:mm" (hasta 23:59). */
function sumarMin(hhmm: string, min: number) {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  const t = Math.min(23 * 60 + 59, h * 60 + m + Math.round(min));
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

@Component({
  selector: 'app-rutas-admin',
  standalone: true,
  imports: [PaginaComponent, EstadoComponent, PillComponent, MoneyPipe, MapComponent, CartaPorteVistaComponent, LucideAngularModule],
  template: `
    <app-pagina titulo="Rutas">
      <button data-acciones type="button" class="btn btn--sm" (click)="abrirForm(null)"><lucide-icon [img]="PlusIcon" [size]="16" />Nueva ruta</button>

      <div class="toolbar">
        <div class="field"><label for="desde">Desde</label><input id="desde" type="date" class="input" [value]="desde()" (change)="desde.set($any($event.target).value); cargar()" /></div>
        <div class="field"><label for="hasta">Hasta</label><input id="hasta" type="date" class="input" [value]="hasta()" (change)="hasta.set($any($event.target).value); cargar()" /></div>
      </div>
      <app-estado [cargando]="cargando()" [error]="error()" (reintentar)="cargar()" />
      @if (avisoError()) { <p class="form-error" role="alert">{{ avisoError() }}</p> }

      @if (solicitados().length) {
        <div class="panel">
          <p class="v">Pedidos de clientes por programar ({{ solicitados().length }})</p>
          <div class="tabla-wrap">
            <table class="tabla">
              <thead><tr><th>Folio</th><th>Cliente</th><th>Para el</th><th>Productos</th><th class="num">Total</th><th></th></tr></thead>
              <tbody>
                @for (p of solicitados(); track p.id) {
                  <tr>
                    <td>{{ p.folio }}</td>
                    <td>{{ p.cliente.nombre }}</td>
                    <td>{{ corto(p.fechaCompromiso) }}</td>
                    <td class="k">{{ resumenLineas(p) }}</td>
                    <td class="num">{{ p.totalCentavos | money }}</td>
                    <td class="acciones">
                      <button type="button" class="btn btn--sm" (click)="nuevaConPedido(p)">Programar</button>
                      <button type="button" class="btn btn--ghost btn--sm" (click)="cancelarPedido(p)">Cancelar</button>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      }

      @if (!cargando() && !error()) {
        <div class="tabla-wrap">
          <table class="tabla">
            <thead><tr><th>Fecha</th><th>Ruta</th><th>Repartidor</th><th>Unidad</th><th class="num">Paradas</th><th class="num">Venta</th><th>Estado</th></tr></thead>
            <tbody>
              @for (r of rutas(); track r.ruta.id) {
                <tr class="clicable" (click)="ver(r.ruta.id)">
                  <td>{{ corto(r.ruta.fecha) }}</td>
                  <td><b>{{ r.ruta.codigo }}</b></td>
                  <td>{{ r.repartidor.nombre }}</td>
                  <td>{{ r.unidad ? r.unidad.placa : '—' }}</td>
                  <td class="num">{{ r.resueltas }} / {{ r.paradas }}</td>
                  <td class="num">{{ r.ventaCentavos | money }}</td>
                  <td><app-pill [tone]="estado(r.ruta.estado).tono">{{ estado(r.ruta.estado).texto }}</app-pill></td>
                </tr>
              } @empty {
                <tr><td colspan="7" class="k">No hay rutas en este periodo.</td></tr>
              }
            </tbody>
          </table>
        </div>
      }
    </app-pagina>

    <!-- ═══════ Detalle ═══════ -->
    @if (detalle(); as d) {
      <div class="modal" (click)="cerrarDetalle()">
        <div class="modal__caja" (click)="$event.stopPropagation()" role="dialog" aria-modal="true" [attr.aria-label]="'Ruta ' + d.ruta.codigo">
          <div class="row">
            <h2 class="v sp" style="font-size: 18px">Ruta {{ d.ruta.codigo }} · {{ corto(d.ruta.fecha) }}</h2>
            <app-pill [tone]="estado(d.ruta.estado).tono">{{ estado(d.ruta.estado).texto }}</app-pill>
          </div>
          <p class="k">{{ d.repartidor.nombre }} · {{ d.unidad ? d.unidad.nombre + ' ' + d.unidad.placa : 'sin unidad asignada' }}{{ d.ruta.kmInicial !== null ? ' · km inicial ' + d.ruta.kmInicial : '' }}</p>

          @if (cartaPorte(); as cp) {
            <app-carta-porte-vista [datos]="cp" />
            <div class="row">
              <span class="sp"></span>
              <button type="button" class="btn btn--ghost btn--sm" (click)="cartaPorte.set(null)">Volver al detalle</button>
              <button type="button" class="btn btn--sm" [disabled]="!!cp.faltantes.length || procesando()" (click)="simularCartaPorte(d)">{{ cp.emitida ? 'Volver a simular' : 'Simular emisión' }}</button>
            </div>
          } @else {
            <app-map style="height: 260px" [pins]="pinsDetalle()" [paths]="pathsDetalle()" label="Paradas de la ruta" />
            <div class="tabla-wrap">
              <table class="tabla">
                <thead><tr><th>#</th><th>Cliente</th><th>Hora</th><th>Pedido</th><th class="num">Total</th><th>Resultado</th></tr></thead>
                <tbody>
                  @for (p of d.paradas; track p.id) {
                    <tr>
                      <td>{{ p.secuencia }}</td>
                      <td>{{ p.cliente.nombre }}<div class="k">{{ p.cliente.direccion }}</div></td>
                      <td>{{ hora(p.etaPlaneada) || '—' }}</td>
                      <td>{{ p.pedido ? p.pedido.folio + ' · ' + p.pedido.cajas + ' cajas' : '—' }}{{ p.pedido?.origen === 'APP_NEGOCIO' ? ' · app' : '' }}</td>
                      <td class="num">{{ (p.pedido?.totalCentavos ?? 0) | money }}</td>
                      <td>{{ p.entrega ? (p.entrega.estado === 'COMPLETA' ? 'Entregada' : 'Parcial') + ' · ' + p.entrega.folio : p.noEntrega ? 'No entregada · ' + p.noEntrega.motivo : 'Pendiente' }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <p class="k"><b>Carga:</b> @for (c of d.carga; track c.productoId; let ultimo = $last) { {{ c.sku }} {{ c.cargadas }}{{ ultimo ? '' : ' · ' }} }</p>
            @if (d.ruta.estado === 'CERRADA') {
              <p class="k">Ruta cerrada{{ d.corte ? ' con corte ' + d.corte.estado.toLowerCase().replace('_', ' ') : '' }}. Para cambiar sus paradas hay que reabrirla (se anula el corte y el repartidor deberá volver a cerrarla).</p>
            }
          }
          @if (accionError()) { <p class="form-error" role="alert">{{ accionError() }}</p> }
          @if (!cartaPorte()) {
            <div class="row" style="flex-wrap: wrap">
              <span class="sp"></span>
              @if (d.eliminable) { <button type="button" class="btn btn--ghost btn--sm" (click)="eliminar(d)">Eliminar</button> }
              @if (d.ruta.estado === 'CERRADA') { <button type="button" class="btn btn--ghost btn--sm" [disabled]="procesando()" (click)="reabrir(d)">Reabrir ruta</button> }
              <button type="button" class="btn btn--ghost btn--sm" [disabled]="procesando()" (click)="verCartaPorte(d)">Carta Porte</button>
              <button type="button" class="btn btn--ghost btn--sm" (click)="abrirForm(d)">Editar</button>
              <button type="button" class="btn btn--sm" (click)="cerrarDetalle()">Cerrar</button>
            </div>
          }
        </div>
      </div>
    }

    <!-- ═══════ Crear / editar ═══════ -->
    @if (formAbierto()) {
      <div class="modal">
        <div class="modal__caja" role="dialog" aria-modal="true" [attr.aria-label]="editando() ? 'Editar ruta' : 'Nueva ruta'">
          <div class="row">
            <h2 class="v sp" style="font-size: 18px">{{ editando() ? 'Editar ruta ' + editando()!.ruta.codigo : 'Nueva ruta' }}</h2>
            @if (editando(); as e) { <app-pill [tone]="estado(e.ruta.estado).tono">{{ estado(e.ruta.estado).texto }}</app-pill> }
          </div>
          @if (editando()?.ruta?.estado === 'EN_CURSO') {
            <p class="k">La ruta ya salió: puedes agregar, quitar o reordenar paradas pendientes; la carga de la unidad no se recalcula.</p>
          }
          @if (editando()?.ruta?.estado === 'CERRADA') {
            <p class="k">Ruta cerrada: puedes cambiar código, repartidor, unidad y km. Para modificar paradas, reábrela desde el detalle.</p>
          }
          <div class="form-grid">
            <div class="field"><label for="codigo">Código</label><input id="codigo" class="input" placeholder="R-120" [value]="codigo()" (input)="codigo.set($any($event.target).value)" /></div>
            <div class="field"><label for="fecha">Fecha</label><input id="fecha" type="date" class="input" [min]="hoy" [disabled]="!!editando() && editando()!.ruta.estado !== 'PLANEADA'" [value]="fecha()" (change)="fecha.set($any($event.target).value)" /></div>
            <div class="field">
              <label for="rep">Repartidor</label>
              <select id="rep" class="select" [value]="repartidorId()" (change)="repartidorId.set($any($event.target).value)">
                <option value="">Elegir…</option>
                @for (r of repartidores(); track r.id) { <option [value]="r.id">{{ r.nombre }} ({{ r.usuario }})</option> }
              </select>
            </div>
            <div class="field">
              <label for="uni">Unidad</label>
              <select id="uni" class="select" [value]="unidadId()" (change)="unidadId.set($any($event.target).value)">
                <option value="">Sin asignar (la elige el repartidor)</option>
                @for (u of unidadesActivas(); track u.id) { <option [value]="u.id">{{ u.nombre }} · {{ u.placa }}</option> }
              </select>
            </div>
            @if (editando() && editando()!.ruta.estado !== 'PLANEADA') {
              <div class="field"><label for="km">Km inicial</label><input id="km" type="number" min="0" class="input" [value]="kmInicial()" (input)="kmInicial.set($any($event.target).value)" /></div>
            }
          </div>

          @if (paradasEditables()) {
            <div class="row" style="flex-wrap: wrap">
              <p class="v sp">Paradas ({{ paradas().length }})</p>
              <label class="row k" style="gap: 6px"><input type="checkbox" [checked]="regresar()" (change)="regresar.set($any($event.target).checked)" />Regresar a la bodega</label>
              <button type="button" class="btn btn--ghost btn--sm" [disabled]="optimizando() || pendientesConCliente() < 2" (click)="optimizar()"><lucide-icon [img]="RouteIcon" [size]="15" />{{ optimizando() ? 'Optimizando…' : 'Optimizar recorrido' }}</button>
              <button type="button" class="btn btn--ghost btn--sm" (click)="agregarParada()"><lucide-icon [img]="PlusIcon" [size]="15" />Agregar parada</button>
            </div>
            @if (optimizacion(); as o) {
              <div class="panel" [class.card--hl]="o.metodo === 'APROXIMADO'">
                <p class="v">{{ o.metodo === 'OSRM' ? 'Recorrido optimizado por calles (respeta sentidos de circulación)' : 'Orden aproximado' }}</p>
                <p class="k">{{ km(o.distanciaTotalM) }} · {{ minutos(o.duracionManejoS) }} min de manejo + {{ o.minutosServicio }} min por parada · salida {{ horaSalidaUsada() }}{{ o.regreso ? ' · incluye regreso a bodega' : '' }}</p>
                @if (o.aviso) { <p class="form-error">{{ o.aviso }}</p> }
              </div>
            }

            @for (p of paradas(); track $index; let i = $index; let primero = $first; let ultimo = $last) {
              <div class="panel" [class.card--ok]="p.estado === 'ENTREGADA'" [class.card--bad]="p.estado === 'NO_ENTREGADA'">
                <div class="row">
                  <b>{{ i + 1 }}</b>
                  @if (p.id) {
                    <span class="sp"><b>{{ nombreCliente(p.clienteId) }}</b>{{ p.folio ? ' · ' + p.folio : '' }}</span>
                  } @else {
                    <select class="select sp" [attr.aria-label]="'Cliente de la parada ' + (i + 1)" [value]="p.clienteId" (change)="elegirCliente(i, $any($event.target).value)">
                      <option value="">Elegir cliente…</option>
                      @for (c of clientes(); track c.id) { <option [value]="c.id" [disabled]="usado(c.id, i)">{{ c.nombre }} · {{ c.direccion }}</option> }
                    </select>
                  }
                  @if (p.estado !== 'PENDIENTE') {
                    <app-pill [tone]="p.estado === 'ENTREGADA' ? 'ok' : 'bad'">{{ p.estado === 'ENTREGADA' ? 'Entregada' : 'No entregada' }}</app-pill>
                  } @else {
                    <input type="time" class="input" style="width: 120px; min-height: 40px" [attr.aria-label]="'Hora estimada parada ' + (i + 1)" [value]="p.eta" (change)="editarParada(i, { eta: $any($event.target).value })" />
                  }
                  <button type="button" class="btn btn--ghost btn--sm" [disabled]="primero" aria-label="Subir" (click)="mover(i, -1)"><lucide-icon [img]="UpIcon" [size]="15" /></button>
                  <button type="button" class="btn btn--ghost btn--sm" [disabled]="ultimo" aria-label="Bajar" (click)="mover(i, 1)"><lucide-icon [img]="DownIcon" [size]="15" /></button>
                  <button type="button" class="btn btn--ghost btn--sm" aria-label="Quitar parada" [disabled]="p.estado !== 'PENDIENTE'" (click)="quitarParada(i)"><lucide-icon [img]="TrashIcon" [size]="15" /></button>
                </div>
                @if (p.estado === 'PENDIENTE') {
                  @if (!p.id && pedidoSugerido(p); as sug) {
                    <div class="row">
                      <span class="k sp">El cliente pidió {{ sug.folio }} desde la app para el {{ corto(sug.fechaCompromiso) }} ({{ sug.totalCentavos | money }}).</span>
                      <button type="button" class="btn btn--sm" (click)="usarPedido(i, sug)">Usar ese pedido</button>
                    </div>
                  }
                  @if (p.pedidoId && !p.id) { <p class="k">Programando el pedido de la app {{ p.folio }} (puedes ajustar cantidades).</p> }
                  @for (l of p.lineas; track $index; let j = $index) {
                    <div class="row">
                      <select class="select sp" [attr.aria-label]="'Producto ' + (j + 1)" [value]="l.productoId" (change)="editarLinea(i, j, { productoId: $any($event.target).value })">
                        <option value="">Producto…</option>
                        @for (pr of productosActivos(); track pr.id) { <option [value]="pr.id">{{ pr.sku }} · {{ pr.nombre }} ({{ pr.precioCajaCentavos | money }})</option> }
                      </select>
                      <input type="number" min="1" class="input" style="width: 90px; min-height: 40px" aria-label="Cajas" [value]="l.cantidad" (input)="editarLinea(i, j, { cantidad: +$any($event.target).value || 0 })" />
                      <span class="k">cajas</span>
                      <button type="button" class="btn btn--ghost btn--sm" aria-label="Quitar producto" [disabled]="p.lineas.length === 1" (click)="quitarLinea(i, j)"><lucide-icon [img]="TrashIcon" [size]="15" /></button>
                    </div>
                  }
                  <div class="row">
                    <button type="button" class="link" (click)="agregarLinea(i)">+ Agregar producto</button>
                    <input class="input sp" style="min-height: 38px" placeholder="Nota (opcional)" [value]="p.nota" (input)="editarParada(i, { nota: $any($event.target).value })" />
                  </div>
                }
              </div>
            } @empty {
              <p class="k">Agrega al menos una parada.</p>
            }

            @if (pinsForm().length) {
              <app-map style="height: 260px" [pins]="pinsForm()" [paths]="pathsForm()" label="Vista previa del recorrido" />
            }

            @if (cargaRecalculable()) {
              <div class="panel">
                <p class="v">Carga calculada: {{ totalCajas() }} cajas · {{ totalPedido() | money }}</p>
                <p class="k">Se carga lo pedido por producto. Agrega cajas extra si la unidad lleva excedente.</p>
                @for (c of cargaCalculada(); track c.productoId) {
                  <div class="row">
                    <span class="sp">{{ c.nombre }} · {{ c.pedidas }} pedidas</span>
                    <span class="k">extra</span>
                    <input type="number" min="0" class="input" style="width: 80px; min-height: 36px" [attr.aria-label]="'Cajas extra de ' + c.nombre" [value]="extra()[c.productoId] ?? 0" (input)="setExtra(c.productoId, +$any($event.target).value || 0)" />
                  </div>
                }
              </div>
            }
          }

          @if (formError()) { <p class="form-error" role="alert">{{ formError() }}</p> }
          <div class="row">
            <span class="k sp">{{ validacion() }}</span>
            <button type="button" class="btn btn--ghost btn--sm" (click)="formAbierto.set(false)">Cancelar</button>
            <button type="button" class="btn btn--sm" [disabled]="!!validacion() || guardando()" (click)="guardar()">{{ guardando() ? 'Guardando…' : editando() ? 'Guardar cambios' : 'Crear ruta' }}</button>
          </div>
        </div>
      </div>
    }
  `,
})
export class RutasAdminComponent implements OnInit {
  private admin = inject(AdminService);
  private cps = inject(CartaPorteService);
  readonly PlusIcon = Plus;
  readonly TrashIcon = Trash2;
  readonly UpIcon = ArrowUp;
  readonly DownIcon = ArrowDown;
  readonly RouteIcon = RouteIcon;
  readonly hoy = diaMas(0);
  corto = diaCorto;
  hora = hora;
  estado = (e: string) => ESTADO[e] ?? { texto: e, tono: '' as const };
  km = (m: number) => distancia(m);
  minutos = (s: number) => Math.round(s / 60);

  cargando = signal(true);
  error = signal<string | null>(null);
  avisoError = signal<string | null>(null);
  desde = signal(diaMas(-7));
  hasta = signal(diaMas(14));
  rutas = signal<RutaListado[]>([]);
  solicitados = signal<PedidoAdmin[]>([]);

  detalle = signal<RutaAdminDetalle | null>(null);
  cartaPorte = signal<CartaPorteRespuesta | null>(null);
  procesando = signal(false);
  accionError = signal<string | null>(null);

  // Catálogos del formulario
  repartidores = signal<Repartidor[]>([]);
  unidades = signal<UnidadAdmin[]>([]);
  clientes = signal<ClienteAdmin[]>([]);
  productos = signal<ProductoAdmin[]>([]);
  unidadesActivas = computed(() => this.unidades().filter((u) => u.activo));
  productosActivos = computed(() => this.productos().filter((p) => p.activo));

  // Formulario
  formAbierto = signal(false);
  editando = signal<RutaAdminDetalle | null>(null);
  guardando = signal(false);
  formError = signal<string | null>(null);
  codigo = signal('');
  fecha = signal(diaMas(1));
  repartidorId = signal('');
  unidadId = signal('');
  kmInicial = signal('');
  paradas = signal<ParadaForm[]>([]);
  extra = signal<Partial<Record<Id, number>>>({});
  regresar = signal(true);
  optimizando = signal(false);
  optimizacion = signal<OptimizacionRespuesta | null>(null);
  horaSalidaUsada = signal('08:00');

  paradasEditables = computed(() => this.editando()?.ruta.estado !== 'CERRADA');
  cargaRecalculable = computed(() => !this.editando() || this.editando()!.ruta.estado === 'PLANEADA');
  pendientesConCliente = computed(() => this.paradas().filter((p) => p.estado === 'PENDIENTE' && p.clienteId).length);

  ngOnInit() {
    void this.cargar();
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const [r, s] = await Promise.all([this.admin.rutas(this.desde(), this.hasta()), this.admin.pedidosSolicitados()]);
      this.rutas.set(r.rutas);
      this.solicitados.set(s);
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  resumenLineas(p: PedidoAdmin) {
    return p.lineas.map((l) => `${l.cantidad} ${l.sku}`).join(' · ');
  }

  // ───────── Detalle ─────────
  async ver(id: Id) {
    this.avisoError.set(null);
    this.accionError.set(null);
    this.cartaPorte.set(null);
    try {
      this.detalle.set(await this.admin.ruta(id));
    } catch (e) {
      this.avisoError.set(mensajeError(e));
    }
  }
  cerrarDetalle() {
    this.detalle.set(null);
    this.cartaPorte.set(null);
  }

  pinsDetalle = computed<MapPin[]>(() =>
    (this.detalle()?.paradas ?? []).map((p) => ({
      id: p.id,
      ubicacion: p.cliente.ubicacion,
      label: String(p.secuencia),
      title: p.cliente.nombre,
      status: p.estado === 'ENTREGADA' ? 'done' : p.estado === 'NO_ENTREGADA' ? 'alert' : undefined,
    })),
  );
  pathsDetalle = computed<MapPath[]>(() => [{ tone: 'blue', points: (this.detalle()?.paradas ?? []).map((p) => p.cliente.ubicacion) }]);

  async eliminar(d: RutaAdminDetalle) {
    if (!confirm(`¿Eliminar la ruta ${d.ruta.codigo} del ${diaCorto(d.ruta.fecha)}? Sus pedidos de preventa se borran y los de la app vuelven a "por programar".`)) return;
    await this.accion(async () => {
      await this.admin.eliminarRuta(d.ruta.id);
      this.cerrarDetalle();
      await this.cargar();
    });
  }

  async reabrir(d: RutaAdminDetalle) {
    if (!confirm(`¿Reabrir la ruta ${d.ruta.codigo}? Se anula su corte y quedará "En curso" hasta que se vuelva a liquidar.`)) return;
    await this.accion(async () => {
      this.detalle.set(await this.admin.reabrirRuta(d.ruta.id));
      await this.cargar();
    });
  }

  async verCartaPorte(d: RutaAdminDetalle) {
    await this.accion(async () => this.cartaPorte.set((await this.cps.obtener(d.ruta.id)).datos));
  }
  async simularCartaPorte(d: RutaAdminDetalle) {
    await this.accion(async () => this.cartaPorte.set(await this.cps.simular(d.ruta.id)));
  }

  private async accion(fn: () => Promise<void>) {
    this.procesando.set(true);
    this.accionError.set(null);
    try {
      await fn();
    } catch (e) {
      this.accionError.set(mensajeError(e));
    } finally {
      this.procesando.set(false);
    }
  }

  async cancelarPedido(p: PedidoAdmin) {
    if (!confirm(`¿Cancelar el pedido ${p.folio} de ${p.cliente.nombre}?`)) return;
    try {
      await this.admin.cancelarPedido(p.id);
      await this.cargar();
    } catch (e) {
      this.avisoError.set(mensajeError(e));
    }
  }

  // ───────── Formulario ─────────
  private async cargarCatalogos() {
    const [rep, uni, cli, pro] = await Promise.all([this.admin.repartidores(), this.admin.unidades(), this.admin.clientes(), this.admin.productos()]);
    this.repartidores.set(rep);
    this.unidades.set(uni);
    this.clientes.set(cli.filter((c) => !c.registroPendiente));
    this.productos.set(pro);
  }

  async abrirForm(d: RutaAdminDetalle | null) {
    this.formError.set(null);
    this.optimizacion.set(null);
    this.editando.set(d);
    this.detalle.set(null);
    this.cartaPorte.set(null);
    if (d) {
      this.codigo.set(d.ruta.codigo);
      this.fecha.set(d.ruta.fecha);
      this.repartidorId.set(d.repartidor.id);
      this.unidadId.set(d.unidad?.id ?? '');
      this.kmInicial.set(d.ruta.kmInicial !== null ? String(d.ruta.kmInicial) : '');
      this.paradas.set(
        d.paradas.map((p) => ({
          id: p.id,
          estado: p.estado,
          clienteId: p.cliente.id,
          eta: hora(p.etaPlaneada),
          nota: p.pedido?.nota ?? '',
          pedidoId: p.pedido?.id ?? null,
          folio: p.pedido?.folio ?? null,
          lineas: p.pedido?.lineas.map((l) => ({ productoId: l.productoId, cantidad: l.cantidad })) ?? [{ productoId: '', cantidad: 1 }],
        })),
      );
      // Excedente actual = cargado − pedido.
      const pedidas = new Map<Id, number>();
      for (const p of d.paradas) for (const l of p.pedido?.lineas ?? []) pedidas.set(l.productoId, (pedidas.get(l.productoId) ?? 0) + l.cantidad);
      this.extra.set(Object.fromEntries(d.carga.map((c) => [c.productoId, Math.max(0, c.cargadas - (pedidas.get(c.productoId) ?? 0))])));
    } else {
      this.codigo.set('');
      this.fecha.set(diaMas(1));
      this.repartidorId.set('');
      this.unidadId.set('');
      this.kmInicial.set('');
      this.paradas.set([]);
      this.extra.set({});
    }
    this.formAbierto.set(true);
    try {
      await this.cargarCatalogos();
      if (!d && !this.paradas().length) this.agregarParada();
    } catch (e) {
      this.formError.set(mensajeError(e));
    }
  }

  async nuevaConPedido(p: PedidoAdmin) {
    await this.abrirForm(null);
    this.fecha.set(p.fechaCompromiso >= this.hoy ? p.fechaCompromiso : diaMas(1));
    this.paradas.set([this.paradaDePedido(p)]);
  }

  private paradaDePedido(p: PedidoAdmin): ParadaForm {
    return {
      estado: 'PENDIENTE', clienteId: p.cliente.id, eta: '', nota: p.nota ?? '', pedidoId: p.id, folio: p.folio,
      lineas: p.lineas.map((l) => ({ productoId: l.productoId, cantidad: l.cantidad })),
    };
  }

  private cambio() {
    this.optimizacion.set(null); // el trazo deja de corresponder al nuevo orden
  }

  agregarParada() {
    this.paradas.update((ps) => [...ps, { estado: 'PENDIENTE', clienteId: '', eta: '', nota: '', pedidoId: null, folio: null, lineas: [{ productoId: '', cantidad: 1 }] }]);
    this.cambio();
  }
  quitarParada(i: number) {
    this.paradas.update((ps) => ps.filter((_, k) => k !== i));
    this.cambio();
  }
  mover(i: number, delta: number) {
    this.paradas.update((ps) => {
      const copia = [...ps];
      const [p] = copia.splice(i, 1);
      copia.splice(i + delta, 0, p!);
      return copia;
    });
    this.cambio();
  }
  editarParada(i: number, cambio: Partial<ParadaForm>) {
    this.paradas.update((ps) => ps.map((p, k) => (k === i ? { ...p, ...cambio } : p)));
  }
  elegirCliente(i: number, clienteId: string) {
    this.editarParada(i, { clienteId, pedidoId: null, folio: null });
    this.cambio();
  }
  pedidoSugerido(p: ParadaForm): PedidoAdmin | null {
    if (!p.clienteId || p.pedidoId) return null;
    return this.solicitados().find((s) => s.cliente.id === p.clienteId) ?? null;
  }
  usarPedido(i: number, sug: PedidoAdmin) {
    const base = this.paradaDePedido(sug);
    this.editarParada(i, { pedidoId: base.pedidoId, folio: base.folio, lineas: base.lineas, nota: base.nota });
  }
  agregarLinea(i: number) {
    this.paradas.update((ps) => ps.map((p, k) => (k === i ? { ...p, lineas: [...p.lineas, { productoId: '', cantidad: 1 }] } : p)));
  }
  quitarLinea(i: number, j: number) {
    this.paradas.update((ps) => ps.map((p, k) => (k === i ? { ...p, lineas: p.lineas.filter((_, x) => x !== j) } : p)));
  }
  editarLinea(i: number, j: number, cambio: Partial<LineaForm>) {
    this.paradas.update((ps) => ps.map((p, k) => (k === i ? { ...p, lineas: p.lineas.map((l, x) => (x === j ? { ...l, ...cambio } : l)) } : p)));
  }
  usado(clienteId: Id, i: number) {
    return this.paradas().some((p, k) => k !== i && p.clienteId === clienteId);
  }
  setExtra(productoId: Id, n: number) {
    this.extra.update((e) => ({ ...e, [productoId]: Math.max(0, n) }));
  }
  nombreCliente(id: Id | '') {
    return this.clientes().find((c) => c.id === id)?.nombre ?? this.editando()?.paradas.find((p) => p.cliente.id === id)?.cliente.nombre ?? '';
  }
  private ubicacion(id: Id | ''): Coordenadas | null {
    return this.clientes().find((c) => c.id === id)?.ubicacion ?? this.editando()?.paradas.find((p) => p.cliente.id === id)?.cliente.ubicacion ?? null;
  }

  // ───────── Optimizador ─────────
  async optimizar() {
    const pendientes = this.paradas()
      .map((p, i) => ({ p, i, u: this.ubicacion(p.clienteId) }))
      .filter((x) => x.p.estado === 'PENDIENTE' && x.u);
    if (pendientes.length < 2) return;
    this.optimizando.set(true);
    this.formError.set(null);
    try {
      const r = await this.admin.optimizar(pendientes.map((x) => ({ clave: String(x.i), ubicacion: x.u! })), this.regresar());
      const actuales = this.paradas();
      const resueltas = actuales.filter((p) => p.estado !== 'PENDIENTE');
      const sinCliente = actuales.filter((p) => p.estado === 'PENDIENTE' && !this.ubicacion(p.clienteId));
      // Hora de salida: la configurada; si la ruta ya está en curso, desde ahora.
      const enCurso = this.editando()?.ruta.estado === 'EN_CURSO';
      const salida = enCurso ? hora(new Date().toISOString()) : r.horaSalida;
      this.horaSalidaUsada.set(salida);
      let acumulado = 0;
      const ordenadas = r.tramos.map((t) => {
        acumulado += t.duracionS / 60;
        const eta = sumarMin(salida, acumulado);
        acumulado += r.minutosServicio;
        return { ...actuales[Number(t.clave)]!, eta };
      });
      this.paradas.set([...resueltas, ...ordenadas, ...sinCliente]);
      this.optimizacion.set(r);
    } catch (e) {
      this.formError.set(mensajeError(e));
    } finally {
      this.optimizando.set(false);
    }
  }

  pinsForm = computed<MapPin[]>(() => {
    const pins: MapPin[] = this.paradas().flatMap((p, i) => {
      const u = this.ubicacion(p.clienteId);
      return u
        ? [{ id: `${i}-${p.clienteId}`, ubicacion: u, label: String(i + 1), title: this.nombreCliente(p.clienteId), status: p.estado === 'ENTREGADA' ? ('done' as const) : p.estado === 'NO_ENTREGADA' ? ('alert' as const) : undefined }]
        : [];
    });
    const o = this.optimizacion();
    if (o) pins.unshift({ id: 'bodega', ubicacion: o.inicio, label: 'B', status: 'next', title: 'Bodega' });
    return pins;
  });
  pathsForm = computed<MapPath[]>(() => {
    const o = this.optimizacion();
    if (o) return [{ tone: 'blue', points: o.geometria }];
    return [{ tone: 'blue', points: this.pinsForm().map((p) => p.ubicacion) }];
  });

  cargaCalculada = computed(() => {
    const m = new Map<Id, number>();
    for (const p of this.paradas()) for (const l of p.lineas) if (l.productoId && l.cantidad > 0) m.set(l.productoId, (m.get(l.productoId) ?? 0) + l.cantidad);
    return [...m.entries()].map(([productoId, pedidas]) => ({ productoId, pedidas, nombre: this.productos().find((p) => p.id === productoId)?.nombre ?? '' }));
  });
  totalCajas = computed(() => this.cargaCalculada().reduce((a, c) => a + c.pedidas, 0));
  totalPedido = computed(() =>
    this.paradas().reduce(
      (a, p) => a + p.lineas.reduce((b, l) => b + (l.cantidad > 0 ? l.cantidad * (this.productos().find((x) => x.id === l.productoId)?.precioCajaCentavos ?? 0) : 0), 0),
      0,
    ),
  );

  validacion = computed(() => {
    if (!this.codigo().trim()) return 'Escribe el código de la ruta.';
    if (!this.editando() && (!this.fecha() || this.fecha() < this.hoy)) return 'La fecha debe ser hoy o posterior.';
    if (!this.repartidorId()) return 'Elige un repartidor.';
    if (!this.paradasEditables()) return '';
    if (!this.paradas().length) return 'Agrega al menos una parada.';
    for (const [i, p] of this.paradas().entries()) {
      if (!p.clienteId) return `Elige el cliente de la parada ${i + 1}.`;
      if (p.estado === 'PENDIENTE' && p.lineas.some((l) => !l.productoId || l.cantidad < 1)) return `Completa los productos de la parada ${i + 1}.`;
    }
    return '';
  });

  private paradasSolicitud() {
    return this.paradas().map((p) => ({
      ...(p.id ? { id: p.id } : {}),
      clienteId: p.clienteId as Id,
      eta: p.eta || null,
      nota: p.nota.trim() || null,
      ...(!p.id && p.pedidoId ? { pedidoId: p.pedidoId } : {}),
      lineas: p.lineas.filter((l) => l.productoId && l.cantidad > 0).map((l) => ({ productoId: l.productoId as Id, cantidad: l.cantidad })),
    }));
  }
  private cargaExtraSolicitud() {
    return Object.entries(this.extra())
      .filter(([id, n]) => (n ?? 0) > 0 && this.cargaCalculada().some((c) => c.productoId === id))
      .map(([productoId, cajas]) => ({ productoId, cajas: cajas ?? 0 }));
  }

  async guardar() {
    if (this.validacion()) return;
    this.guardando.set(true);
    this.formError.set(null);
    try {
      const e = this.editando();
      let resultado: RutaAdminDetalle;
      if (e) {
        resultado = await this.admin.editarRuta(e.ruta.id, {
          codigo: this.codigo().trim(),
          ...(e.ruta.estado === 'PLANEADA' ? { fecha: this.fecha() } : {}),
          repartidorId: this.repartidorId(),
          unidadId: this.unidadId() || null,
          ...(e.ruta.estado !== 'PLANEADA' && this.kmInicial() !== '' ? { kmInicial: Math.max(0, Math.round(+this.kmInicial())) } : {}),
          ...(this.paradasEditables() ? { paradas: this.paradasSolicitud() } : {}),
          ...(this.cargaRecalculable() ? { cargaExtra: this.cargaExtraSolicitud() } : {}),
        });
      } else {
        const sol: CrearRutaSolicitud = {
          codigo: this.codigo().trim(),
          fecha: this.fecha(),
          repartidorId: this.repartidorId(),
          unidadId: this.unidadId() || null,
          paradas: this.paradasSolicitud(),
          cargaExtra: this.cargaExtraSolicitud(),
        };
        resultado = await this.admin.crearRuta(sol);
      }
      this.formAbierto.set(false);
      await this.cargar();
      this.detalle.set(resultado);
    } catch (err) {
      this.formError.set(mensajeError(err));
    } finally {
      this.guardando.set(false);
    }
  }
}
