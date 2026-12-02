import { BarChart3, LayoutDashboard, Package, Receipt, Route as RouteIcon, Settings, Users } from 'lucide-angular';
import { Rol } from '../core/models';

export interface NavItem { label: string; icon: unknown; to: string; roles: Rol[] }

/** Menú de la consola web. ADMIN ve todo; SUPERVISOR, torre, liquidaciones y reportes. */
export const WEB_NAV: NavItem[] = [
  { label: 'Torre de control', icon: LayoutDashboard, to: '/web/torre', roles: ['SUPERVISOR', 'ADMIN'] },
  { label: 'Rutas', icon: RouteIcon, to: '/web/rutas', roles: ['ADMIN'] },
  { label: 'Clientes', icon: Users, to: '/web/clientes', roles: ['ADMIN'] },
  { label: 'Catálogo', icon: Package, to: '/web/catalogo', roles: ['ADMIN'] },
  { label: 'Liquidaciones', icon: Receipt, to: '/web/liquidaciones', roles: ['SUPERVISOR', 'ADMIN'] },
  { label: 'Reportes', icon: BarChart3, to: '/web/reportes', roles: ['SUPERVISOR', 'ADMIN'] },
  { label: 'Configuración', icon: Settings, to: '/web/config', roles: ['ADMIN'] },
];
