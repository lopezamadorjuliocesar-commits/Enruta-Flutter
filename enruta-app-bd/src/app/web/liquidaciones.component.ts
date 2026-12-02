// Liquidaciones: revisión de cortes de ruta (aprobar / rechazar), rutas sin liquidar y exportación CSV.
import { Component, OnInit, inject, signal } from '@angular/core';
import { mensajeError } from '../core/api';
import { EstadoCorte, Id, LiquidacionDetalle, LiquidacionesRespuesta } from '../core/models';
import { AdminService } from '../core/services/admin.service';
import { descargarCsv, pesos } from '../shared/csv';
import { EstadoComponent } from '../shared/estado.component';
import { diaCorto, diaMas, hora } from '../shared/fechas';
import { MoneyPipe } from '../shared/money.pipe';
import { PillComponent } from '../shared/pill.component';
import { PaginaComponent } from './pagina.component';

const ESTADOS: { id: EstadoCorte | ''; texto: string; tono: '' | 'ok' | 'bad' | 'wait' | 'blue' }[] = [
  { id: '', texto: 'Todos', tono: '' },
  { id: 'PENDIENTE_APROBACION', texto: 'Por aprobar', tono: 'wait' },
  { id: 'CUADRADO', texto: 'Cuadrado', tono: 'ok' },
  { id: 'APROBADO', texto: 'Aprobado', tono: 'blue' },
  { id: 'RECHAZADO', texto: 'Rechazado', tono: 'bad' },
];
const FORMA: Record<string, string> = { EFECTIVO: 'Efectivo', TRANSFERENCIA: 'Transferencia', CREDITO: 'Crédito' };

