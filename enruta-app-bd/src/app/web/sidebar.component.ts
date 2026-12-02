// Barra lateral de la consola web (torre de control / configuración).
import { Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { LogOut, LucideAngularModule } from 'lucide-angular';
import { AuthService } from '../core/services/auth.service';
import { WEB_NAV } from './nav';

@Component({
  selector: 'app-sidebar',
  standalone: true,
  imports: [RouterLink, RouterLinkActive, LucideAngularModule],
  host: { class: 'contents' },
  template: `
    <aside class="side">
      <p class="side__brand">EnRuta</p>
      <nav aria-label="Principal">
        @for (n of nav(); track n.label) {
          <a class="side__item" [routerLink]="n.to" routerLinkActive="on">
            <lucide-icon [img]="$any(n.icon)" [size]="17" />{{ n.label }}
          </a>
        }
      </nav>
      <button type="button" class="side__item side__logout" (click)="auth.cerrarSesion()">
        <lucide-icon [img]="LogOutIcon" [size]="17" />Salir · {{ auth.usuario()?.nombre }}
      </button>
    </aside>
  `,
})
export class SidebarComponent {
  auth = inject(AuthService);
  readonly LogOutIcon = LogOut;
  nav = computed(() => {
    const rol = this.auth.rol();
    return WEB_NAV.filter((n) => rol !== null && n.roles.includes(rol));
  });
}
