import { CurrencyPipe, DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiClient, ApiError } from '../core/http/api-client';
import { PermissionStore } from '../core/rbac/permission.store';
import { SessionStore } from '../core/session/session.store';
import { DRIVER_BASE, DRIVER_LIST } from '../driver/driver.styles';
import { PORTAL_STYLES } from './portal.styles';

interface Product { id: string; sku: string; name: string; category: string | null; unit: string | null; description: string | null; priceCents: number | null; listPriceCents: number | null; promotion: { name?: string } | null }
interface OrderLine { productId: string; product: string; sku: string; unit: string | null; qty: number; qtyDelivered: number }
interface Order { id: string; status: 'OPEN' | 'DELIVERED' | 'PARTIAL' | 'CANCELLED'; origin: 'STAFF' | 'PORTAL'; notes: string | null; createdAt: string; updatedAt: string; lines: OrderLine[] }
interface Deliveries { upcoming: { routeId: string; route: string; status: string; day: string | null }[]; past: { visitId: string; route: string; day: string | null; visitStatus: string; deliveryStatus: string | null; totalCents: number; paidCents: number; incident: string | null; at: string }[] }
interface Me { client: { id: string; code: string | null; name: string; contactName: string | null; email: string | null; phone: string | null; rfc: string | null; address: string | null; lat: number | null; lng: number | null }; user: { name: string; email: string; phone: string | null }; company: { legalName: string | null } }
type Tab = 'pedir' | 'pedidos' | 'cuenta';

const ORDER_LABEL: Record<Order['status'], string> = { OPEN: 'Por entregar', DELIVERED: 'Entregado', PARTIAL: 'Entrega parcial', CANCELLED: 'Cancelado' };
const DELIVERY_LABEL: Record<string, string> = { DELIVERED: 'Entregado', PARTIAL: 'Parcial', FAILED: 'No entregado' };

/**
 * Portal web de negocios (mobile-first): el cliente pide (o «pide más» sobre su pedido abierto), consulta sus pedidos, sus próximas
 * visitas y entregas, y actualiza «Mi cuenta». Usa la misma sesión que el panel con el rol «Negocio» (permiso portal.use).
 */
