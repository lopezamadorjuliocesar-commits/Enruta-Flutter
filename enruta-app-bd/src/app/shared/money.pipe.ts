import { Pipe, PipeTransform } from '@angular/core';

/** Formatea centavos (entero) como moneda MXN: 294650 → "$2,946.50". */
@Pipe({ name: 'money', standalone: true })
export class MoneyPipe implements PipeTransform {
  transform(centavos: number | null | undefined): string {
    if (centavos == null) return '';
    const pesos = centavos / 100;
    return new Intl.NumberFormat('es-MX', {
      style: 'currency',
      currency: 'MXN',
      minimumFractionDigits: centavos % 100 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(pesos);
  }
}
