import { CompanyCodeComponent } from '../core/company-code.component';
import { ValidateFormDirective } from '../core/validate-form.directive';
import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import type { EnrutaState } from '../core/enruta-state.service';
import { OperatorProfileComponent } from '../operator/operator-profile.component';

@Component({
  selector: 'app-profile-screen',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, DatePipe, ValidateFormDirective, OperatorProfileComponent, CompanyCodeComponent],
  templateUrl: './profile-screen.component.html',
})
export class ProfileScreenComponent {
  @Input({ required: true }) app!: EnrutaState;
  readonly tabs = [{ id: 'general', label: 'General' }, { id: 'seguridad', label: 'Seguridad' }, { id: 'preferencias', label: 'Preferencias' }, { id: 'sesiones', label: 'Sesiones' }, { id: 'operador', label: 'Operador (Carta Porte)' }];
}