@Component({
  selector: 'app-portal-home',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, CurrencyPipe, DatePipe],
  styles: [DRIVER_BASE, DRIVER_LIST, PORTAL_STYLES],
  template: `
    <div class="shell">
      <header class="top"><span class="mark">E</span><span><strong>EnRuta</strong><small>Negocio@if (me(); as m) { · {{ m.client.name }} }</small></span><span class="spacer"></span>
        @if (session.authenticated()) { <button class="ghost" type="button" (click)="logout()">Salir</button> }</header>

      @if (!session.authenticated()) {
        <section class="card">
          <h1>Portal de negocios</h1><p class="muted">Pide a tu distribuidor, revisa tus entregas y actualiza tus datos.</p>
          <form (ngSubmit)="login()" autocomplete="on">
            <label for="p-email">Correo</label><input id="p-email" name="email" type="email" autocomplete="username" [ngModel]="email()" (ngModelChange)="email.set($event)" required>
            <label for="p-pass">Contraseña</label><input id="p-pass" name="password" type="password" autocomplete="current-password" [ngModel]="password()" (ngModelChange)="password.set($event)" required>
            @if (error()) { <div class="error" role="alert">{{ error() }}</div> }
            <button class="primary" type="submit" [disabled]="busy()">{{ busy() ? 'Entrando…' : 'Entrar' }}</button>
          </form>
          <p><small>¿Tu negocio aún no tiene cuenta? <a routerLink="/negocio/registro">Regístrate</a> · <a routerLink="/forgot-password">Olvidé mi contraseña</a></small></p>
        </section>
      } @else if (!isBusiness()) {
        <section class="card"><h1>Esta vista es para negocios</h1><p>Tu usuario es del personal de la empresa. Entra al <a href="/">panel de administración</a>.</p></section>
      } @else {
        <nav class="tabs" role="tablist">
          <button type="button" role="tab" [class.on]="tab() === 'pedir'" [attr.aria-selected]="tab() === 'pedir'" (click)="go('pedir')">Pedir</button>
          <button type="button" role="tab" [class.on]="tab() === 'pedidos'" [attr.aria-selected]="tab() === 'pedidos'" (click)="go('pedidos')">Pedidos y entregas</button>
          <button type="button" role="tab" [class.on]="tab() === 'cuenta'" [attr.aria-selected]="tab() === 'cuenta'" (click)="go('cuenta')">Mi cuenta</button>
        </nav>
        @if (error()) { <div class="error" role="alert">{{ error() }}</div> }
        @if (notice()) { <div class="ok" role="status" data-testid="portal-notice">{{ notice() }}</div> }

        @switch (tab()) {
          @case ('pedir') {
            @if (openOrder(); as o) { <section class="card soft" data-testid="open-order"><strong>Tienes un pedido por entregar</strong><p class="muted">Lo que agregues ahora se suma a ese pedido («pedir más»).</p><ul class="lines">@for (l of o.lines; track l.productId) { <li>{{ l.qty }} × {{ l.product }}</li> }</ul></section> }
            @if (loading() && !catalog().length) { <section class="card"><p class="muted">Cargando catálogo…</p></section> }
            <section class="card">
              <input type="search" placeholder="Buscar producto" aria-label="Buscar producto" [ngModel]="search()" (ngModelChange)="search.set($event)">
              <ul class="catalog">
                @for (p of filtered(); track p.id) {
                  <li [attr.data-product]="p.name"><span class="body"><strong>{{ p.name }}</strong><small>{{ p.sku }}@if (p.unit) { · {{ p.unit }} }</small>
                      <span class="price">@if (p.priceCents !== null) { {{ p.priceCents / 100 | currency: 'MXN' : 'symbol-narrow' }} } @else { <small>Precio por confirmar</small> }@if (p.promotion) { <span class="pill run">Promoción</span> }</span></span>
                    <span class="stepper"><button type="button" class="light-btn" [attr.aria-label]="'Quitar ' + p.name" (click)="add(p, -1)" [disabled]="!qty(p.id)">−</button><output>{{ qty(p.id) }}</output><button type="button" class="light-btn" [attr.aria-label]="'Sumar ' + p.name" (click)="add(p, 1)">+</button></span></li>
                } @empty { @if (!loading()) { <li class="muted">Tu distribuidor aún no publica productos.</li> } }
              </ul>
            </section>
            <section class="card sticky">
              <div class="total"><span>{{ cartCount() }} producto(s)</span><strong>{{ cartTotal() / 100 | currency: 'MXN' : 'symbol-narrow' }}</strong></div>
              <label for="p-notes">Notas para el repartidor (opcional)</label><input id="p-notes" name="notes" maxlength="300" [ngModel]="notes()" (ngModelChange)="notes.set($event)">
              <button class="primary" type="button" [disabled]="busy() || !cartCount()" (click)="send()">{{ busy() ? 'Enviando…' : openOrder() ? 'Agregar a mi pedido' : 'Enviar pedido' }}</button>
              <p><small class="muted">El precio final lo confirma el repartidor al entregar.</small></p>
            </section>
          }
          @case ('pedidos') {
            <h2 class="section">Próximas visitas</h2>
            @for (u of deliveries().upcoming; track u.routeId) { <section class="card"><span class="pill">{{ u.status === 'IN_PROGRESS' ? 'En camino' : 'Programada' }}</span> <strong>{{ u.route }}</strong>@if (u.day) { <small> · {{ u.day }}</small> }</section> }
            @empty { <section class="card"><p class="muted">No hay visitas programadas por ahora.</p></section> }
            <h2 class="section">Mis pedidos</h2>
            @for (o of orders(); track o.id) {
              <section class="card" [attr.data-order]="o.id"><div class="meta"><span class="pill" [class.run]="o.status === 'DELIVERED'">{{ orderLabel(o.status) }}</span><small>{{ o.createdAt | date: 'd MMM y, HH:mm' }} · {{ o.origin === 'PORTAL' ? 'desde el portal' : 'capturado por tu vendedor' }}</small></div>
                <ul class="lines">@for (l of o.lines; track l.productId) { <li>{{ l.qty }} × {{ l.product }}@if (o.status !== 'OPEN' && o.status !== 'CANCELLED') { <small> · entregado {{ l.qtyDelivered }}</small> }</li> }</ul>
                @if (o.notes) { <p><small>Nota: {{ o.notes }}</small></p> }
                @if (o.status === 'OPEN') { <button class="ghost" type="button" [disabled]="busy()" (click)="cancel(o)">Cancelar pedido</button> }</section>
            } @empty { <section class="card"><p class="muted">Aún no tienes pedidos.</p></section> }
            <h2 class="section">Entregas recibidas</h2>
            @for (d of deliveries().past; track d.visitId) {
              <section class="card"><div class="meta"><span class="pill" [class.run]="d.deliveryStatus === 'DELIVERED'">{{ deliveryLabel(d) }}</span><small>{{ d.at | date: 'd MMM y, HH:mm' }} · {{ d.route }}</small></div>
                <p>Total {{ d.totalCents / 100 | currency: 'MXN' : 'symbol-narrow' }} · pagado {{ d.paidCents / 100 | currency: 'MXN' : 'symbol-narrow' }}</p>@if (d.incident) { <p><small>Motivo: {{ d.incident }}</small></p> }</section>
            } @empty { <section class="card"><p class="muted">Todavía no hay entregas registradas.</p></section> }
          }
          @case ('cuenta') {
            @if (me(); as m) {
              <section class="card">
                <h1>{{ m.client.name }}</h1><p class="muted">Cliente de {{ m.company.legalName || 'tu distribuidor' }}@if (m.client.code) { · código {{ m.client.code }} }</p>
                <form (ngSubmit)="save()">
                  <label for="c-contact">Nombre de contacto</label><input id="c-contact" name="contact" required [ngModel]="form().contactName" (ngModelChange)="patch('contactName', $event)">
                  <label for="c-phone">Teléfono</label><input id="c-phone" name="phone" type="tel" [ngModel]="form().phone" (ngModelChange)="patch('phone', $event)">
                  <label for="c-address">Dirección de entrega</label><input id="c-address" name="address" required [ngModel]="form().address" (ngModelChange)="patch('address', $event)">
                  <label for="c-rfc">RFC (para facturar)</label><input id="c-rfc" name="rfc" maxlength="13" [ngModel]="form().rfc" (ngModelChange)="patch('rfc', $event)">
                  <p><small class="muted">Ubicación: @if (form().lat !== null && form().lng !== null) { {{ form().lat }}, {{ form().lng }} } @else { sin registrar }</small> <button class="ghost" type="button" (click)="locate()">Usar mi ubicación</button></p>
                  <p><small class="muted">Correo de acceso: {{ m.user.email }}</small></p>
                  <button class="primary" type="submit" [disabled]="busy()">{{ busy() ? 'Guardando…' : 'Guardar cambios' }}</button>
                </form>
              </section>
            } @else { <section class="card"><p class="muted">Cargando…</p></section> }
          }
        }
      }
    </div>`,
})
export class PortalHomeComponent {
  private readonly api = inject(ApiClient);
  readonly session = inject(SessionStore);
  private readonly perms = inject(PermissionStore);

