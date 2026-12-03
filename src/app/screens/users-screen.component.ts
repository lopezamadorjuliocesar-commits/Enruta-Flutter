import { ChangeDetectionStrategy, Component, Input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { EnrutaState } from '../core/enruta-state.service';

@Component({
  selector: 'app-users-screen',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule],
  templateUrl: './users-screen.component.html',
})
export class UsersScreenComponent {
  @Input({ required: true }) app!: EnrutaState;
  readonly copied = signal(false);

  /** Copia código de empresa, correo y PIN para pegarlos en un mensaje al repartidor. */
  async copyAll(d: { code: string; email: string; pin: string }): Promise<void> {
    const text = `EnRuta · Código de empresa: ${d.code} · Correo: ${d.email} · PIN: ${d.pin}`;
    try { await navigator.clipboard.writeText(text); } catch { /* el navegador bloqueó el portapapeles: el PIN sigue visible en pantalla */ }
    this.copied.set(true); setTimeout(() => this.copied.set(false), 1800);
  }
}
