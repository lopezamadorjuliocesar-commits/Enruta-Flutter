// M-04 · Prueba de entrega (/m/parada/:id/evidencia): firma, fotos y ubicación
import { Component, Input, OnDestroy, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Camera, Check, LucideAngularModule, X } from 'lucide-angular';
import { mensajeError } from '../core/api';
import { ParadaDetalle } from '../core/models';
import { ConectividadService } from '../core/offline/conectividad.service';
import { AuthService } from '../core/services/auth.service';
import { CatalogoService } from '../core/services/catalogo.service';
import { EntregaService } from '../core/services/entrega.service';
import { GeoService, distanciaMetros } from '../core/services/geo.service';
import { RutaService } from '../core/services/ruta.service';
import { UploadService } from '../core/services/upload.service';
import { EstadoComponent } from '../shared/estado.component';
import { distancia, fechaHora } from '../shared/fechas';
import { MoneyPipe } from '../shared/money.pipe';
import { PillComponent } from '../shared/pill.component';
import { SignaturePadComponent } from '../shared/signature-pad.component';
import { ScreenComponent } from './screen.component';

interface Foto {
  id: string;
  blob: Blob;
  url: string;
}

@Component({
  selector: 'app-evidencia',
  standalone: true,
  imports: [ScreenComponent, PillComponent, SignaturePadComponent, LucideAngularModule, MoneyPipe, EstadoComponent],
  host: { class: 'route-host' },
  template: `
    <app-screen title="Evidencia de entrega" [sub]="(d()?.pedido?.folio ?? '') + ' · ' + (total() | money)" [back]="'/m/parada/' + id + '/entrega'" [actions]="true">
      <app-estado [cargando]="cargando()" [error]="error()" (reintentar)="cargar()" />

      <div class="card">
        <p class="k" style="margin-bottom: 8px">Firma de quien recibe{{ firmaObligatoria() ? '' : ' (opcional)' }}</p>
        <app-signature-pad #pad (inkedChange)="signed.set($event)" />
        <div class="row" style="margin-top: 10px">
          <input class="input sp" aria-label="Nombre de quien recibe" placeholder="Nombre de quien recibe" [value]="name()" (input)="name.set($any($event.target).value)" />
          <button type="button" class="link" (click)="pad.clear()">Borrar</button>
        </div>
      </div>

      <div class="card">
        <p class="k" style="margin-bottom: 8px">Fotografía · {{ photos().length }} de {{ maxFotos() }}{{ fotoObligatoria() ? '' : ' (opcional)' }}</p>
        <div class="photos">
          @for (p of photos(); track p.id; let i = $index) {
            <div class="photo" [style.backgroundImage]="'url(' + p.url + ')'">
              <span class="pill pill--ok photo__tag"><lucide-icon [img]="CheckIcon" [size]="12" />Lista</span>
              <button type="button" class="photo__x" [attr.aria-label]="'Quitar foto ' + (i + 1)" (click)="remove(p.id)">
                <lucide-icon [img]="XIcon" [size]="14" />
              </button>
            </div>
          }
          @if (photos().length < maxFotos()) {
            <button type="button" class="photo photo--add" (click)="file.click()">
              <lucide-icon [img]="CameraIcon" [size]="22" /><span>Agregar</span>
            </button>
          }
          <input #file type="file" accept="image/*" capture="environment" hidden (change)="add($event)" />
        </div>
      </div>

      <div class="card" [class.card--ok]="dentroDeRadio()" [class.card--bad]="distanciaM() !== null && !dentroDeRadio()">
        <div class="row">
          <span class="k sp">{{ distanciaM() === null ? 'Ubicación no disponible' : dentroDeRadio() ? 'Ubicación verificada' : 'Fuera del radio del cliente' }}</span>
          @if (distanciaM() !== null) {
            <app-pill [tone]="dentroDeRadio() ? 'ok' : 'bad'">{{ distanciaTexto() }}</app-pill>
          }
        </div>
        <p class="k" style="margin-top: 4px">{{ ahora() }} · dispositivo {{ dispositivo }}</p>
        @if (!red.enLinea()) {
          <p class="k">Sin señal: se guardará en el dispositivo y se enviará al recuperar señal.</p>
        }
      </div>

      @if (!ready() && !cargando()) {
        <p class="k">Para confirmar falta: {{ faltante() }}.</p>
      }
      @if (envioError()) {
        <p class="form-error" role="alert">{{ envioError() }}</p>
      }

      <div data-actions class="contents">
        <button type="button" class="btn btn--ghost" style="flex: 1" (click)="router.navigate(['/m/parada', id, 'entrega'])">Atrás</button>
        <button type="button" class="btn" style="flex: 2" [disabled]="!ready() || enviando()" (click)="confirmar()">{{ enviando() ? 'Guardando…' : 'Confirmar entrega' }}</button>
      </div>
    </app-screen>
  `,
})
export class EvidenciaComponent implements OnInit, OnDestroy {
  @Input({ required: true }) id!: string;
  @ViewChild('pad') pad!: SignaturePadComponent;
  router = inject(Router);
  red = inject(ConectividadService);
  private auth = inject(AuthService);
  private rutas = inject(RutaService);
  private entregas = inject(EntregaService);
  private catalogos = inject(CatalogoService);
  private geo = inject(GeoService);
  private uploads = inject(UploadService);

