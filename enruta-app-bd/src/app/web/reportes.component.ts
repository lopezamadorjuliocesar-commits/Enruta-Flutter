// Reportes: ventas, cobranza (antigüedad de saldos) y efectividad de entregas, con exportación CSV.
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { mensajeError } from '../core/api';
import { ReporteCobranza, ReporteEntregas, ReporteVentas } from '../core/models';
import { AdminService } from '../core/services/admin.service';
import { descargarCsv, pesos } from '../shared/csv';
import { EstadoComponent } from '../shared/estado.component';
import { diaCorto, diaMas } from '../shared/fechas';
import { MoneyPipe } from '../shared/money.pipe';
import { PaginaComponent } from './pagina.component';

type Tab = 'ventas' | 'cobranza' | 'entregas';
const FORMA: Record<string, string> = { EFECTIVO: 'Efectivo', TRANSFERENCIA: 'Transferencia', CREDITO: 'Crédito' };

@Component({
  selector: 'app-reportes',
  standalone: true,
  imports: [PaginaComponent, EstadoComponent, MoneyPipe],
  template: `
    <app-pagina titulo="Reportes">
      <button data-acciones type="button" class="btn btn--ghost btn--sm" (click)="exportar()">Exportar CSV</button>

      <div class="row">
        <button type="button" class="chip" [class.chip--on]="tab() === 'ventas'" (click)="cambiarTab('ventas')">Ventas</button>
        <button type="button" class="chip" [class.chip--on]="tab() === 'cobranza'" (click)="cambiarTab('cobranza')">Cobranza</button>
        <button type="button" class="chip" [class.chip--on]="tab() === 'entregas'" (click)="cambiarTab('entregas')">Entregas</button>
      </div>
      <div class="toolbar">
        <div class="field"><label for="desde">Desde</label><input id="desde" type="date" class="input" [value]="desde()" (change)="desde.set($any($event.target).value); cargar()" /></div>
        <div class="field"><label for="hasta">Hasta</label><input id="hasta" type="date" class="input" [value]="hasta()" (change)="hasta.set($any($event.target).value); cargar()" /></div>
        <div class="row" style="padding-bottom: 6px">
          <button type="button" class="chip" (click)="rango(0)">Hoy</button>
          <button type="button" class="chip" (click)="rango(6)">7 días</button>
          <button type="button" class="chip" (click)="rango(29)">30 días</button>
          <button type="button" class="chip" (click)="mesActual()">Este mes</button>
        </div>
      </div>
      <app-estado [cargando]="cargando()" [error]="error()" (reintentar)="cargar()" />

      @if (!cargando() && !error()) {
        @switch (tab()) {
          @case ('ventas') {
            @if (ventas(); as v) {
              <section class="kpis">
                <div class="kpi"><p class="k">Venta</p><p class="big">{{ v.totales.ventaCentavos | money }}</p></div>
                <div class="kpi"><p class="k">Entregas</p><p class="big">{{ v.totales.entregas }}</p></div>
                <div class="kpi"><p class="k">Cajas entregadas</p><p class="big">{{ v.totales.cajas }}</p></div>
                <div class="kpi"><p class="k">Ticket promedio</p><p class="big">{{ v.totales.ticketPromedioCentavos | money }}</p></div>
              </section>
              <div class="panel">
                <p class="v">Venta por día</p>
                <div class="barras">
                  @for (d of v.porDia; track d.dia) {
                    <div class="barra"><span>{{ corto(d.dia) }}</span><span class="barra__pista"><i [style.width.%]="pct(d.ventaCentavos, maxDia())"></i></span><span class="num">{{ d.ventaCentavos | money }}</span></div>
                  }
                </div>
              </div>
              <div class="columnas">
                <div class="panel">
                  <p class="v">Por ruta</p>
                  <div class="barras">
                    @for (r of v.porRuta; track r.ruta) {
                      <div class="barra"><span>{{ r.ruta }} · {{ r.entregas }}</span><span class="barra__pista"><i [style.width.%]="pct(r.ventaCentavos, v.porRuta[0].ventaCentavos)"></i></span><span class="num">{{ r.ventaCentavos | money }}</span></div>
                    } @empty { <p class="k">Sin ventas.</p> }
                  </div>
                </div>
                <div class="panel">
                  <p class="v">Por repartidor</p>
                  <div class="barras">
                    @for (r of v.porRepartidor; track r.repartidor) {
                      <div class="barra"><span>{{ r.repartidor }}</span><span class="barra__pista"><i [style.width.%]="pct(r.ventaCentavos, v.porRepartidor[0].ventaCentavos)"></i></span><span class="num">{{ r.ventaCentavos | money }}</span></div>
                    } @empty { <p class="k">Sin ventas.</p> }
                  </div>
                </div>
              </div>
              <div class="columnas">
                <div class="tabla-wrap">
                  <table class="tabla">
                    <thead><tr><th>Producto</th><th class="num">Cajas</th><th class="num">Venta</th></tr></thead>
                    <tbody>
                      @for (p of v.porProducto; track p.producto) { <tr><td>{{ p.producto }}</td><td class="num">{{ p.cajas }}</td><td class="num">{{ p.ventaCentavos | money }}</td></tr> }
                      @empty { <tr><td colspan="3" class="k">Sin ventas.</td></tr> }
                    </tbody>
                  </table>
                </div>
                <div class="tabla-wrap">
                  <table class="tabla">
                    <thead><tr><th>Cliente (top 15)</th><th class="num">Entregas</th><th class="num">Venta</th></tr></thead>
                    <tbody>
                      @for (c of v.porCliente; track c.cliente) { <tr><td>{{ c.cliente }}</td><td class="num">{{ c.entregas }}</td><td class="num">{{ c.ventaCentavos | money }}</td></tr> }
                      @empty { <tr><td colspan="3" class="k">Sin ventas.</td></tr> }
                    </tbody>
                  </table>
                </div>
              </div>
            }
          }
          @case ('cobranza') {
            @if (cobranza(); as c) {
              <section class="kpis">
                <div class="kpi"><p class="k">Saldo por cobrar</p><p class="big">{{ c.totales.saldoCentavos | money }}</p><p class="k">{{ c.totales.clientesConSaldo }} clientes · al {{ corto(c.corte) }}</p></div>
                <div class="kpi"><p class="k">Corriente</p><p class="big">{{ c.totales.corrienteCentavos | money }}</p></div>
                <div class="kpi"><p class="k">Vencido 1–30 días</p><p class="big neg">{{ (c.totales.vencido1a7Centavos + c.totales.vencido8a30Centavos) | money }}</p></div>
                <div class="kpi"><p class="k">Vencido +30 días</p><p class="big neg">{{ c.totales.vencidoMas30Centavos | money }}</p></div>
              </section>
              <div class="panel">
                <p class="v">Cobrado en el periodo ({{ corto(c.desde) }} – {{ corto(c.hasta) }})</p>
                @for (f of c.cobrosPeriodo; track f.forma) {
                  <div class="row"><span class="sp">{{ forma(f.forma) }} · {{ f.cobros }} cobros</span><b>{{ f.importeCentavos | money }}</b></div>
                } @empty { <p class="k">Sin cobros en el periodo.</p> }
              </div>
              <div class="tabla-wrap">
                <table class="tabla">
                  <thead><tr><th>Cliente</th><th class="num">Docs</th><th class="num">Corriente</th><th class="num">1–7 días</th><th class="num">8–30 días</th><th class="num">+30 días</th><th class="num">Saldo</th><th class="num">Límite</th></tr></thead>
                  <tbody>
                    @for (f of c.clientes; track f.cliente) {
                      <tr>
                        <td>{{ f.cliente }}</td><td class="num">{{ f.documentos }}</td>
                        <td class="num">{{ f.corrienteCentavos | money }}</td>
                        <td class="num" [class.neg]="f.vencido1a7Centavos > 0">{{ f.vencido1a7Centavos | money }}</td>
                        <td class="num" [class.neg]="f.vencido8a30Centavos > 0">{{ f.vencido8a30Centavos | money }}</td>
                        <td class="num" [class.neg]="f.vencidoMas30Centavos > 0">{{ f.vencidoMas30Centavos | money }}</td>
                        <td class="num"><b>{{ f.saldoCentavos | money }}</b></td>
                        <td class="num" [class.neg]="f.saldoCentavos > f.limiteCreditoCentavos">{{ f.limiteCreditoCentavos | money }}</td>
                      </tr>
                    } @empty { <tr><td colspan="8" class="k">No hay saldos pendientes.</td></tr> }
                  </tbody>
                </table>
              </div>
            }
          }
          @case ('entregas') {
            @if (entregas(); as e) {
              <section class="kpis">
                <div class="kpi"><p class="k">Efectividad</p><p class="big">{{ e.totales.efectividadPct }}%</p><p class="k">entregadas / visitas resueltas</p></div>
                <div class="kpi"><p class="k">Paradas</p><p class="big">{{ e.totales.paradas }}</p><p class="k">{{ e.totales.completas }} completas · {{ e.totales.parciales }} parciales · {{ e.totales.noEntregadas }} no entregadas · {{ e.totales.pendientes }} pendientes</p></div>
                <div class="kpi"><p class="k">Cajas faltantes</p><p class="big" [class.neg]="e.totales.cajasFaltantes > 0">{{ e.totales.cajasFaltantes }}</p><p class="k">de {{ e.totales.cajasPedidas }} pedidas</p></div>
                <div class="kpi"><p class="k">Incidencias de clientes</p><p class="big">{{ e.totales.incidencias }}</p></div>
              </section>
              <div class="columnas">
                <div class="panel">
                  <p class="v">No entregas por motivo</p>
                  <div class="barras">
                    @for (m of e.noEntregaPorMotivo; track m.motivo) {
                      <div class="barra"><span>{{ m.motivo }}</span><span class="barra__pista"><i class="bad" [style.width.%]="pct(m.casos, e.noEntregaPorMotivo[0].casos)"></i></span><span class="num">{{ m.casos }}</span></div>
                    } @empty { <p class="k">Sin no entregas.</p> }
                  </div>
                </div>
                <div class="panel">
                  <p class="v">Faltantes por motivo (cajas)</p>
                  <div class="barras">
                    @for (m of e.faltantesPorMotivo; track m.motivo) {
                      <div class="barra"><span>{{ m.motivo }}</span><span class="barra__pista"><i class="bad" [style.width.%]="pct(m.cajas, e.faltantesPorMotivo[0].cajas)"></i></span><span class="num">{{ m.cajas }}</span></div>
                    } @empty { <p class="k">Sin faltantes.</p> }
                  </div>
                </div>
              </div>
              <div class="columnas">
                <div class="tabla-wrap">
                  <table class="tabla">
                    <thead><tr><th>Ruta</th><th class="num">Paradas</th><th class="num">Entregadas</th><th class="num">No entregadas</th></tr></thead>
                    <tbody>
                      @for (r of e.porRuta; track r.ruta) { <tr><td>{{ r.ruta }}</td><td class="num">{{ r.paradas }}</td><td class="num">{{ r.entregadas }}</td><td class="num">{{ r.noEntregadas }}</td></tr> }
                      @empty { <tr><td colspan="4" class="k">Sin rutas en el periodo.</td></tr> }
                    </tbody>
                  </table>
                </div>
                <div class="panel">
                  <p class="v">Incidencias por motivo</p>
                  @for (m of e.incidenciasPorMotivo; track m.motivo) { <div class="row"><span class="sp">{{ m.motivo }}</span><b>{{ m.casos }}</b></div> }
                  @empty { <p class="k">Sin incidencias.</p> }
                </div>
              </div>
            }
          }
        }
      }
    </app-pagina>
  `,
})
export class ReportesComponent implements OnInit {
  private admin = inject(AdminService);
  corto = diaCorto;
  forma = (f: string) => FORMA[f] ?? f;

