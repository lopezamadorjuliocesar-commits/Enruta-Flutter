import { TestBed } from '@angular/core/testing';
import { CompanyCodeComponent } from './company-code.component';

describe('CompanyCodeComponent', () => {
  function render(code: string | null, label = false) {
    const f = TestBed.createComponent(CompanyCodeComponent);
    f.componentInstance.code = code; f.componentInstance.label = label; f.detectChanges();
    return f;
  }

  it('muestra el código de empresa con su botón de copiar', () => {
    const f = render('ENR-AB12', true);
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="company-code"] code')?.textContent?.trim()).toBe('ENR-AB12');
    expect(el.textContent).toContain('Código de empresa');
    expect(el.querySelector('button')?.getAttribute('aria-label')).toContain('ENR-AB12');
  });

  it('copia el código al portapapeles y lo confirma', async () => {
    const written: string[] = [];
    spyOn(navigator.clipboard, 'writeText').and.callFake(async (t: string) => { written.push(t); });
    const f = render('ENR-AB12');
    await f.componentInstance.copy(); f.detectChanges();
    expect(written).toEqual(['ENR-AB12']);
    expect((f.nativeElement as HTMLElement).querySelector('button')?.textContent).toContain('Copiado');
  });

  it('sin código no muestra un botón vacío (barra lateral) y en las páginas indica «—»', () => {
    expect((render(null).nativeElement as HTMLElement).querySelector('button')).toBeNull();
    expect((render('', true).nativeElement as HTMLElement).textContent).toContain('—');
  });
});
