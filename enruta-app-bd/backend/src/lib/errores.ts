/** Error de dominio con código HTTP y código legible para el frontend. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly codigo: string,
    mensaje: string,
    public readonly detalles?: unknown,
  ) {
    super(mensaje);
  }
}

export const noEncontrado = (que: string) => new ApiError(404, 'NO_ENCONTRADO', `${que} no encontrado`);
export const prohibido = (mensaje = 'No tienes permiso para esta operación') => new ApiError(403, 'PROHIBIDO', mensaje);
export const conflicto = (codigo: string, mensaje: string) => new ApiError(409, codigo, mensaje);
export const invalido = (codigo: string, mensaje: string, detalles?: unknown) => new ApiError(422, codigo, mensaje, detalles);
