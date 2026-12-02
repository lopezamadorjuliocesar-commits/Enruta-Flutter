// src/app/mobile/mobile-layout.component.ts
import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ColaOfflineService } from '../core/offline/cola-offline.service';

@Component({
  selector: 'app-mobile-layout',
  standalone: true,
  imports: [RouterOutlet],
  template: `
    <div class="mobile-root">
      <div class="device"><router-outlet /></div>
    </div>
  `,
})
export class MobileLayoutComponent {
  // Instancia la cola offline al entrar a la app móvil (arranca la sincronización automática).
  private cola = inject(ColaOfflineService);
}
