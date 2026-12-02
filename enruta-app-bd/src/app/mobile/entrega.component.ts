// M-03 · Captura de entrega (/m/parada/:id/entrega)
import { Component, Input, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { mensajeError } from '../core/api';
import { Id } from '../core/models';
import { CatalogoService } from '../core/services/catalogo.service';
import { EntregaService } from '../core/services/entrega.service';
import { RutaService } from '../core/services/ruta.service';
import { EstadoComponent } from '../shared/estado.component';
import { MoneyPipe } from '../shared/money.pipe';
import { PillComponent } from '../shared/pill.component';
import { StepperComponent } from '../shared/stepper.component';
import { ScreenComponent } from './screen.component';

interface Linea {
  productoId: Id;
  nombre: string;
  precioCentavos: number;
  pedidas: number;
  entregadas: number;
  motivoId: Id | null;
}

@Component({
  selector: 'app-entrega',
  standalone: true,
  imports: [ScreenComponent, PillComponent, StepperComponent, MoneyPipe, EstadoComponent],
  host: { class: 'route-host' },
  template: `
    <app-screen title="Entrega" [sub]="cliente() + ' · ' + lines().length + ' productos'" [back]="'/m/parada/' + id" [actions]="true">
      <app-pill data-right tone="blue">{{ folio() }}</app-pill>
      <app-estado [cargando]="cargando()" [error]="error()" (reintentar)="cargar()" />

      @for (l of lines(); track l.productoId) {
        <div class="card" [class.card--bad]="l.pedidas - l.entregadas > 0">
          <div class="row">
            <span class="v sp">{{ l.nombre }}</span>
            <span class="k">{{ l.precioCentavos | money }} / caja</span>
          </div>
          <div class="row" style="margin-top: 8px">
            <span class="k sp">Pedido {{ l.pedidas }} {{ l.pedidas === 1 ? 'caja' : 'cajas' }}</span>
            <app-stepper [value]="l.entregadas" [max]="l.pedidas" [label]="'cajas de ' + l.nombre" (valueChange)="setEntregadas(l.productoId, $event)" />
          </div>
          @if (l.pedidas - l.entregadas > 0) {
            <hr class="divider" />
            <div class="row">
              <span class="k">Falta {{ l.pedidas - l.entregadas }} {{ l.pedidas - l.entregadas === 1 ? 'caja' : 'cajas' }}</span>
              <select
                class="select sp"
                [class.select--req]="!l.motivoId"
                [attr.aria-label]="'Motivo del faltante de ' + l.nombre"
                (change)="setMotivo(l.productoId, $any($event.target).value)"
              >
                <option value="" [selected]="!l.motivoId">Elegir motivo</option>
                @for (m of motivos(); track m.id) {
                  <option [value]="m.id" [selected]="l.motivoId === m.id">{{ m.descripcion }}</option>
                }
              </select>
            </div>
          }
        </div>
      }

      <div class="row">
        <button type="button" class="btn btn--ghost" style="flex: 1; min-height: 44px; font-size: 14px" disabled title="Disponible con el módulo de autoventa">Agregar producto</button>
        <button type="button" class="btn btn--ghost" style="flex: 1; min-height: 44px; font-size: 14px" disabled title="Disponible próximamente">Devolución</button>
      </div>

      <div data-actions class="contents">
        <div class="sp">
          <p class="k">Total a entregar</p>
          <p class="big">{{ total() | money }}</p>
        </div>
        <button type="button" class="btn" style="width: 130px" [disabled]="blocked()" (click)="next()">Continuar</button>
      </div>
    </app-screen>
  `,
})
export class EntregaComponent implements OnInit {
  @Input({ required: true }) id!: string;
  private router = inject(Router);
  private rutas = inject(RutaService);
  private entregas = inject(EntregaService);
  private catalogos = inject(CatalogoService);

  cargando = signal(true);
  error = signal<string | null>(null);
  cliente = signal('');
  folio = signal('Entrega');
  lines = signal<Linea[]>([]);
  motivos = computed(() => this.catalogos.motivos('DIFERENCIA_PRODUCTO'));
  total = computed(() => this.lines().reduce((s, l) => s + l.entregadas * l.precioCentavos, 0));
  blocked = computed(() => !this.lines().length || this.lines().some((l) => l.entregadas < l.pedidas && !l.motivoId));

  ngOnInit() {
    void this.cargar();
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set(null);
    try {
      await this.catalogos.cargar();
      const { datos } = await this.rutas.parada(this.id);
      this.cliente.set(datos.cliente.nombre);
      if (datos.pedido) this.folio.set(datos.pedido.folio);
      const borrador = this.entregas.borrador(this.id);
      this.lines.set(
        (datos.pedido?.lineas ?? []).map((l) => {
          const b = borrador?.lineas.find((x) => x.productoId === l.productoId);
          return {
            productoId: l.productoId,
            nombre: l.producto.nombre,
            precioCentavos: l.precioUnitarioCentavos,
            pedidas: l.cantidad,
            entregadas: b?.cantidadEntregada ?? l.cantidad,
            motivoId: b?.motivoFaltanteId ?? null,
          };
        }),
      );
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  setEntregadas(id: Id, n: number) {
    this.lines.update((ls) => ls.map((l) => (l.productoId === id ? { ...l, entregadas: n, motivoId: n >= l.pedidas ? null : l.motivoId } : l)));
  }
  setMotivo(id: Id, motivoId: string) {
    this.lines.update((ls) => ls.map((l) => (l.productoId === id ? { ...l, motivoId: motivoId || null } : l)));
  }

  next() {
    this.entregas.guardarBorrador({
      paradaId: this.id,
      totalCentavos: this.total(),
      lineas: this.lines().map((l) => ({
        productoId: l.productoId,
        cantidadEntregada: l.entregadas,
        motivoFaltanteId: l.entregadas < l.pedidas ? l.motivoId : null,
      })),
    });
    void this.router.navigate(['/m/parada', this.id, 'evidencia']);
  }
}
