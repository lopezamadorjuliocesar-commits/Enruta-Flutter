// Representación legible de la Carta Porte 3.1 SIMULADA y de los datos SICT (app del operador y consola web).
import { Component, Input, computed, signal } from '@angular/core';
import { CartaPorteRespuesta, DocumentoCartaPorte, Vigencia } from '../core/models';
import { diaCorto } from './fechas';
import { PillComponent } from './pill.component';

const VIGENCIA: Record<Vigencia, { texto: string; tono: '' | 'ok' | 'bad' | 'wait' }> = {
  VIGENTE: { texto: 'Vigente', tono: 'ok' },
  POR_VENCER: { texto: 'Por vencer', tono: 'wait' },
  VENCIDA: { texto: 'Vencida', tono: 'bad' },
  SIN_DATO: { texto: 'Sin dato', tono: '' },
};
const HORA = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Mexico_City' });

@Component({
  selector: 'app-carta-porte-vista',
  standalone: true,
  imports: [PillComponent],
  template: `
    @if (datos; as d) {
      <div class="row" style="flex-wrap: wrap; gap: 6px">
        <button type="button" class="chip" [class.chip--on]="vista() === 'cp'" (click)="vista.set('cp')">Carta Porte</button>
        <button type="button" class="chip" [class.chip--on]="vista() === 'sict'" (click)="vista.set('sict')">SICT</button>
      </div>

      @if (vista() === 'cp' && doc(); as c) {
        <div class="card" [class.card--ok]="!!d.emitida" [class.card--hl]="!d.emitida">
          <div class="row">
            <span class="v sp">Carta Porte {{ c.Version }} · Ruta {{ d.ruta.codigo }}</span>
            <app-pill [tone]="d.emitida ? 'ok' : 'wait'">{{ d.emitida ? 'Simulada' : 'Borrador' }}</app-pill>
          </div>
          @if (d.emitida; as e) {
            <p class="k">IdCCP <b>{{ e.idCcp }}</b></p>
            <p class="k">Folio {{ e.folioSimulado }}</p>
            <p class="k">Emitida {{ instante(e.emitidaEn) }} por {{ e.emitidaPor }}</p>
          }
          <p class="k" style="margin-top: 6px"><b>SIMULACIÓN SIN VALIDEZ FISCAL.</b> No se timbra ante el SAT.</p>
        </div>

        @if (d.faltantes.length) {
          <div class="card card--bad">
            <p class="v">Faltan datos para completarla</p>
            @for (f of d.faltantes; track f) { <p class="k">• {{ f }}</p> }
          </div>
        }

        <div class="card">
          <p class="v">Emisor (traslado propio)</p>
          <p class="k">{{ c.Emisor.Nombre }} · RFC {{ c.Emisor.Rfc || '—' }} · Régimen {{ c.Emisor.RegimenFiscal || '—' }}</p>
          <p class="k">Tipo de comprobante {{ c.TipoDeComprobante }} (traslado) · Transporte internacional: {{ c.CartaPorte.TranspInternac }}</p>
        </div>

        <div class="card">
          <div class="row"><span class="v sp">Ubicaciones</span><span class="k">{{ c.CartaPorte.TotalDistRec }} km en total (estimado)</span></div>
          @for (u of c.CartaPorte.Ubicaciones; track u.IDUbicacion) {
            <hr class="divider" />
            <div class="row">
              <span class="sp"><b>{{ u.IDUbicacion }}</b> · {{ u.TipoUbicacion }}</span>
              @if (u.DistanciaRecorrida) { <span class="k">{{ u.DistanciaRecorrida }} km</span> }
            </div>
            <p class="k">{{ u.NombreRemitenteDestinatario }} · RFC {{ u.RFCRemitenteDestinatario || '—' }}</p>
            <p class="k">{{ u.Domicilio.Calle }}{{ u.Domicilio.Colonia ? ', ' + u.Domicilio.Colonia : '' }} · CP {{ u.Domicilio.CodigoPostal || '—' }}</p>
            <p class="k">{{ u.TipoUbicacion === 'Origen' ? 'Salida' : 'Llegada' }}: {{ hora(u.FechaHoraSalidaLlegada) }}</p>
          }
        </div>

        <div class="card">
          <div class="row"><span class="v sp">Mercancías ({{ c.CartaPorte.Mercancias.NumTotalMercancias }})</span><span class="k">{{ c.CartaPorte.Mercancias.PesoBrutoTotal }} {{ c.CartaPorte.Mercancias.UnidadPeso }}</span></div>
          @for (m of c.CartaPorte.Mercancias.Mercancia; track m.Descripcion) {
            <div class="row"><span class="k sp">{{ m.BienesTransp || '¿clave?' }} · {{ m.Descripcion }}</span><span class="k">{{ m.Cantidad }} {{ m.ClaveUnidad }} · {{ m.PesoEnKg }} kg</span></div>
          }
        </div>

        <div class="card">
          <p class="v">Autotransporte</p>
          <p class="k">Permiso SICT {{ at()!.PermSCT || '—' }} · Núm. {{ at()!.NumPermisoSCT || '—' }}</p>
          <p class="k">Config. {{ at()!.IdentificacionVehicular.ConfigVehicular || '—' }} · Placa {{ at()!.IdentificacionVehicular.PlacaVM || '—' }} · Modelo {{ at()!.IdentificacionVehicular.AnioModeloVM ?? '—' }}</p>
          <p class="k">Seguro RC: {{ at()!.Seguros.AseguraRespCivil || '—' }} · Póliza {{ at()!.Seguros.PolizaRespCivil || '—' }}</p>
          @for (f of c.CartaPorte.FiguraTransporte; track f.RFCFigura) {
            <p class="k">Operador (figura {{ f.TipoFigura }}): {{ f.NombreFigura }} · RFC {{ f.RFCFigura || '—' }} · Licencia {{ f.NumLicencia || '—' }}</p>
          }
        </div>
        <p class="k">{{ d.nota }}</p>
      }

      @if (vista() === 'sict') {
        @if (d.sict.unidad; as u) {
          <div class="card">
            <div class="row"><span class="v sp">{{ u.nombre }} · {{ u.placa }}</span><app-pill [tone]="vig(u.estadoPoliza).tono">Póliza {{ vig(u.estadoPoliza).texto }}</app-pill></div>
            <p class="k">Permiso SICT: {{ u.permisoSict || '—' }} · Núm. {{ u.numPermisoSict || '—' }}</p>
            <p class="k">Configuración vehicular: {{ u.configVehicular || '—' }} · Peso bruto vehicular: {{ u.pesoBrutoVehicularTon ?? '—' }} t · Modelo {{ u.anioModelo ?? '—' }}</p>
            <p class="k">Aseguradora: {{ u.aseguradora || '—' }} · Póliza {{ u.poliza || '—' }} · vence {{ dia(u.polizaVigencia) || '—' }}</p>
          </div>
        } @else {
          <div class="card card--bad"><p class="k">La ruta no tiene unidad asignada.</p></div>
        }
        <div class="card">
          <div class="row"><span class="v sp">Operador · {{ d.sict.operador.nombre }}</span><app-pill [tone]="vig(d.sict.operador.estadoLicencia).tono">Licencia {{ vig(d.sict.operador.estadoLicencia).texto }}</app-pill></div>
          <p class="k">Licencia federal {{ d.sict.operador.licenciaNumero || '—' }} · Tipo {{ d.sict.operador.licenciaTipo || '—' }} · vence {{ dia(d.sict.operador.licenciaVigencia) || '—' }}</p>
          <p class="k">RFC {{ d.sict.operador.rfc || '—' }}</p>
        </div>
        <p class="k">Los datos de la unidad los mantiene el administrador (Catálogo → Unidades); los de la licencia, cada operador en "Mi cuenta".</p>
      }
    }
  `,
})
export class CartaPorteVistaComponent {
  private _datos: CartaPorteRespuesta | null = null;
  @Input() set datos(d: CartaPorteRespuesta | null) {
    this._datos = d;
    this.doc.set(d?.emitida?.documento ?? d?.documento ?? null);
  }
  get datos() {
    return this._datos;
  }
  vista = signal<'cp' | 'sict'>('cp');
  readonly doc = signal<DocumentoCartaPorte | null>(null);
  readonly at = computed(() => this.doc()?.CartaPorte.Mercancias.Autotransporte ?? null);
  vig = (v: Vigencia) => VIGENCIA[v];
  dia = diaCorto;
  /** Fecha-hora local de la Carta Porte ("YYYY-MM-DDTHH:mm:ss", sin zona) → "02/12 08:30". */
  hora = (local: string) => (local ? `${local.slice(8, 10)}/${local.slice(5, 7)} ${local.slice(11, 16)}` : '—');
  instante = (iso: string) => HORA.format(new Date(iso));
}
