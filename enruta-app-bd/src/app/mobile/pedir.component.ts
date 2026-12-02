// Pedir más (negocio): catálogo con cantidades, fecha deseada y seguimiento de pedidos.
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { mensajeError } from '../core/api';
import { CatalogoNegocio, Id, PedidoNegocio } from '../core/models';
import { OperacionRechazada } from '../core/offline/cola-offline.service';
import { PedidoService } from '../core/services/pedido.service';
import { EstadoComponent } from '../shared/estado.component';
import { diaCorto, diaMas } from '../shared/fechas';
import { MoneyPipe } from '../shared/money.pipe';
import { PillComponent } from '../shared/pill.component';
import { StepperComponent } from '../shared/stepper.component';
import { ScreenComponent } from './screen.component';

@Component({
  selector: 'app-pedir',
  standalone: true,
  imports: [ScreenComponent, EstadoComponent, MoneyPipe, PillComponent, StepperComponent],
  host: { class: 'route-host' },
  template: `
    <app-screen title="Pedir" sub="Arma tu pedido para la próxima visita" tone="client" tabs="negocio" [sync]="true" [actions]="!!cat()?.puedePedir">
      <app-estado [cargando]="cargando()" [error]="error()" [desdeCache]="desdeCache()" (reintentar)="cargar()" />

      @if (cat(); as c) {
        @if (!c.puedePedir) {
          <div class="card card--hl"><p class="v">Aún no puedes hacer pedidos</p><p class="k">{{ c.motivo }}</p></div>
        } @else {
          @for (p of c.productos; track p.id) {
            <div class="card" [class.card--hl]="(cant()[p.id] ?? 0) > 0">
              <div class="row">
                <div class="sp"><p class="v">{{ p.nombre }}</p><p class="k">{{ p.precioCajaCentavos | money }} por caja</p></div>
                <app-stepper [value]="cant()[p.id] ?? 0" [max]="200" [label]="'cajas de ' + p.nombre" (valueChange)="setCant(p.id, $event)" />
              </div>
            </div>
          }
          <div class="row">
            <div class="field sp"><label for="fecha">¿Para cuándo?</label><input id="fecha" type="date" class="input" [min]="manana" [max]="limite" [value]="fecha()" (change)="fecha.set($any($event.target).value)" /></div>
          </div>
          <div class="field"><label for="nota">Nota para el repartidor (opcional)</label><input id="nota" class="input" [value]="nota()" (input)="nota.set($any($event.target).value)" /></div>
          @if (envioError()) { <p class="form-error" role="alert">{{ envioError() }}</p> }
          @if (aviso()) { <p class="aviso-ok" role="status">{{ aviso() }}</p> }
        }

        @if (c.pedidos.length) {
          <p class="section-label">Mis pedidos</p>
          @for (p of c.pedidos; track p.id) {
            <div class="card">
              <div class="row">
                <span class="v sp">{{ p.folio }} · para el {{ corto(p.fechaCompromiso) }}</span>
                <app-pill [tone]="p.estado === 'SOLICITADO' ? 'wait' : 'blue'">{{ p.estado === 'SOLICITADO' ? 'En revisión' : 'Programado' }}</app-pill>
              </div>
              <p class="k">{{ resumen(p) }}</p>
              <div class="row">
                <span class="k sp">{{ p.programadoEn ? 'Ruta ' + p.programadoEn.rutaCodigo + ' · ' + corto(p.programadoEn.fecha) : 'El distribuidor lo asignará a una ruta' }}</span>
                <b>{{ p.totalCentavos | money }}</b>
              </div>
              @if (p.estado === 'SOLICITADO') {
                <button type="button" class="link" style="margin-top: 6px" (click)="cancelar(p.id)">Cancelar pedido</button>
              }
            </div>
          }
        }
      }

      <div data-actions class="contents">
        <div class="sp"><p class="k">{{ cajas() }} cajas</p><p class="big">{{ total() | money }}</p></div>
        <button type="button" class="btn" style="width: 150px" [disabled]="!cajas() || enviando() || !fecha()" (click)="enviar()">{{ enviando() ? 'Enviando…' : 'Enviar pedido' }}</button>
      </div>
    </app-screen>
  `,
})
export class PedirComponent implements OnInit {
  private svc = inject(PedidoService);
  readonly manana = diaMas(1);
  readonly limite = diaMas(30);
  corto = diaCorto;

  cargando = signal(true);
  error = signal<string | null>(null);
  desdeCache = signal(false);
  cat = signal<CatalogoNegocio | null>(null);
  cant = signal<Partial<Record<Id, number>>>({});
  fecha = signal(diaMas(1));
  nota = signal('');
  enviando = signal(false);
  envioError = signal<string | null>(null);
  aviso = signal<string | null>(null);

  cajas = computed(() => Object.values(this.cant()).reduce<number>((a, n) => a + (n ?? 0), 0));
  total = computed(() => (this.cat()?.productos ?? []).reduce((a, p) => a + (this.cant()[p.id] ?? 0) * p.precioCajaCentavos, 0));

  ngOnInit() {
    void this.cargar();
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const r = await this.svc.catalogo();
      this.cat.set(r.datos);
      this.desdeCache.set(r.desdeCache);
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  setCant(id: Id, n: number) {
    this.cant.update((c) => ({ ...c, [id]: n }));
    this.aviso.set(null);
  }

  resumen(p: PedidoNegocio) {
    return p.lineas.map((l) => `${l.cantidad} ${l.nombre}`).join(' · ');
  }

  async enviar() {
    this.enviando.set(true);
    this.envioError.set(null);
    try {
      const lineas = Object.entries(this.cant())
        .filter(([, n]) => (n ?? 0) > 0)
        .map(([productoId, cantidad]) => ({ productoId, cantidad: cantidad! }));
      const r = await this.svc.crear({ fechaDeseada: this.fecha(), nota: this.nota().trim() || null, lineas });
      this.cant.set({});
      this.nota.set('');
      this.aviso.set(r.estado === 'ENVIADA' ? 'Pedido enviado. El distribuidor lo programará en una ruta.' : 'Sin conexión: el pedido se enviará en cuanto haya señal.');
      await this.cargar();
    } catch (e) {
      this.envioError.set(e instanceof OperacionRechazada ? e.message : mensajeError(e));
    } finally {
      this.enviando.set(false);
    }
  }

  async cancelar(id: Id) {
    if (!confirm('¿Cancelar este pedido?')) return;
    try {
      await this.svc.cancelar(id);
      await this.cargar();
    } catch (e) {
      this.envioError.set(mensajeError(e));
    }
  }
}