  readonly dispositivo = this.auth.dispositivoCodigo;
  readonly CheckIcon = Check;
  readonly XIcon = X;
  readonly CameraIcon = Camera;

  cargando = signal(true);
  error = signal<string | null>(null);
  enviando = signal(false);
  envioError = signal<string | null>(null);
  d = signal<ParadaDetalle | null>(null);
  total = signal(0);
  signed = signal(false);
  name = signal('');
  photos = signal<Foto[]>([]);
  distanciaM = signal<number | null>(null);
  ahora = signal(fechaHora(new Date().toISOString()));
  private reloj = setInterval(() => this.ahora.set(fechaHora(new Date().toISOString())), 1000);

  firmaObligatoria = computed(() => this.catalogos.campoObligatorio('FIRMA'));
  fotoObligatoria = computed(() => this.catalogos.campoObligatorio('FOTO'));
  maxFotos = computed(() => this.catalogos.configuracion()?.maxFotosEntrega ?? 3);
  radio = computed(() => this.catalogos.configuracion()?.radioGeocercaMetros ?? 150);
  dentroDeRadio = computed(() => this.distanciaM() !== null && this.distanciaM()! <= this.radio());
  distanciaTexto = computed(() => distancia(this.distanciaM()));
  ready = computed(
    () => (!this.firmaObligatoria() || this.signed()) && (!this.fotoObligatoria() || this.photos().length > 0) && this.name().trim().length > 2,
  );
  faltante = computed(() =>
    this.firmaObligatoria() && !this.signed() ? 'la firma' : this.fotoObligatoria() && !this.photos().length ? 'al menos una foto' : 'el nombre de quien recibe',
  );

  ngOnInit() {
    void this.cargar();
  }

  ngOnDestroy() {
    clearInterval(this.reloj);
    for (const p of this.photos()) URL.revokeObjectURL(p.url);
  }

  async cargar() {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const b = this.entregas.borrador(this.id);
      if (!b) {
        await this.router.navigate(['/m/parada', this.id, 'entrega']);
        return;
      }
      this.total.set(b.totalCentavos);
      await this.catalogos.cargar();
      const { datos } = await this.rutas.parada(this.id);
      this.d.set(datos);
      if (!this.name()) this.name.set(datos.cliente.contactoNombre);
      const lectura = await this.geo.obtener();
      if (lectura) this.distanciaM.set(distanciaMetros(lectura.ubicacion, datos.cliente.ubicacion));
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  async add(e: Event) {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    const blob = await this.uploads.comprimirFoto(f);
    this.photos.update((p) => [...p, { id: String(Date.now()), blob, url: URL.createObjectURL(blob) }]);
  }

  remove(id: string) {
    const foto = this.photos().find((p) => p.id === id);
    if (foto) URL.revokeObjectURL(foto.url);
    this.photos.update((p) => p.filter((x) => x.id !== id));
  }

  async confirmar() {
    if (!this.ready()) return;
    this.enviando.set(true);
    this.envioError.set(null);
    try {
      const firma = this.signed() ? await this.uploads.firmaDesdeCanvas(this.pad.canvas) : null;
      await this.entregas.registrarEntrega(this.id, {
        receptorNombre: this.name(),
        firma,
        fotos: this.photos().map((p) => p.blob),
      });
      await this.router.navigate(['/m/parada', this.id, 'cobro']);
    } catch (e) {
      this.envioError.set(mensajeError(e));
    } finally {
      this.enviando.set(false);
    }
  }
}
