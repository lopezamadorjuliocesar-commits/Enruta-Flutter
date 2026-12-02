// src/app/core/services/upload.service.ts
// Subida de fotos y firmas a POST /api/v1/uploads (se guardan en backend/uploads/).
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API } from '../api';
import { Archivo, TipoArchivo, UploadRespuesta } from '../models';

@Injectable({ providedIn: 'root' })
export class UploadService {
  private http = inject(HttpClient);

  /** Exporta el dibujo de un <canvas> (firma) como PNG. */
  firmaDesdeCanvas(canvas: HTMLCanvasElement): Promise<Blob> {
    return new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('No se pudo exportar la firma'))), 'image/png'),
    );
  }

  /** Reduce una foto de cámara (máx. 1600 px, JPEG 0.8) para ahorrar datos y espacio offline. */
  async comprimirFoto(file: Blob, maxLado = 1600): Promise<Blob> {
    try {
      const bmp = await createImageBitmap(file);
      const escala = Math.min(1, maxLado / Math.max(bmp.width, bmp.height));
      if (escala === 1 && file.type === 'image/jpeg') return file;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bmp.width * escala);
      canvas.height = Math.round(bmp.height * escala);
      canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      return await new Promise<Blob>((res) => canvas.toBlob((b) => res(b ?? file), 'image/jpeg', 0.8));
    } catch {
      return file; // formato no decodificable (ej. HEIC en algunos navegadores): se envía tal cual
    }
  }

  /** Sube uno o varios archivos del mismo tipo. `idempotencyKey` evita duplicados al reintentar. */
  async subir(tipo: TipoArchivo, archivos: { blob: Blob; nombre: string }[], idempotencyKey?: string): Promise<Archivo[]> {
    const form = new FormData();
    for (const a of archivos) form.append('archivos', a.blob, a.nombre);
    const headers = idempotencyKey ? new HttpHeaders({ 'Idempotency-Key': idempotencyKey }) : undefined;
    const r = await firstValueFrom(this.http.post<UploadRespuesta>(`${API}/uploads?tipo=${tipo}`, form, { headers }));
    return r.archivos;
  }
}
