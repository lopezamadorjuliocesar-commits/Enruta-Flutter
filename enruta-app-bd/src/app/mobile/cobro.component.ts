// W-09 · Cobro (/m/parada/:id/cobro)
// Vista previa de cómo se aplicará el pago; la aplicación definitiva la hace el backend
// (primero la entrega de hoy, después los documentos más antiguos).
import { Component, Input, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { mensajeError } from '../core/api';
import { CobroContexto, FormaPago } from '../core/models';
import { CobroService } from '../core/services/cobro.service';
import { EntregaService } from '../core/services/entrega.service';
import { EstadoComponent } from '../shared/estado.component';
import { MoneyPipe } from '../shared/money.pipe';
import { ScreenComponent } from './screen.component';

interface DocVista {
  folio: string;
  saldoCentavos: number;
  esHoy: boolean;
}

const FORMAS: { id: FormaPago; etiqueta: string }[] = [
  { id: 'EFECTIVO', etiqueta: 'Efectivo' },
  { id: 'TRANSFERENCIA', etiqueta: 'Transferencia' },
  { id: 'CREDITO', etiqueta: 'Crédito' },
];

@Component({
  selector: 'app-cobro',
  standalone: true,
  imports: [ScreenComponent, MoneyPipe, EstadoComponent],
  host: { class: 'route-host' },
  template: `
    <app-screen title="Cobro" [sub]="ctx()?.cliente?.nombre ?? ''" [back]="'/m/parada/' + id" [actions]="true">
      <app-estado [cargando]="cargando()" [error]="error()" [desdeCache]="desdeCache()" (reintentar)="cargar()" />

      <div class="card">
        <div class="row"><span class="sp">Entrega de hoy</span><span class="v">{{ hoyCentavos() | money }}</span></div>
        <div class="row"><span class="k sp">Saldo anterior</span><span class="k">{{ saldoAnterior() | money }}</span></div>
      </div>

      <p class="section-label">Forma de pago</p>
      <div class="row">
        @for (f of formas; track f.id) {
          <button type="button" class="card paybtn" [class.on]="forma() === f.id" style="flex: 1; text-align: center" (click)="elegirForma(f.id)">{{ f.etiqueta }}</button>
        }
      </div>

      @if (forma() !== 'CREDITO') {
        <div class="field">
          <label for="recibido">Importe recibido</label>
          <input id="recibido" class="input" style="height: 36px; font-size: 15px" type="number" inputmode="decimal" min="0" step="0.01" [value]="recibidoPesos()" (input)="recibidoPesos.set($any($event.target).value)" />
        </div>

        <div class="card">
          <div class="row"><span class="sp">Se aplica a</span><span class="k">{{ aplicacion().length }} documento{{ aplicacion().length === 1 ? '' : 's' }}</span></div>
          @for (a of aplicacion(); track a.folio) {
            <p class="k">{{ a.esHoy ? 'Entrega ' : '' }}{{ a.folio }} · {{ a.importe | money }}{{ a.parcial ? ' parcial' : '' }}</p>
          }
        </div>

        @if (forma() === 'EFECTIVO') {
          <div class="row"><span class="v sp">Cambio</span><span class="v">{{ cambio() | money }}</span></div>
        }
        @if (forma() === 'TRANSFERENCIA' && recibido() > pendiente()) {
          <p class="form-error">La transferencia no puede exceder el saldo pendiente ({{ pendiente() | money }}).</p>
        }
      } @else {
        <div class="card" [class.card--bad]="excedeCredito()">
          <p class="v">Queda a crédito: {{ pendiente() | money }}</p>
          <p class="k">Crédito disponible antes de la entrega: {{ (ctx()?.cuenta?.disponibleCentavos ?? 0) | money }}</p>
          @if (excedeCredito()) {
            <p class="form-error">El saldo supera el límite de crédito del cliente.</p>
          }
        </div>
      }
      @if (envioError()) {
        <p class="form-error" role="alert">{{ envioError() }}</p>
      }

      <div data-actions class="contents">
        <button type="button" class="btn btn--ghost" style="flex: 1" (click)="imprimir()">Imprimir</button>
        <button type="button" class="btn" style="flex: 2" [disabled]="!ready() || enviando()" (click)="registrar()">{{ enviando() ? 'Guardando…' : 'Registrar cobro' }}</button>
      </div>
    </app-screen>
  `,
})
export class CobroComponent implements OnInit {
  @Input({ required: true }) id!: string;
  router = inject(Router);
  private cobros = inject(CobroService);
  private entregas = inject(EntregaService);

  readonly formas = FORMAS;
  cargando = signal(true);
  error = signal<string | null>(null);
  desdeCache = signal(false);
  enviando = signal(false);
  envioError = signal<string | null>(null);
  ctx = signal<CobroContexto | null>(null);
  forma = signal<FormaPago>('EFECTIVO');
  recibidoPesos = signal('0');

  /** Documentos con saldo en orden de aplicación (incluye la entrega aún no sincronizada). */
  docs = computed<DocVista[]>(() => {
    const c = this.ctx();
    const lista: DocVista[] = [];
    const borrador = this.entregas.borrador(this.id);
    const folioHoy = c?.entregaHoy?.folio ?? null;
    if (!folioHoy && borrador && borrador.totalCentavos > 0) {
      lista.push({ folio: 'de hoy (por sincronizar)', saldoCentavos: borrador.totalCentavos, esHoy: true });
    }
    for (const d of c?.documentos ?? []) lista.push({ folio: d.folio, saldoCentavos: d.saldoCentavos, esHoy: d.folio === folioHoy });
    return lista;
  });
  hoyCentavos = computed(() => this.docs().filter((d) => d.esHoy).reduce((s, d) => s + d.saldoCentavos, 0));
  saldoAnterior = computed(() => this.docs().filter((d) => !d.esHoy).reduce((s, d) => s + d.saldoCentavos, 0));
  pendiente = computed(() => this.hoyCentavos() + this.saldoAnterior());
  recibido = computed(() => Math.max(0, Math.round((parseFloat(this.recibidoPesos()) || 0) * 100)));

  aplicacion = computed(() => {
    let restante = this.recibido();
    const out: { folio: string; importe: number; parcial: boolean; esHoy: boolean }[] = [];
    for (const d of this.docs()) {
      if (restante <= 0) break;
      const importe = Math.min(restante, d.saldoCentavos);
      restante -= importe;
      out.push({ folio: d.folio, importe, parcial: importe < d.saldoCentavos, esHoy: d.esHoy });
    }
    return out;
  });
  cambio = computed(() => Math.max(0, this.recibido() - this.pendiente()));
  excedeCredito = computed(() => {
    const c = this.ctx();
    return !!c && this.pendiente() > c.cuenta.limiteCreditoCentavos;
  });
  ready = computed(() => {
    if (this.cargando() || this.pendiente() === 0) return false;
    if (this.forma() === 'CREDITO') return !this.excedeCredito();
    if (this.forma() === 'TRANSFERENCIA') return this.recibido() > 0 && this.recibido() <= this.pendiente();
    return this.recibido() > 0;
  });

  ngOnInit() {
    void this.cargar();
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const r = await this.cobros.contexto(this.id);
      this.ctx.set(r.datos);
      this.desdeCache.set(r.desdeCache);
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
      this.recibidoPesos.set(((this.hoyCentavos() || this.pendiente()) / 100).toFixed(2));
    }
  }

  elegirForma(f: FormaPago) {
    this.forma.set(f);
    if (f === 'TRANSFERENCIA' && this.recibido() > this.pendiente()) this.recibidoPesos.set((this.pendiente() / 100).toFixed(2));
  }

  imprimir() {
    window.print();
  }

  async registrar() {
    if (!this.ready()) return;
    this.enviando.set(true);
    this.envioError.set(null);
    try {
      await this.cobros.registrar(this.id, this.forma(), this.forma() === 'CREDITO' ? 0 : this.recibido());
      this.entregas.terminarParada(this.id);
      await this.router.navigateByUrl('/m/ruta');
    } catch (e) {
      this.envioError.set(mensajeError(e));
    } finally {
      this.enviando.set(false);
    }
  }
}
