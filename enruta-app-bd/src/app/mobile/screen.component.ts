// src/app/mobile/screen.component.ts
import { Component, Input, computed, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import {
  LucideAngularModule, ChevronLeft, ClipboardCheck, FileText, LogOut, Map as MapIcon, RefreshCw, Route as RouteIcon,
  ShoppingBasket, Truck, UserRound, WifiOff,
} from 'lucide-angular';
import { ColaOfflineService } from '../core/offline/cola-offline.service';
import { ConectividadService } from '../core/offline/conectividad.service';
import { AuthService } from '../core/services/auth.service';

interface Tab { to?: string; label: string; icon: unknown }

const TABS: Record<'repartidor' | 'negocio', Tab[]> = {
  repartidor: [
    { to: '/m/ruta', label: 'Ruta', icon: RouteIcon },
    { to: '/m/mapa', label: 'Mapa', icon: MapIcon },
    { to: '/m/corte', label: 'Corte', icon: ClipboardCheck },
    { to: '/m/documentos', label: 'Docs', icon: FileText },
    { to: '/m/cuenta', label: 'Cuenta', icon: UserRound },
  ],
  negocio: [
    { to: '/m/negocio', label: 'Entregas', icon: Truck },
    { to: '/m/pedir', label: 'Pedir', icon: ShoppingBasket },
    { to: '/m/cuenta', label: 'Mi cuenta', icon: UserRound },
  ],
};

/**
 * Marco de pantalla móvil: encabezado · franja de sincronización · contenido · barra de acción · pestañas.
 * Proyección: [data-right] → derecha del encabezado · [data-actions] → barra inferior.
 * La franja de sincronización muestra el estado real de la cola offline (IndexedDB).
 */
@Component({
  selector: 'app-screen',
  standalone: true,
  imports: [RouterLink, RouterLinkActive, LucideAngularModule],
  template: `
    <div class="screen">
      <header class="hd" [class.hd--client]="tone === 'client'">
        @if (back) {
          <button type="button" class="hd__back" aria-label="Volver" (click)="router.navigateByUrl(back)">
            <lucide-icon [img]="BackIcon" [size]="26" />
          </button>
        }
        <div class="sp">
          <h1 class="hd__title">{{ title }}</h1>
          @if (sub) {
            <p class="hd__sub">{{ sub }}</p>
          }
        </div>
        <ng-content select="[data-right]" />
        @if (salir) {
          <button type="button" class="hd__back" aria-label="Cerrar sesión" title="Cerrar sesión" (click)="auth.cerrarSesion()">
            <lucide-icon [img]="LogOutIcon" [size]="20" />
          </button>
        }
      </header>

      @if (sync && textoSync()) {
        <div class="sync" role="status" [class.sync--ok]="red.enLinea() && cola.conError().length === 0">
          <lucide-icon [img]="red.enLinea() ? SyncIcon : WifiOffIcon" [size]="14" />
          {{ textoSync() }}
          @if (cola.conError().length && red.enLinea()) {
            <button type="button" class="link sync__btn" (click)="reintentarErrores()">Reintentar</button>
          }
        </div>
      }

      <main class="body"><ng-content /></main>

      @if (actions) {
        <footer class="bar" [class.bar--col]="actionsColumn"><ng-content select="[data-actions]" /></footer>
      }

      @if (tabs) {
        <nav class="tabs" aria-label="Secciones">
          @for (t of tabList; track t.label) {
            @if (t.to) {
              <a class="tab" [routerLink]="t.to" routerLinkActive="on">
                <lucide-icon [img]="$any(t.icon)" [size]="22" />{{ t.label }}
              </a>
            } @else {
              <span class="tab tab--off" aria-disabled="true">
                <lucide-icon [img]="$any(t.icon)" [size]="22" />{{ t.label }}
              </span>
            }
          }
        </nav>
      }
    </div>
  `,
})
export class ScreenComponent {
  @Input({ required: true }) title = '';
  @Input() sub = '';
  @Input() back = '';
  @Input() tone: '' | 'client' = '';
  /** Muestra la franja de conexión / operaciones pendientes. */
  @Input() sync = false;
  @Input() salir = false;
  @Input() tabs: '' | 'repartidor' | 'negocio' = '';
  @Input() actions = false;
  @Input() actionsColumn = false;

  router = inject(Router);
  auth = inject(AuthService);
  cola = inject(ColaOfflineService);
  red = inject(ConectividadService);
  readonly BackIcon = ChevronLeft;
  readonly WifiOffIcon = WifiOff;
  readonly SyncIcon = RefreshCw;
  readonly LogOutIcon = LogOut;

  readonly textoSync = computed(() => {
    const n = this.cola.pendientes();
    const errores = this.cola.conError().length;
    const ops = (k: number) => `${k} ${k === 1 ? 'operación' : 'operaciones'}`;
    const partes: string[] = [];
    if (!this.red.enLinea()) partes.push(n ? `Sin conexión · ${ops(n)} por enviar` : 'Sin conexión · los cambios se guardan en el dispositivo');
    else if (n) partes.push(this.cola.sincronizando() ? `Sincronizando ${ops(n)}…` : `${ops(n)} por enviar`);
    if (errores) partes.push(`${ops(errores)} con error`);
    return partes.join(' · ');
  });

  get tabList(): Tab[] {
    return this.tabs ? TABS[this.tabs] : [];
  }

  reintentarErrores() {
    for (const op of this.cola.conError()) void this.cola.reintentar(op.id);
  }
}