  readonly email = signal(''); readonly password = signal(''); readonly busy = signal(false); readonly loading = signal(false);
  readonly error = signal(''); readonly notice = signal('');
  readonly tab = signal<Tab>('pedir');
  readonly isBusiness = computed(() => this.perms.can('portal.use'));
  readonly catalog = signal<Product[]>([]); readonly orders = signal<Order[]>([]); readonly deliveries = signal<Deliveries>({ upcoming: [], past: [] });
  readonly me = signal<Me | null>(null);
  readonly search = signal(''); readonly notes = signal('');
  readonly cart = signal<Record<string, number>>({});
  readonly form = signal({ contactName: '', phone: '', address: '', rfc: '', lat: null as number | null, lng: null as number | null });
  /** Hay cambios sin guardar en «Mi cuenta»: una recarga en segundo plano no debe pisarlos. */
  private formDirty = false;
  /** Se conserva mientras el mismo carrito no se envíe con éxito: un reintento o doble clic no duplica el pedido. */
  private orderKey: string | null = null;

  readonly filtered = computed(() => { const q = this.search().trim().toLowerCase(); return q ? this.catalog().filter((p) => `${p.name} ${p.sku} ${p.category ?? ''}`.toLowerCase().includes(q)) : this.catalog(); });
  readonly openOrder = computed(() => this.orders().find((o) => o.status === 'OPEN') ?? null);
  readonly cartCount = computed(() => Object.values(this.cart()).filter((n) => n > 0).length);
  readonly cartTotal = computed(() => this.catalog().reduce((s, p) => s + (this.cart()[p.id] ?? 0) * (p.priceCents ?? 0), 0));

  constructor() {
    effect(() => { if (this.session.authenticated() && this.isBusiness()) void this.loadAll(); else if (!this.session.authenticated()) this.clear(); });
  }

  async login(): Promise<void> {
    if (this.busy()) return; this.busy.set(true); this.error.set('');
    try { const r = await this.session.login(this.email().trim().toLowerCase(), this.password(), true); if (r.status === 'mfa') this.error.set('Esta cuenta usa verificación en dos pasos: inicia sesión desde el panel web.'); else this.password.set(''); }
    catch (e) { this.error.set(e instanceof ApiError ? e.message : 'No hay conexión con el servidor.'); }
    finally { this.busy.set(false); }
  }
  async logout(): Promise<void> { await this.session.logout(); this.clear(); }
  go(t: Tab): void { this.tab.set(t); this.notice.set(''); this.error.set(''); if (t !== 'pedir') void this.loadAll(); }

