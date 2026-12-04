import { ChangeDetectionStrategy, Component, Input, signal } from '@angular/core';

/** Código de Empresa (ENR-XXXX) con botón para copiarlo: es lo que el administrador comparte con sus repartidores para entrar a la app móvil. */
@Component({
  selector: 'app-company-code',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (code) {
      <span class="company-code" data-testid="company-code">
        @if (label) { <small>Código de empresa</small> }
        <code>{{ code }}</code>
        <button type="button" class="company-code-copy" [attr.aria-label]="'Copiar el código de empresa ' + code" title="Copiar" (click)="copy()">{{ copied() ? '✓' : (label ? 'Copiar' : '⧉') }}</button>
      </span>
    } @else if (label) { <span class="company-code"><small>Código de empresa</small><code>—</code></span> }`,
  styles: [`
    .company-code { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .company-code small { color: #8695a4; font-size: 10px; }
    .company-code code { padding: 3px 8px; border: 1px solid #cfe0ee; border-radius: 6px; background: #f3f8fc; color: #14497a; font: 700 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .8px; user-select: all; }
    .company-code-copy { padding: 2px 8px; border: 1px solid #cfe0ee; border-radius: 6px; background: #fff; color: #14497a; font-size: 10px; font-weight: 600; cursor: pointer; }
    .company-code-copy:hover { background: #eef6fc; }`],
})
export class CompanyCodeComponent {
  @Input() code: string | null | undefined = '';
  /** Muestra la etiqueta «Código de empresa» (para cabeceras y páginas; en la barra lateral va solo el código). */
  @Input() label = false;
  readonly copied = signal(false);

  async copy(): Promise<void> {
    if (!this.code) return;
    try { await navigator.clipboard.writeText(this.code); } catch { this.fallbackCopy(this.code); }
    this.copied.set(true); setTimeout(() => this.copied.set(false), 1800);
  }
  private fallbackCopy(text: string): void {
    const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } finally { ta.remove(); }
  }
}
