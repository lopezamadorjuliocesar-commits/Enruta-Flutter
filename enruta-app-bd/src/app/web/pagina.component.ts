// Marco de las páginas de la consola web: barra lateral + contenido.
import { Component, Input } from '@angular/core';
import { SidebarComponent } from './sidebar.component';

@Component({
  selector: 'app-pagina',
  standalone: true,
  imports: [SidebarComponent],
  template: `
    <div class="shell shell--config">
      <app-sidebar />
      <main class="main">
        <div class="row">
          <h1 class="main__title sp">{{ titulo }}</h1>
          <ng-content select="[data-acciones]" />
        </div>
        <ng-content />
      </main>
    </div>
  `,
})
export class PaginaComponent {
  @Input({ required: true }) titulo = '';
}
