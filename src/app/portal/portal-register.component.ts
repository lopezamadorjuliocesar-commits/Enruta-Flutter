import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiClient, ApiError } from '../core/http/api-client';
import { DRIVER_BASE, DRIVER_LIST } from '../driver/driver.styles';
import { PORTAL_STYLES } from './portal.styles';

/** Registro público de un negocio: queda pendiente hasta que el distribuidor lo aprueba (Clientes → Solicitudes del portal). */
@Component({
  selector: 'app-portal-register',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink],
  styles: [DRIVER_BASE, DRIVER_LIST, PORTAL_STYLES],
  template: `
    <div class="shell">
      <header class="top"><span class="mark">E</span><span><strong>EnRuta</strong><small>Registro de negocio</small></span></header>
      @if (done()) {
        <section class="card" role="status" data-testid="register-done"><h1>¡Gracias!</h1><p>{{ done() }}</p><a class="btn primary" routerLink="/negocio">Ir a iniciar sesión</a></section>
      } @else {
        <section class="card">
          <h1>Registra tu negocio</h1><p class="muted">Tu distribuidor revisará la solicitud. Cuando la apruebe podrás pedir desde aquí.</p>
          <form (ngSubmit)="submit()" autocomplete="on">
            <label for="r-dist">RFC de tu distribuidor</label><input id="r-dist" name="dist" required maxlength="13" [ngModel]="f().distributorRfc" (ngModelChange)="set('distributorRfc', $event)">
            <label for="r-name">Nombre del negocio</label><input id="r-name" name="business" required [ngModel]="f().businessName" (ngModelChange)="set('businessName', $event)">
            <label for="r-contact">Nombre de contacto</label><input id="r-contact" name="contact" autocomplete="name" required [ngModel]="f().contactName" (ngModelChange)="set('contactName', $event)">
            <label for="r-phone">Teléfono</label><input id="r-phone" name="phone" type="tel" autocomplete="tel" [ngModel]="f().phone" (ngModelChange)="set('phone', $event)">
            <label for="r-address">Dirección de entrega</label><input id="r-address" name="address" autocomplete="street-address" required [ngModel]="f().address" (ngModelChange)="set('address', $event)">
            <label for="r-rfc">RFC del negocio (opcional)</label><input id="r-rfc" name="rfc" maxlength="13" [ngModel]="f().rfc" (ngModelChange)="set('rfc', $event)">
            <p><small class="muted">Ubicación: @if (lat() !== null) { {{ lat() }}, {{ lng() }} } @else { sin registrar }</small> <button class="ghost" type="button" (click)="locate()">Usar mi ubicación</button></p>
            <label for="r-email">Correo (para iniciar sesión)</label><input id="r-email" name="email" type="email" autocomplete="username" required [ngModel]="f().email" (ngModelChange)="set('email', $event)">
            <label for="r-pass">Contraseña</label><input id="r-pass" name="password" type="password" autocomplete="new-password" required [ngModel]="f().password" (ngModelChange)="set('password', $event)">
            <small class="muted">Mínimo 10 caracteres con mayúscula, minúscula y número.</small>
            @if (error()) { <div class="error" role="alert">{{ error() }}</div> }
            <button class="primary" type="submit" [disabled]="busy()">{{ busy() ? 'Enviando…' : 'Enviar solicitud' }}</button>
          </form>
          <p><small>¿Ya tienes cuenta? <a routerLink="/negocio">Inicia sesión</a></small></p>
        </section>
      }
    </div>`,
})
export class PortalRegisterComponent {
  private readonly api = inject(ApiClient);
  readonly f = signal({ distributorRfc: '', businessName: '', contactName: '', phone: '', address: '', rfc: '', email: '', password: '' });
  readonly lat = signal<number | null>(null); readonly lng = signal<number | null>(null);
  readonly busy = signal(false); readonly error = signal(''); readonly done = signal('');

  set(k: keyof ReturnType<typeof this.f>, v: string): void { this.f.update((x) => ({ ...x, [k]: v })); }
  locate(): void {
    navigator.geolocation?.getCurrentPosition((p) => { this.lat.set(+p.coords.latitude.toFixed(6)); this.lng.set(+p.coords.longitude.toFixed(6)); }, () => this.error.set('No se pudo obtener tu ubicación.'), { enableHighAccuracy: true, timeout: 15000 });
  }
  async submit(): Promise<void> {
    if (this.busy()) return; this.busy.set(true); this.error.set('');
    const x = this.f();
    try {
      const r = await this.api.post<{ message: string }>('/portal/register', { ...x, distributorRfc: x.distributorRfc.trim().toUpperCase(), email: x.email.trim().toLowerCase(), rfc: x.rfc.trim() || undefined, lat: this.lat() ?? undefined, lng: this.lng() ?? undefined });
      this.done.set(r.message);
    } catch (e) { this.error.set(e instanceof ApiError ? e.message : 'No hay conexión con el servidor.'); }
    finally { this.busy.set(false); }
  }
}