  async loadAll(): Promise<void> {
    this.loading.set(true);
    try {
      const [catalog, orders, deliveries, me] = await Promise.all([this.api.get<Product[]>('/portal/catalog'), this.api.get<Order[]>('/portal/orders'), this.api.get<Deliveries>('/portal/deliveries'), this.api.get<Me>('/portal/me')]);
      this.catalog.set(catalog); this.orders.set(orders); this.deliveries.set(deliveries); this.me.set(me);
      const c = me.client; if (!this.formDirty) this.form.set({ contactName: c.contactName ?? me.user.name, phone: c.phone ?? '', address: c.address ?? '', rfc: c.rfc ?? '', lat: c.lat, lng: c.lng });
      this.error.set('');
    } catch (e) { this.error.set(e instanceof ApiError ? e.message : 'No se pudo cargar tu información.'); }
    finally { this.loading.set(false); }
  }

  qty(id: string): number { return this.cart()[id] ?? 0; }
  add(p: Product, delta: number): void { this.orderKey = null; this.cart.update((c) => ({ ...c, [p.id]: Math.max(0, Math.min(9999, (c[p.id] ?? 0) + delta)) })); }

  async send(): Promise<void> {
    const lines = Object.entries(this.cart()).filter(([, q]) => q > 0).map(([productId, qty]) => ({ productId, qty }));
    if (!lines.length || this.busy()) return;
    this.busy.set(true); this.error.set(''); this.notice.set('');
    this.orderKey ??= crypto.randomUUID();
    try {
      const r = await this.api.post<{ added: boolean; order: Order }>('/portal/orders', { lines, notes: this.notes().trim() || undefined }, { headers: { 'Idempotency-Key': this.orderKey } });
      this.orderKey = null; this.cart.set({}); this.notes.set('');
      this.notice.set(r.added ? 'Listo: agregamos los productos a tu pedido.' : 'Pedido enviado. Tu distribuidor lo programará en una ruta.');
      await this.loadAll();
    } catch (e) { this.error.set(e instanceof ApiError ? e.message : 'No se pudo enviar el pedido. Intenta de nuevo.'); }
    finally { this.busy.set(false); }
  }
  async cancel(o: Order): Promise<void> {
    if (!confirm('¿Cancelar este pedido?')) return;
    this.busy.set(true);
    try { await this.api.post(`/portal/orders/${o.id}/cancel`, {}); this.notice.set('Pedido cancelado.'); await this.loadAll(); }
    catch (e) { this.error.set(e instanceof ApiError ? e.message : 'No se pudo cancelar.'); }
    finally { this.busy.set(false); }
  }

  patch(k: 'contactName' | 'phone' | 'address' | 'rfc', v: string): void { this.formDirty = true; this.form.update((f) => ({ ...f, [k]: v })); }
  locate(): void {
    if (!navigator.geolocation) { this.error.set('Este navegador no comparte la ubicación.'); return; }
    navigator.geolocation.getCurrentPosition((p) => { this.formDirty = true; this.form.update((f) => ({ ...f, lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) })); }, () => this.error.set('No se pudo obtener tu ubicación (revisa el permiso del navegador).'), { enableHighAccuracy: true, timeout: 15000 });
  }
  async save(): Promise<void> {
    if (this.busy()) return; this.busy.set(true); this.error.set(''); this.notice.set('');
    const f = this.form();
    try { await this.api.put('/portal/me', { contactName: f.contactName, phone: f.phone, address: f.address, rfc: f.rfc || null, ...(f.lat !== null && f.lng !== null ? { lat: f.lat, lng: f.lng } : {}) }); this.formDirty = false; this.notice.set('Tus datos se guardaron.'); await this.loadAll(); }
    catch (e) { this.error.set(e instanceof ApiError ? e.message : 'No se pudieron guardar tus datos.'); }
    finally { this.busy.set(false); }
  }

  orderLabel(s: Order['status']): string { return ORDER_LABEL[s]; }
  deliveryLabel(d: Deliveries['past'][number]): string { return d.visitStatus === 'SKIPPED' ? 'Sin visita' : DELIVERY_LABEL[d.deliveryStatus ?? ''] ?? 'Visitado'; }
  private clear(): void { this.formDirty = false; this.catalog.set([]); this.orders.set([]); this.deliveries.set({ upcoming: [], past: [] }); this.me.set(null); this.cart.set({}); this.orderKey = null; }
}