@Component({
  selector: 'app-liquidaciones',
  standalone: true,
  imports: [PaginaComponent, EstadoComponent, PillComponent, MoneyPipe],
  template: `
    <app-pagina titulo="Liquidaciones">
      <button data-acciones type="button" class="btn btn--ghost btn--sm" [disabled]="!datos()?.cortes?.length" (click)="exportar()">Exportar CSV</button>

      <div class="toolbar">
        <div class="field"><label for="desde">Desde</label><input id="desde" type="date" class="input" [value]="desde()" (change)="desde.set($any($event.target).value); cargar()" /></div>
        <div class="field"><label for="hasta">Hasta</label><input id="hasta" type="date" class="input" [value]="hasta()" (change)="hasta.set($any($event.target).value); cargar()" /></div>
        <div class="row" style="padding-bottom: 6px; flex-wrap: wrap">
          @for (e of estados; track e.id) {
            <button type="button" class="chip" [class.chip--on]="estado() === e.id" (click)="estado.set(e.id); cargar()">{{ e.texto }}</button>
          }
        </div>
      </div>
      <app-estado [cargando]="cargando()" [error]="error()" (reintentar)="cargar()" />

      @if (datos(); as d) {
        <section class="kpis" aria-label="Totales">
          <div class="kpi"><p class="k">Cortes</p><p class="big">{{ d.totales.cortes }}</p><p class="k">{{ d.totales.pendientes }} por aprobar</p></div>
          <div class="kpi"><p class="k">Venta</p><p class="big">{{ d.totales.ventaCentavos | money }}</p></div>
          <div class="kpi"><p class="k">Efectivo sistema / declarado</p><p class="big" style="font-size: 20px">{{ d.totales.efectivoSistemaCentavos | money }}</p><p class="k">declarado {{ d.totales.efectivoDeclaradoCentavos | money }}</p></div>
          <div class="kpi"><p class="k">Diferencia neta</p><p class="big" [class.neg]="d.totales.diferenciaCentavos !== 0">{{ d.totales.diferenciaCentavos | money }}</p><p class="k">positivo = faltante</p></div>
        </section>

        <div class="tabla-wrap">
          <table class="tabla">
            <thead><tr><th>Fecha</th><th>Ruta</th><th>Repartidor</th><th class="num">Paradas</th><th class="num">Venta</th><th class="num">Efectivo sistema</th><th class="num">Declarado</th><th class="num">Diferencia</th><th>Estado</th></tr></thead>
            <tbody>
              @for (f of d.cortes; track f.corte.id) {
                <tr class="clicable" (click)="ver(f.corte.id)">
                  <td>{{ corto(f.ruta.fecha) }}</td>
                  <td><b>{{ f.ruta.codigo }}</b></td>
                  <td>{{ f.repartidor.nombre }}</td>
                  <td class="num">{{ f.corte.paradasResueltas }}/{{ f.corte.paradasTotales }}</td>
                  <td class="num">{{ f.corte.ventaCentavos | money }}</td>
                  <td class="num">{{ f.corte.efectivoSistemaCentavos | money }}</td>
                  <td class="num">{{ f.corte.efectivoDeclaradoCentavos | money }}</td>
                  <td class="num" [class.neg]="f.corte.diferenciaCentavos !== 0">{{ f.corte.diferenciaCentavos | money }}</td>
                  <td><app-pill [tone]="tono(f.corte.estado)">{{ texto(f.corte.estado) }}</app-pill></td>
                </tr>
              } @empty {
                <tr><td colspan="9" class="k">No hay liquidaciones en este periodo.</td></tr>
              }
            </tbody>
          </table>
        </div>

        @if (d.rutasSinCorte.length) {
          <p class="v">Rutas sin liquidar</p>
          <div class="tabla-wrap">
            <table class="tabla">
              <thead><tr><th>Fecha</th><th>Ruta</th><th>Repartidor</th><th>Estado</th><th class="num">Paradas resueltas</th></tr></thead>
              <tbody>
                @for (r of d.rutasSinCorte; track r.ruta.id) {
                  <tr>
                    <td>{{ corto(r.ruta.fecha) }}</td><td><b>{{ r.ruta.codigo }}</b></td><td>{{ r.repartidor.nombre }}</td>
                    <td>{{ r.ruta.estado === 'EN_CURSO' ? 'En curso' : 'Sin iniciar' }}</td>
                    <td class="num">{{ r.resueltas }}/{{ r.paradas }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      }
    </app-pagina>

    @if (detalle(); as det) {
      <div class="modal" (click)="cerrar()">
        <div class="modal__caja" (click)="$event.stopPropagation()" role="dialog" aria-modal="true" [attr.aria-label]="'Liquidación ' + det.ruta.codigo">
          <div class="row">
            <h2 class="v sp" style="font-size: 18px">Liquidación {{ det.ruta.codigo }} · {{ corto(det.ruta.fecha) }}</h2>
            <app-pill [tone]="tono(det.corte.estado)">{{ texto(det.corte.estado) }}</app-pill>
          </div>
          <p class="k">{{ det.repartidor.nombre }}{{ det.unidad ? ' · ' + det.unidad.nombre + ' ' + det.unidad.placa : '' }} · corte registrado {{ hora(det.corte.registradoEn) }}</p>

          <div class="columnas">
            <div class="panel">
              <p class="v">Efectivo</p>
              <div class="row"><span class="k sp">Cobrado en sistema</span><b>{{ det.corte.efectivoSistemaCentavos | money }}</b></div>
              <div class="row"><span class="k sp">Declarado</span><b>{{ det.corte.efectivoDeclaradoCentavos | money }}</b></div>
              <div class="row"><span class="k sp">{{ det.corte.diferenciaCentavos >= 0 ? 'Faltante' : 'Sobrante' }}</span><b [class.neg]="det.corte.diferenciaCentavos !== 0">{{ abs(det.corte.diferenciaCentavos) | money }}</b></div>
              <div class="row"><span class="k sp">Tolerancia</span><span>{{ det.corte.toleranciaCentavos | money }}</span></div>
              @if (det.corte.justificacion) { <p class="k"><b>Justificación del repartidor:</b> {{ det.corte.justificacion }}</p> }
              @if (det.corte.comentarioRevision) { <p class="k"><b>Revisión ({{ det.resueltoPor }}):</b> {{ det.corte.comentarioRevision }}</p> }
            </div>
            <div class="panel">
              <p class="v">Inventario</p>
              <div class="row"><span class="k sp">Cargado</span><b>{{ det.corte.cajasCargadas }}</b></div>
              <div class="row"><span class="k sp">Vendido</span><b>{{ det.corte.cajasVendidas }}</b></div>
              <div class="row"><span class="k sp">Devuelto</span><b>{{ det.corte.cajasDevueltas }}</b></div>
              <div class="row"><span class="k sp">Diferencia</span><b [class.neg]="difCajas(det) !== 0">{{ difCajas(det) }} cajas</b></div>
              <div class="row"><span class="k sp">Venta</span><b>{{ det.corte.ventaCentavos | money }}</b></div>
            </div>
          </div>

          <div class="tabla-wrap">
            <table class="tabla">
              <thead><tr><th>#</th><th>Cliente</th><th>Resultado</th><th class="num">Entregado</th><th>Cobros</th></tr></thead>
              <tbody>
                @for (p of det.paradas; track p.secuencia) {
                  <tr>
                    <td>{{ p.secuencia }}</td>
                    <td>{{ p.cliente }}</td>
                    <td>
                      @if (p.entrega) { {{ p.entrega.estado === 'COMPLETA' ? 'Completa' : 'Parcial (faltaron ' + p.entrega.cajasFaltantes + ')' }} · {{ p.entrega.folio }} }
                      @else if (p.noEntrega) { No entregada · {{ p.noEntrega.motivo }} }
                      @else { Pendiente }
                    </td>
                    <td class="num">{{ (p.entrega?.totalCentavos ?? 0) | money }}</td>
                    <td>
                      @for (c of p.cobros; track c.registradoEn) { <div>{{ forma(c.forma) }} {{ c.aplicadoCentavos | money }}</div> } @empty { — }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>

          @if (det.corte.estado === 'PENDIENTE_APROBACION') {
            <div class="field">
              <label for="coment">Comentario de revisión (obligatorio para rechazar)</label>
              <textarea id="coment" class="input input--area" style="min-height: 60px" [value]="comentario()" (input)="comentario.set($any($event.target).value)"></textarea>
            </div>
          }
          @if (accionError()) { <p class="form-error" role="alert">{{ accionError() }}</p> }
          <div class="row">
            <span class="sp"></span>
            <button type="button" class="btn btn--ghost btn--sm" (click)="cerrar()">Cerrar</button>
            @if (det.corte.estado === 'PENDIENTE_APROBACION') {
              <button type="button" class="btn btn--sm btn--danger" [disabled]="procesando() || comentario().trim().length < 5" (click)="resolver(det, false)">Rechazar</button>
              <button type="button" class="btn btn--sm" [disabled]="procesando()" (click)="resolver(det, true)">Aprobar</button>
            }
          </div>
        </div>
      </div>
    }
  `,
})
export class LiquidacionesComponent implements OnInit {
  private admin = inject(AdminService);
  readonly estados = ESTADOS;
  corto = diaCorto;
  hora = hora;
  abs = Math.abs;
  forma = (f: string) => FORMA[f] ?? f;
  texto = (e: EstadoCorte) => ESTADOS.find((x) => x.id === e)?.texto ?? e;
  tono = (e: EstadoCorte) => ESTADOS.find((x) => x.id === e)?.tono ?? ('' as const);

