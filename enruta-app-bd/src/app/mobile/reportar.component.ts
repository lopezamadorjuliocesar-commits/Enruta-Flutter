// W-12 · Reportar problema (negocio receptor)
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { LucideAngularModule, Camera, Check, X } from 'lucide-angular';
import { mensajeError } from '../core/api';
import { EntregaParaIncidencia } from '../core/models';
import { CatalogoService } from '../core/services/catalogo.service';
import { EntregaService } from '../core/services/entrega.service';
import { UploadService } from '../core/services/upload.service';
import { EstadoComponent } from '../shared/estado.component';
import { diaCorto, hora } from '../shared/fechas';
import { OptionListComponent } from '../shared/option-list.component';
import { StepperComponent } from '../shared/stepper.component';
import { ScreenComponent } from './screen.component';

@Component({
  selector: 'app-reportar',
  standalone: true,
  imports: [ScreenComponent, OptionListComponent, StepperComponent, EstadoComponent, LucideAngularModule],
  host: { class: 'route-host' },
  template: `
    <app-screen title="Reportar problema" back="/m/negocio" tone="client" [actions]="true">
      <app-estado [cargando]="cargando()" [error]="error()" (reintentar)="cargar()" />

      @if (e(); as e) {
        <div class="card">
          <p class="v">Entrega {{ e.folio }} · {{ cuando(e.registradaEn) }}</p>
          <p class="k">Recibida por {{ e.receptorNombre }}</p>
        </div>

        <p class="section-label">¿Qué pasó?</p>
        <app-option-list [options]="opciones()" [value]="motivoId()" label="Tipo de incidencia" (valueChange)="motivoId.set($event)" />

        <p class="section-label">Producto afectado</p>
        <div class="card">
          <select class="select" style="width: 100%" aria-label="Producto afectado" (change)="elegirProducto($any($event.target).value)">
            @for (l of e.lineas; track l.productoId) {
              <option [value]="l.productoId" [selected]="l.productoId === productoId()">{{ l.nombre }} ({{ l.cantidadEntregada }} entregadas)</option>
            }
          </select>
          <div class="row" style="margin-top: 8px">
            <span class="k sp">Cajas afectadas</span>
            <app-stepper [value]="qty()" [min]="1" [max]="maxQty()" [label]="'cajas afectadas'" (valueChange)="qty.set($event)" />
          </div>
        </div>

        <div class="field">
          <label for="comentario">Comentario (opcional)</label>
          <textarea id="comentario" class="input input--area" style="min-height: 56px; margin-top: 0" [value]="comentario()" (input)="comentario.set($any($event.target).value)"></textarea>
        </div>

        @if (foto(); as f) {
          <div class="photo" style="height: 68px" [style.backgroundImage]="'url(' + f.url + ')'">
            <span class="pill pill--ok photo__tag"><lucide-icon [img]="CheckIcon" [size]="12" />Lista</span>
            <button type="button" class="photo__x" aria-label="Quitar foto" (click)="quitarFoto()">
              <lucide-icon [img]="XIcon" [size]="14" />
            </button>
          </div>
        } @else {
          <button type="button" class="photo photo--add" style="height: 68px" (click)="file.click()">
            <lucide-icon [img]="CameraIcon" [size]="22" /><span>Foto de evidencia</span>
          </button>
        }
        <p class="k">Tu reporte llega al supervisor de la ruta y recibes respuesta en menos de 24 h.</p>
      }
      <input #file type="file" accept="image/*" capture="environment" hidden (change)="addPhoto($event)" />
      @if (envioError()) {
        <p class="form-error" role="alert">{{ envioError() }}</p>
      }

      <div data-actions class="contents">
        <button type="button" class="btn" style="flex: 1" [disabled]="!ready() || enviando()" (click)="enviar()">{{ enviando() ? 'Enviando…' : 'Enviar reporte' }}</button>
      </div>
    </app-screen>
  `,
})
export class ReportarComponent implements OnInit, OnDestroy {
  router = inject(Router);
  private entregas = inject(EntregaService);
  private catalogos = inject(CatalogoService);
  private uploads = inject(UploadService);

  cargando = signal(true);
  error = signal<string | null>(null);
  enviando = signal(false);
  envioError = signal<string | null>(null);
  e = signal<EntregaParaIncidencia | null>(null);
  motivoId = signal<string | null>(null);
  productoId = signal<string | null>(null);
  qty = signal(1);
  comentario = signal('');
  foto = signal<{ blob: Blob; url: string } | null>(null);
  opciones = computed(() => this.catalogos.motivos('INCIDENCIA').map((m) => ({ id: m.id, etiqueta: m.descripcion })));
  maxQty = computed(() => this.e()?.lineas.find((l) => l.productoId === this.productoId())?.cantidadEntregada ?? 1);
  ready = computed(() => !!this.e() && !!this.motivoId() && !!this.foto());
  readonly CheckIcon = Check;
  readonly XIcon = X;
  readonly CameraIcon = Camera;

  cuando(iso: string) {
    return `${diaCorto(iso)} ${hora(iso)}`;
  }

  ngOnInit() {
    void this.cargar();
  }
  ngOnDestroy() {
    const f = this.foto();
    if (f) URL.revokeObjectURL(f.url);
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set(null);
    try {
      await this.catalogos.cargar();
      const e = await this.entregas.ultimaEntrega();
      this.e.set(e);
      this.productoId.set(e.lineas[0]?.productoId ?? null);
      if (!this.motivoId()) this.motivoId.set(this.opciones()[0]?.id ?? null);
    } catch (err) {
      this.error.set(mensajeError(err));
    } finally {
      this.cargando.set(false);
    }
  }

  elegirProducto(id: string) {
    this.productoId.set(id);
    this.qty.set(1);
  }

  async addPhoto(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    const blob = await this.uploads.comprimirFoto(f);
    this.quitarFoto();
    this.foto.set({ blob, url: URL.createObjectURL(blob) });
  }

  quitarFoto() {
    const f = this.foto();
    if (f) URL.revokeObjectURL(f.url);
    this.foto.set(null);
  }

  async enviar() {
    const e = this.e();
    const foto = this.foto();
    const motivoId = this.motivoId();
    if (!e || !foto || !motivoId) return;
    this.enviando.set(true);
    this.envioError.set(null);
    try {
      await this.entregas.reportarIncidencia(
        { entregaId: e.entregaId, motivoId, productoId: this.productoId(), cantidad: this.qty(), comentario: this.comentario().trim() || null },
        foto.blob,
      );
      await this.router.navigateByUrl('/m/negocio');
    } catch (err) {
      this.envioError.set(mensajeError(err));
    } finally {
      this.enviando.set(false);
    }
  }
}
