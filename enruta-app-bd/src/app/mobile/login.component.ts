// W-01 · Acceso
import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucideAngularModule, Fingerprint, WifiOff } from 'lucide-angular';
import { environment } from '../../environments/environment';
import { mensajeError } from '../core/api';
import { AuthService } from '../core/services/auth.service';
import { LogoComponent } from '../shared/logo.component';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [LogoComponent, LucideAngularModule, RouterLink],
  host: { class: 'route-host' },
  template: `
    <div class="screen">
      <div class="login">
        <div class="login__top">
          <app-logo size="lg" />
          <p>Distribución y entrega directa</p>
        </div>

        <form class="login__form" (submit)="entrar($event)">
          <div class="seg" role="radiogroup" aria-label="Tipo de acceso">
            <button type="button" role="radio" [attr.aria-checked]="rol() === 'repartidor'" (click)="rol.set('repartidor')">Repartidor</button>
            <button type="button" role="radio" [attr.aria-checked]="rol() === 'negocio'" (click)="rol.set('negocio')">Negocio</button>
          </div>

          @if (auth.aviso(); as a) {
            <p class="form-error" role="alert">{{ a }}</p>
          }

          <div class="field">
            <label for="empresa">Código de empresa</label>
            <input id="empresa" class="input" [value]="empresa()" (input)="empresa.set($any($event.target).value)" autocapitalize="none" autocorrect="off" required />
            <span class="hint">Con este código se descarga tu catálogo y la marca de tu empresa.</span>
          </div>
          <div class="field">
            <label for="usuario">Usuario</label>
            <input
              id="usuario"
              class="input"
              [value]="usuario()"
              (input)="usuario.set($any($event.target).value)"
              [placeholder]="rol() === 'repartidor' ? 'operador' : 'usuario del negocio'"
              autocapitalize="none"
              autocomplete="username"
              required
            />
          </div>
          <div class="field">
            <label for="pin">PIN de 4 dígitos</label>
            <input id="pin" class="input input--pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" placeholder="••••" autocomplete="current-password" [value]="pin()" (input)="setPin($any($event.target).value)" />
          </div>

          @if (error()) {
            <p class="form-error" role="alert">{{ error() }}</p>
          }

          <button type="submit" class="btn" style="display: block; width: 50%; margin: 6px auto 0;" [disabled]="enviando() || pin().length !== 4">
            {{ enviando() ? 'Entrando…' : 'Entrar' }}
          </button>
          <button type="button" class="btn btn--ghost" style="width: 50%" disabled title="Disponible próximamente">
            <lucide-icon [img]="FingerprintIcon" [size]="20" />Usar huella
          </button>

          <a class="link" style="text-align: center" routerLink="/m/registro">¿Tienes un negocio? Regístralo aquí</a>

          <p class="login__offline">
            <lucide-icon [img]="WifiOffIcon" [size]="14" />
            Modo sin conexión disponible: tus operaciones se guardan y se envían al recuperar señal.
          </p>
          @if (!produccion) {
            <p class="hint" style="text-align: center">Demo: empresa <b>distribuidora-norte</b> · usuarios lmartinez, dona.mari, supervisor, admin · PIN 1234</p>
          }
        </form>
      </div>
    </div>
  `,
})
export class LoginComponent {
  private router = inject(Router);
  auth = inject(AuthService);
  readonly produccion = environment.production;

  rol = signal<'repartidor' | 'negocio'>('repartidor');
  empresa = signal(this.auth.ultimaEmpresa);
  usuario = signal('');
  pin = signal('');
  enviando = signal(false);
  error = signal<string | null>(null);
  readonly FingerprintIcon = Fingerprint;
  readonly WifiOffIcon = WifiOff;

  setPin(value: string) {
    this.pin.set(value.replace(/\D/g, '').slice(0, 4));
  }

  async entrar(e: Event) {
    e.preventDefault();
    if (this.enviando()) return;
    this.error.set(null);
    this.enviando.set(true);
    try {
      const u = await this.auth.login(this.empresa().trim(), this.usuario().trim(), this.pin());
      await this.router.navigateByUrl(this.auth.inicioPorRol(u.rol));
    } catch (err) {
      this.error.set(mensajeError(err));
      this.pin.set('');
    } finally {
      this.enviando.set(false);
    }
  }
}