  cargando = signal(true);
  error = signal<string | null>(null);
  desde = signal(diaMas(-30));
  hasta = signal(diaMas(0));
  estado = signal<EstadoCorte | ''>('');
  datos = signal<LiquidacionesRespuesta | null>(null);
  detalle = signal<LiquidacionDetalle | null>(null);
  comentario = signal('');
  procesando = signal(false);
  accionError = signal<string | null>(null);

  ngOnInit() {
    void this.cargar();
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set(null);
    try {
      this.datos.set(await this.admin.liquidaciones(this.desde(), this.hasta(), this.estado() || undefined));
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  async ver(id: Id) {
    this.accionError.set(null);
    this.comentario.set('');
    try {
      this.detalle.set(await this.admin.liquidacion(id));
    } catch (e) {
      this.error.set(mensajeError(e));
    }
  }

  cerrar() {
    this.detalle.set(null);
  }

  difCajas(d: LiquidacionDetalle) {
    return d.corte.cajasCargadas - d.corte.cajasVendidas - d.corte.cajasDevueltas;
  }

  async resolver(d: LiquidacionDetalle, aprobar: boolean) {
    this.procesando.set(true);
    this.accionError.set(null);
    try {
      const texto = this.comentario().trim();
      if (aprobar) await this.admin.aprobarLiquidacion(d.corte.id, texto || null);
      else await this.admin.rechazarLiquidacion(d.corte.id, texto);
      this.detalle.set(await this.admin.liquidacion(d.corte.id));
      await this.cargar();
    } catch (e) {
      this.accionError.set(mensajeError(e));
    } finally {
      this.procesando.set(false);
    }
  }

  exportar() {
    const d = this.datos();
    if (!d) return;
    descargarCsv(
      `liquidaciones_${d.desde}_${d.hasta}`,
      d.cortes.map((f) => ({
        fecha: f.ruta.fecha,
        ruta: f.ruta.codigo,
        repartidor: f.repartidor.nombre,
        paradas_resueltas: f.corte.paradasResueltas,
        paradas_totales: f.corte.paradasTotales,
        venta: pesos(f.corte.ventaCentavos),
        efectivo_sistema: pesos(f.corte.efectivoSistemaCentavos),
        efectivo_declarado: pesos(f.corte.efectivoDeclaradoCentavos),
        diferencia: pesos(f.corte.diferenciaCentavos),
        cajas_cargadas: f.corte.cajasCargadas,
        cajas_vendidas: f.corte.cajasVendidas,
        cajas_devueltas: f.corte.cajasDevueltas,
        estado: this.texto(f.corte.estado),
        justificacion: f.corte.justificacion ?? '',
        revision: f.corte.comentarioRevision ?? '',
      })),
    );
  }
}
