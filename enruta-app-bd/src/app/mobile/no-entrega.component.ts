// W-08 · No se entregó (/m/parada/:id/no-entrega)
import { Component, Input, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { LucideAngularModule, Camera, Check, X } from 'lucide-angular';
import { mensajeError } from '../core/api';
import { CatalogoService } from '../core/services/catalogo.service';
import { EntregaService } from '../core/services/entrega.service';
import { RutaService } from '../core/services/ruta.service';
import { UploadService } from '../core/services/upload.service';
import { EstadoComponent } from '../shared/estado.component';
import { diaMas } from '../shared/fechas';
import { OptionListComponent } from '../shared/option-list.component';
import { ScreenComponent } from './screen.component';

@Component({
  selector: 'app-no-entrega',
  standalone: true,
  imports: [ScreenComponent, OptionListComponent, EstadoComponent, LucideAngularModule],
  host: { class: 'route-host' },
  template: `
    <app-screen title="No se entregó" [sub]="cliente()" [back]="'/m/parada/' + id" [actions]="true">
      <app-estado [cargando]="cargando()" [error]="error()" (reintentar)="cargar()" />

      <p class="section-label">Motivo · obligatorio</p>
      <app-option-list [options]="opciones()" [value]="motivoId()" label="Motivo de no entrega" (valueChange)="motivoId.set($event)" />

      <div class="field">
        <label for="comentario">Comentario</label>
        <textarea id="comentario" class="input input--area" style="min-height: 64px; margin-top: 0" placeholder="Cortina abajo, vecina dice que abren…" [value]="comentario()" (input)="comentario.set($any($event.target).value)"></textarea>
      </div>

      <p class="k">Foto del local · obligatoria</p>
      @if (foto(); as f) {
        <div class="photo" style="height: 68px" [style.backgroundImage]="'url(' + f.url + ')'">
          <span class="pill pill--ok photo__tag"><lucide-icon [img]="CheckIcon" [size]="12" />Lista</span>
          <button type="button" class="photo__x" aria-label="Quitar foto" (click)="quitarFoto()">
            <lucide-icon [img]="XIcon" [size]="14" />
          </button>
        </div>
      } @else {
        <button type="button" class="photo photo--add" style="height: 68px" (click)="file.click()">
          <lucide-icon [img]="CameraIcon" [size]="22" /><span>Foto del local</span>
        </button>
      }
      <input #file type="file" accept="image/*" capture="environment" hidden (change)="addPhoto($event)" />

      <div class="row">
        <span class="k sp" style="font-weight: 600">Reprogramar</span>
        <button type="button" class="chip" [class.chip--on]="repro() === 'MANANA'" (click)="repro.set(repro() === 'MANANA' ? null : 'MANANA')">Mañana</button>
        <button type="button" class="chip" [class.chip--on]="repro() === 'OTRO'" (click)="repro.set(repro() === 'OTRO' ? null : 'OTRO')">Otro día</button>
      </div>
      @if (repro() === 'OTRO') {
        <div class="field">
          <label for="fecha">Fecha de la nueva visita</label>
          <input id="fecha" class="input" type="date" [min]="manana" [value]="otroDia()" (input)="otroDia.set($any($event.target).value)" />
        </div>
      }
      @if (envioError()) {
        <p class="form-error" role="alert">{{ envioError() }}</p>
      }

      <div data-actions class="contents">
        <button type="button" class="btn" style="flex: 1" [disabled]="!ready() || enviando()" (click)="registrar()">{{ enviando() ? 'Guardando…' : 'Registrar y continuar' }}</button>
      </div>
    </app-screen>
  `,
})
export class NoEntregaComponent implements OnInit, OnDestroy {
  @Input({ required: true }) id!: string;
  router = inject(Router);
  private catalogos = inject(CatalogoService);
  private entregas = inject(EntregaService);
  private rutas = inject(RutaService);
  private uploads = inject(UploadService);

  readonly manana = diaMas(1);
  cargando = signal(true);
  error = signal<string | null>(null);
  enviando = signal(false);
  envioError = signal<string | null>(null);
  cliente = signal('');
  motivoId = signal<string | null>(null);
  comentario = signal('');
  foto = signal<{ blob: Blob; url: string } | null>(null);
  repro = signal<'MANANA' | 'OTRO' | null>(null);
  otroDia = signal(diaMas(2));
  opciones = computed(() => this.catalogos.motivos('NO_ENTREGA').map((m) => ({ id: m.id, etiqueta: m.descripcion })));
  reprogramarPara = computed(() => (this.repro() === 'MANANA' ? this.manana : this.repro() === 'OTRO' ? this.otroDia() || null : null));
  ready = computed(() => !!this.motivoId() && this.foto() !== null && (this.repro() !== 'OTRO' || this.otroDia() >= this.manana));
  readonly CheckIcon = Check;
  readonly XIcon = X;
  readonly CameraIcon = Camera;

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
      if (!this.motivoId()) this.motivoId.set(this.opciones()[0]?.id ?? null);
      const { datos } = await this.rutas.parada(this.id);
      this.cliente.set(datos.cliente.nombre);
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  async addPhoto(e: Event) {
    const input = e.target as HTMLInputElement;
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

  async registrar() {
    const foto = this.foto();
    const motivoId = this.motivoId();
    if (!this.ready() || !foto || !motivoId) return;
    this.enviando.set(true);
    this.envioError.set(null);
    try {
      await this.entregas.registrarNoEntrega(this.id, {
        motivoId,
        comentario: this.comentario(),
        reprogramarPara: this.reprogramarPara(),
        foto: foto.blob,
      });
      await this.router.navigateByUrl('/m/ruta');
    } catch (e) {
      this.envioError.set(mensajeError(e));
    } finally {
      this.enviando.set(false);
    }
  }
}
