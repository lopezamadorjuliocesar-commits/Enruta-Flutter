import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiClient, ApiError } from '../core/http/api-client';

export interface OperatorData { userId: string; name: string; email: string; phone: string | null; rfc: string | null; curp: string | null; licenseNumber: string | null; licenseType: string | null; licenseExpiresAt: string | null; licenseStatus: 'VIGENTE' | 'POR_VENCER' | 'VENCIDA' | 'SIN_DATOS' }
const STATUS: Record<OperatorData['licenseStatus'], string> = { VIGENTE: 'Licencia vigente', POR_VENCER: 'Licencia por vencer (30 días o menos)', VENCIDA: 'Licencia vencida', SIN_DATOS: 'Sin vigencia registrada' };

/** Mi perfil → Operador: RFC, CURP y licencia federal (SICT). Se guardan en PostgreSQL y llenan la figura de transporte de la Carta Porte. */
@Component({
  selector: 'app-operator-profile',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule],
  template: `
    <p class="hint-line">Si conduces una unidad, estos datos llenan la figura de transporte de la Carta Porte (TipoFigura 01) y avisan cuando tu licencia federal está por vencer.</p>
    @if (data(); as d) { <p><span class="status-pill" [class.warn]="d.licenseStatus !== 'VIGENTE'" data-testid="license-status">{{ statusLabel(d.licenseStatus) }}</span></p> }
    <form class="inline-form" (ngSubmit)="save()">
      <label>RFC (persona física)<input name="orfc" maxlength="13" [ngModel]="f().rfc" (ngModelChange)="set('rfc', $event)"></label>
      <label>CURP<input name="ocurp" maxlength="18" [ngModel]="f().curp" (ngModelChange)="set('curp', $event)"></label>
      <label>No. de licencia federal<input name="olic" maxlength="16" [ngModel]="f().licenseNumber" (ngModelChange)="set('licenseNumber', $event)"></label>
      <label>Tipo de licencia<select name="otype" [ngModel]="f().licenseType" (ngModelChange)="set('licenseType', $event)"><option value="">—</option>@for (t of types; track t) { <option [value]="t">Tipo {{ t }}</option> }</select></label>
      <label>Vigencia<input name="oexp" type="date" [ngModel]="f().licenseExpiresAt" (ngModelChange)="set('licenseExpiresAt', $event)"></label>
      @if (error()) { <p class="hint-line" role="alert">{{ error() }}</p> }
      @if (notice()) { <p class="hint-line" role="status">{{ notice() }}</p> }
      <div class="form-actions"><button class="primary-button" type="submit" [disabled]="busy()">{{ busy() ? 'Guardando…' : 'Guardar datos de operador' }}</button></div>
    </form>`,
  styles: [`.status-pill{display:inline-block;padding:4px 12px;border-radius:999px;font-size:13px;font-weight:700;background:#e6f6ee;color:#17865b}.status-pill.warn{background:#fff4d6;color:#6b4e00}`],
})
export class OperatorProfileComponent implements OnInit {
  private readonly api = inject(ApiClient);
  readonly types = ['A', 'B', 'C', 'D', 'E', 'F'];
  readonly data = signal<OperatorData | null>(null);
  readonly f = signal({ rfc: '', curp: '', licenseNumber: '', licenseType: '', licenseExpiresAt: '' });
  readonly busy = signal(false); readonly error = signal(''); readonly notice = signal('');

  ngOnInit(): void { void this.load(); }
  private fill(d: OperatorData): void { this.data.set(d); this.f.set({ rfc: d.rfc ?? '', curp: d.curp ?? '', licenseNumber: d.licenseNumber ?? '', licenseType: d.licenseType ?? '', licenseExpiresAt: d.licenseExpiresAt ?? '' }); }
  async load(): Promise<void> { try { this.fill(await this.api.get<OperatorData>('/profile/operator')); } catch (e) { this.error.set(e instanceof ApiError ? e.message : 'No se pudieron cargar tus datos.'); } }
  set(k: 'rfc' | 'curp' | 'licenseNumber' | 'licenseType' | 'licenseExpiresAt', v: string): void { this.f.update((x) => ({ ...x, [k]: v })); }
  statusLabel(s: OperatorData['licenseStatus']): string { return STATUS[s]; }
  async save(): Promise<void> {
    if (this.busy()) return; this.busy.set(true); this.error.set(''); this.notice.set('');
    try { this.fill(await this.api.put<OperatorData>('/profile/operator', this.f())); this.notice.set('Datos de operador guardados.'); }
    catch (e) { this.error.set(e instanceof ApiError ? e.message : 'No se pudieron guardar.'); }
    finally { this.busy.set(false); }
  }
}
