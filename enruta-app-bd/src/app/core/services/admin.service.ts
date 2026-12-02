// src/app/core/services/admin.service.ts — consola web: rutas, clientes, catálogo, liquidaciones y reportes.
// Operaciones en línea (no pasan por la cola offline).
import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API } from '../api';
import {
  ClienteAdmin,
  Coordenadas,
  EditarRutaSolicitud,
  OptimizacionRespuesta,
  PedidoAdmin,
  Corte,
  CrearRutaSolicitud,
  FechaDia,
  GuardarClienteSolicitud,
  GuardarMotivoSolicitud,
  GuardarProductoSolicitud,
  GuardarUnidadSolicitud,
  Id,
  LiquidacionDetalle,
  LiquidacionesRespuesta,
  MotivoAdmin,
  ProductoAdmin,
  ReporteCobranza,
  ReporteEntregas,
  ReporteVentas,
  Repartidor,
  RutaAdminDetalle,
  RutaListado,
  UnidadAdmin,
} from '../models';

const params = (obj: Record<string, string | null | undefined>) => {
  let p = new HttpParams();
  for (const [k, v] of Object.entries(obj)) if (v) p = p.set(k, v);
  return p;
};

@Injectable({ providedIn: 'root' })
export class AdminService {
  private http = inject(HttpClient);
  private get = <T>(url: string, p: Record<string, string | null | undefined> = {}) => firstValueFrom(this.http.get<T>(`${API}${url}`, { params: params(p) }));
  private post = <T>(url: string, body: unknown) => firstValueFrom(this.http.post<T>(`${API}${url}`, body));
  private put = <T>(url: string, body: unknown) => firstValueFrom(this.http.put<T>(`${API}${url}`, body));
  private del = (url: string) => firstValueFrom(this.http.delete<void>(`${API}${url}`));

  // Rutas
  repartidores = () => this.get<Repartidor[]>('/admin/repartidores');
  rutas = (desde?: FechaDia, hasta?: FechaDia) => this.get<{ desde: FechaDia; hasta: FechaDia; rutas: RutaListado[] }>('/admin/rutas', { desde, hasta });
  ruta = (id: Id) => this.get<RutaAdminDetalle>(`/admin/rutas/${id}`);
  crearRuta = (sol: CrearRutaSolicitud) => this.post<RutaAdminDetalle>('/admin/rutas', sol);
  eliminarRuta = (id: Id) => this.del(`/admin/rutas/${id}`);
  editarRuta = (id: Id, sol: EditarRutaSolicitud) => this.put<RutaAdminDetalle>(`/admin/rutas/${id}`, sol);
  reabrirRuta = (id: Id) => this.post<RutaAdminDetalle>(`/admin/rutas/${id}/reabrir`, {});
  optimizar = (paradas: { clave: string; ubicacion: Coordenadas }[], regresar = true) =>
    this.post<OptimizacionRespuesta>('/admin/rutas/optimizar', { paradas, regresar });
  pedidosSolicitados = () => this.get<PedidoAdmin[]>('/admin/pedidos', { estado: 'SOLICITADO' });
  cancelarPedido = (id: Id) => this.del(`/admin/pedidos/${id}`);

  // Clientes
  clientes = (q?: string, inactivos = false, pendientes = false) =>
    this.get<ClienteAdmin[]>('/admin/clientes', { q, inactivos: inactivos ? 'true' : null, pendientes: pendientes ? 'true' : null });
  aprobarCliente = (id: Id) => this.post<ClienteAdmin>(`/admin/clientes/${id}/aprobar`, {});
  crearCliente = (sol: GuardarClienteSolicitud) => this.post<ClienteAdmin>('/admin/clientes', sol);
  actualizarCliente = (id: Id, sol: GuardarClienteSolicitud) => this.put<ClienteAdmin>(`/admin/clientes/${id}`, sol);
  bajaCliente = (id: Id) => this.del(`/admin/clientes/${id}`);

  // Catálogo
  productos = () => this.get<ProductoAdmin[]>('/admin/productos');
  crearProducto = (sol: GuardarProductoSolicitud) => this.post<ProductoAdmin>('/admin/productos', sol);
  actualizarProducto = (id: Id, sol: Partial<GuardarProductoSolicitud>) => this.put<ProductoAdmin>(`/admin/productos/${id}`, sol);
  bajaProducto = (id: Id) => this.del(`/admin/productos/${id}`);
  unidades = () => this.get<UnidadAdmin[]>('/admin/unidades');
  crearUnidad = (sol: GuardarUnidadSolicitud) => this.post<UnidadAdmin>('/admin/unidades', sol);
  actualizarUnidad = (id: Id, sol: Partial<GuardarUnidadSolicitud>) => this.put<UnidadAdmin>(`/admin/unidades/${id}`, sol);
  bajaUnidad = (id: Id) => this.del(`/admin/unidades/${id}`);
  motivos = () => this.get<MotivoAdmin[]>('/admin/motivos');
  crearMotivo = (sol: GuardarMotivoSolicitud) => this.post<MotivoAdmin>('/admin/motivos', sol);
  actualizarMotivo = (id: Id, sol: Partial<Omit<GuardarMotivoSolicitud, 'tipo'>>) => this.put<MotivoAdmin>(`/admin/motivos/${id}`, sol);
  bajaMotivo = (id: Id) => this.del(`/admin/motivos/${id}`);

  // Liquidaciones
  liquidaciones = (desde?: FechaDia, hasta?: FechaDia, estado?: string) => this.get<LiquidacionesRespuesta>('/admin/liquidaciones', { desde, hasta, estado });
  liquidacion = (id: Id) => this.get<LiquidacionDetalle>(`/admin/liquidaciones/${id}`);
  aprobarLiquidacion = (id: Id, comentario: string | null) => this.post<Corte>(`/admin/liquidaciones/${id}/aprobar`, { comentario });
  rechazarLiquidacion = (id: Id, comentario: string) => this.post<Corte>(`/admin/liquidaciones/${id}/rechazar`, { comentario });

  // Reportes
  reporteVentas = (desde: FechaDia, hasta: FechaDia) => this.get<ReporteVentas>('/admin/reportes/ventas', { desde, hasta });
  reporteCobranza = (desde: FechaDia, hasta: FechaDia) => this.get<ReporteCobranza>('/admin/reportes/cobranza', { desde, hasta });
  reporteEntregas = (desde: FechaDia, hasta: FechaDia) => this.get<ReporteEntregas>('/admin/reportes/entregas', { desde, hasta });
}