  tab = signal<Tab>('ventas');
  desde = signal(diaMas(-6));
  hasta = signal(diaMas(0));
  cargando = signal(true);
  error = signal<string | null>(null);
  ventas = signal<ReporteVentas | null>(null);
  cobranza = signal<ReporteCobranza | null>(null);
  entregas = signal<ReporteEntregas | null>(null);
  maxDia = computed(() => Math.max(0, ...(this.ventas()?.porDia ?? []).map((d) => d.ventaCentavos)));

  ngOnInit() {
    void this.cargar();
  }

  pct(valor: number, maximo: number | undefined) {
    return maximo ? Math.max(1, (valor / maximo) * 100) : 0;
  }

  cambiarTab(t: Tab) {
    this.tab.set(t);
    void this.cargar();
  }
  rango(dias: number) {
    this.hasta.set(diaMas(0));
    this.desde.set(diaMas(-dias));
    void this.cargar();
  }
  mesActual() {
    const hoy = diaMas(0);
    this.hasta.set(hoy);
    this.desde.set(`${hoy.slice(0, 8)}01`);
    void this.cargar();
  }

  async cargar() {
    if (this.desde() > this.hasta()) {
      this.error.set('"Desde" no puede ser posterior a "Hasta".');
      return;
    }
    this.cargando.set(true);
    this.error.set(null);
    try {
      if (this.tab() === 'ventas') this.ventas.set(await this.admin.reporteVentas(this.desde(), this.hasta()));
      if (this.tab() === 'cobranza') this.cobranza.set(await this.admin.reporteCobranza(this.desde(), this.hasta()));
      if (this.tab() === 'entregas') this.entregas.set(await this.admin.reporteEntregas(this.desde(), this.hasta()));
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  exportar() {
    const sufijo = `${this.desde()}_${this.hasta()}`;
    const v = this.ventas();
    const c = this.cobranza();
    const e = this.entregas();
    if (this.tab() === 'ventas' && v) {
      descargarCsv(`ventas_por_dia_${sufijo}`, v.porDia.map((d) => ({ dia: d.dia, entregas: d.entregas, venta: pesos(d.ventaCentavos) })));
      descargarCsv(`ventas_por_producto_${sufijo}`, v.porProducto.map((p) => ({ producto: p.producto, cajas: p.cajas, venta: pesos(p.ventaCentavos) })));
    }
    if (this.tab() === 'cobranza' && c) {
      descargarCsv(
        `cobranza_${c.corte}`,
        c.clientes.map((f) => ({
          cliente: f.cliente, documentos: f.documentos, corriente: pesos(f.corrienteCentavos), vencido_1_7: pesos(f.vencido1a7Centavos),
          vencido_8_30: pesos(f.vencido8a30Centavos), vencido_mas_30: pesos(f.vencidoMas30Centavos), saldo: pesos(f.saldoCentavos), limite: pesos(f.limiteCreditoCentavos),
        })),
      );
    }
    if (this.tab() === 'entregas' && e) {
      descargarCsv(`entregas_por_ruta_${sufijo}`, e.porRuta.map((r) => ({ ruta: r.ruta, paradas: r.paradas, entregadas: r.entregadas, no_entregadas: r.noEntregadas })));
      descargarCsv(`no_entregas_por_motivo_${sufijo}`, e.noEntregaPorMotivo.map((m) => ({ motivo: m.motivo, casos: m.casos })));
    }
  }
}
