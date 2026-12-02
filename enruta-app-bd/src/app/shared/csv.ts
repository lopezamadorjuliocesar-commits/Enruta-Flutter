/** Descarga un CSV (UTF-8 con BOM para que Excel respete acentos). */
export function descargarCsv(nombre: string, filas: Record<string, string | number | null | undefined>[]) {
  if (!filas.length) return;
  const columnas = Object.keys(filas[0]!);
  const celda = (v: string | number | null | undefined) => {
    const t = v == null ? '' : String(v);
    return /[",\n;]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const texto = [columnas.join(','), ...filas.map((f) => columnas.map((c) => celda(f[c])).join(','))].join('\n');
  const url = URL.createObjectURL(new Blob(['﻿' + texto], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre.endsWith('.csv') ? nombre : `${nombre}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Centavos → número con 2 decimales para CSV. */
export const pesos = (centavos: number) => (centavos / 100).toFixed(2);
