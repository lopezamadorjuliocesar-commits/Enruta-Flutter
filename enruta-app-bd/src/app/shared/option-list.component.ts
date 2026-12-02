import { Component, EventEmitter, Input, Output } from '@angular/core';

export interface Opcion {
  id: string;
  etiqueta: string;
}

@Component({
  selector: 'app-option-list',
  standalone: true,
  template: `
    <div class="options" role="radiogroup" [attr.aria-label]="label">
      @for (opt of options; track opt.id) {
        <button type="button" role="radio" [attr.aria-checked]="value === opt.id" class="option" (click)="valueChange.emit(opt.id)">
          <span class="option__dot" aria-hidden="true"></span>{{ opt.etiqueta }}
        </button>
      }
    </div>
  `,
})
export class OptionListComponent {
  @Input() options: Opcion[] = [];
  /** id de la opción seleccionada. */
  @Input() value: string | null = null;
  @Input() label = '';
  @Output() valueChange = new EventEmitter<string>();
}
