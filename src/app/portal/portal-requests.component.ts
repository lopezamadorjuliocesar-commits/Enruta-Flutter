import { ChangeDetectionStrategy, Component, Input, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiClient, ApiError } from '../core/http/api-client';

interface Pending { id: string; name: string; contactName: string | null; email: string | null; phone: string | null; address: string | null; centerName: string | null; createdAt: string; user: { email: string } }

/**
 * Clientes → Portal de negocios: solicitudes de registro por aprobar y alta de acceso al portal para el cliente seleccionado.
 * Al aprobar, el cliente y su usuario quedan ACTIVOS y el negocio ya puede entrar en /negocio.
 */
@Component({
  selector: 'app-portal-requests',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule],
  template: `
    @if (pending().length) {
      <section class="panel portal-requests" data-testid="portal-requests">
        <div class="panel-heading"><div><h2>Solicitudes del portal de negocios</h2><p>{{ pending().length }} negocio(s) se registraron y esperan tu aprobación.</p></div></div>
        @for (p of pending(); track p.id) {
          <div class="portal-request" [attr.data-request]="p.name"><div><strong>{{ p.name }}</strong><small>{{ p.contactName }} · {{ p.user.email }}@if (p.phone) { · {{ p.phone }} }</small><small>{{ p.address }}@if (p.centerName) { · centro {{ p.centerName }} }</small></div>
            <div class="heading-actions"><button class="secondary-button" type="button" [disabled]="busy()" (click)="decide(p, false)">Rechazar</button><button class="primary-button" type="button" [disabled]="busy()" (click)="decide(p, true)">Aprobar</button></div></div>
        }
      </section>
    }
    @if (error()) { <p class="hint-line" role="alert">{{ error() }}</p> }
    @if (notice()) { <p class="hint-line" role="status">{{ notice() }}</p> }
    @if (clientId) {
      <details class="portal-access"><summary>Dar acceso al portal a {{ clientName }}</summary>
        <form (ngSubmit)="grant()"><label>Correo<input name="pe" type="email" required [ngModel]="email()" (ngModelChange)="email.set($event)"></label><label>Contraseña inicial<input name="pp" type="password" autocomplete="new-password" required [ngModel]="password()" (ngModelChange)="password.set($event)"></label>
          <button class="secondary-button" type="submit" [disabled]="busy()">Crear acceso</button><small>El negocio entra en <code>/negocio</code> y puede cambiar su contraseña con «Olvidé mi contraseña».</small></form></details>
    }`,
  styles: [`.portal-requests{margin-bottom:16px}.portal-request{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:12px 19px;border-top:1px solid var(--line,#e5eaf0)}
    .portal-request small{display:block;color:var(--muted,#708197)}.portal-access{margin:8px 0 14px}.portal-access form{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-top:8px}
    .portal-access label{display:flex;flex-direction:column;font-size:13px;gap:4px}`],
})
export class PortalRequestsComponent implements OnInit {
  private readonly api = inject(ApiClient);
  @Input() clientId: string | null = null;
  @Input() clientName = '';
  readonly pending = signal<Pending[]>([]); readonly busy = signal(false); readonly error = signal(''); readonly notice = signal('');
  readonly email = signal(''); readonly password = signal('');

  ngOnInit(): void { void this.load(); }
  async load(): Promise<void> { try { this.pending.set(await this.api.get<Pending[]>('/portal/pending')); } catch { /* sin permiso o sin conexión: la sección no se muestra */ } }
  async decide(p: Pending, approve: boolean): Promise<void> {
    if (!approve && !confirm(`¿Rechazar la solicitud de ${p.name}?`)) return;
    this.busy.set(true); this.error.set(''); this.notice.set('');
    try { await this.api.post(`/clients/${p.id}/portal/${approve ? 'approve' : 'reject'}`, {}); this.notice.set(approve ? `${p.name} ya puede entrar al portal. Recarga la lista de clientes para verlo.` : `Solicitud de ${p.name} rechazada.`); await this.load(); }
    catch (e) { this.error.set(e instanceof ApiError ? e.message : 'No se pudo completar.'); }
    finally { this.busy.set(false); }
  }
  async grant(): Promise<void> {
    if (!this.clientId) return; this.busy.set(true); this.error.set(''); this.notice.set('');
    try { await this.api.post(`/clients/${this.clientId}/portal/access`, { email: this.email().trim().toLowerCase(), password: this.password() }); this.notice.set(`${this.clientName} ya tiene acceso al portal con ${this.email().trim()}.`); this.email.set(''); this.password.set(''); }
    catch (e) { this.error.set(e instanceof ApiError ? e.message : 'No se pudo crear el acceso.'); }
    finally { this.busy.set(false); }
  }
}
