'use strict';
// Portal web de negocios (traído de enruta-app-bd): un cliente con usuario del rol «Negocio» pide más, consulta sus pedidos y
// entregas y actualiza «Mi cuenta». Los negocios pueden registrarse solos; quedan PENDIENTES hasta que un administrador los aprueba.
const bcrypt = require('bcryptjs');
const { uuid, iso } = require('../utils/ids');
const { conflict, forbidden, notFound, unprocessable } = require('../utils/errors');
const { normalizeEmail, validEmail, validPassword, PASSWORD_MESSAGE, str, num } = require('../utils/validate');
const { PORTAL_ROLE } = require('./permissions');
const { makeAudit } = require('./context');
const core = require('./commerce.core');

const int = (v, label) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 100_000) throw unprocessable(`${label} debe ser un entero entre 1 y 100000.`, 'QTY_INVALID'); return n; };

function createPortalService({ config, store, clock }) {
  const audit = makeAudit(clock); const now = () => iso(new Date(clock()));

  /** Rol de sistema «Negocio» de la empresa (se crea la primera vez). */
  async function portalRole(r, companyId) {
    const found = await r.roles.getByName(companyId, PORTAL_ROLE.name); if (found) return found;
    const role = await r.roles.create({ id: uuid(), companyId, name: PORTAL_ROLE.name, description: PORTAL_ROLE.description, isSystem: 1, maxDiscountBp: 0, createdAt: now() });
    await r.roles.setPermissions(role.id, PORTAL_ROLE.permissions); return role;
  }
  /** Cliente del usuario del portal; 403 si la cuenta no está ligada a un negocio activo. */
  async function myClient(r, ctx) {
    const user = await r.users.get(ctx.companyId, ctx.userId);
    const client = user?.client_id ? await r.clients.get(ctx.companyId, ctx.accessibleCenterIds, user.client_id) : null;
    if (!client) throw forbidden('Tu usuario no está ligado a un negocio. Pide al administrador que lo vincule.', 'PORTAL_NO_CLIENT');
    if (client.status !== 'ACTIVE') throw forbidden('Tu negocio aún no está activo.', 'PORTAL_CLIENT_INACTIVE');
    return { user, client };
  }
  const clientDto = (c) => ({ id: c.id, code: c.code, name: c.name, contactName: c.contact_name, email: c.email, phone: c.phone, rfc: c.rfc, address: c.address, lat: c.lat, lng: c.lng, status: c.status, centerId: c.center_id, selfRegistered: !!c.self_registered, createdAt: c.created_at });
  const orderDto = async (r, o) => ({ id: o.id, status: o.status, origin: o.origin, notes: o.notes, createdAt: o.created_at, updatedAt: o.updated_at,
    lines: (await r.orders.lines(o.id)).map((l) => ({ productId: l.product_id, product: l.product_name, sku: l.sku, unit: l.unit, qty: l.qty, qtyDelivered: l.qty_delivered })) });
  const validLines = async (r, companyId, raw) => {
    if (!Array.isArray(raw) || !raw.length || raw.length > 100) throw unprocessable('Agrega al menos un producto.', 'ORDER_EMPTY');
    const seen = new Set(); const lines = [];
    for (const l of raw) {
      const p = await r.products.get(companyId, String(l.productId ?? '')); if (!p || p.status !== 'ACTIVE') throw unprocessable('Uno de los productos no existe o ya no se vende.', 'PRODUCT_INVALID');
      if (seen.has(p.id)) throw unprocessable(`El producto ${p.name} está repetido.`, 'LINE_DUPLICATE'); seen.add(p.id);
      lines.push({ productId: p.id, qty: int(l.qty, `La cantidad de ${p.name}`) });
    }
    return lines;
  };

  return {
    /** Registro público de un negocio. Queda PENDIENTE (cliente y usuario) y se avisa a la empresa. */
    async register(b = {}) {
      const rfcDistribuidor = String(b.distributorRfc ?? '').trim().toUpperCase();
      const email = normalizeEmail(b.email); if (!validEmail(email)) throw unprocessable('Escribe un correo válido.', 'EMAIL_INVALID');
      if (!validPassword(b.password)) throw unprocessable(PASSWORD_MESSAGE, 'PASSWORD_WEAK');
      const name = str(b.businessName, 'El nombre del negocio', { required: true, min: 2, max: 120 });
      const contact = str(b.contactName, 'El nombre de contacto', { required: true, min: 2, max: 120 });
      const phone = str(b.phone, 'El teléfono', { max: 30 }); const address = str(b.address, 'La dirección', { required: true, max: 240 });
      const rfc = b.rfc ? str(b.rfc, 'El RFC', { min: 12, max: 13 }).toUpperCase() : null;
      const lat = num(b.lat, 'La latitud', { min: -90, max: 90 }); const lng = num(b.lng, 'La longitud', { min: -180, max: 180 });
      const passwordHash = await bcrypt.hash(b.password, config.bcryptCost);
      return store.tx(async (r) => {
        const company = rfcDistribuidor ? await r.companies.findByRfc(rfcDistribuidor) : null;
        if (!company || company.status !== 'ACTIVE') throw notFound('No encontramos un distribuidor activo con ese RFC.', 'DISTRIBUTOR_NOT_FOUND');
        if (await r.users.findByEmail(email)) throw conflict('Ya existe una cuenta con ese correo.', 'EMAIL_ALREADY_REGISTERED');
        const center = (await r.centers.list(company.id)).find((c) => c.status === 'ACTIVE'); if (!center) throw conflict('El distribuidor no tiene un centro activo.', 'CENTER_REQUIRED');
        const role = await portalRole(r, company.id); const t = now();
        const clientId = uuid(); const userId = uuid();
        await r.clients.create({ id: clientId, companyId: company.id, centerId: center.id, name, rfc, address, lat, lng, phone, status: 'PENDING' });
        await r.clients.update(company.id, clientId, { contact_name: contact, email, self_registered: 1 });
        await r.users.create({ id: userId, companyId: company.id, email, name: contact, phone, passwordHash, roleId: role.id, status: 'PENDING', defaultCenterId: center.id, createdAt: t });
        await r.users.setClient(userId, clientId); await r.users.setCenters(userId, [center.id]);
        await r.notifications.add({ companyId: company.id, centerId: center.id, category: 'Clientes', title: 'Negocio por aprobar', detail: `${name} (${email}) se registró desde el portal.`, createdAt: t });
        await audit(r, { companyId: company.id, userId: null, name: contact }, 'portal.registered', { entity: 'client', entityId: clientId, centerId: center.id, detail: { email } });
        return { ok: true, status: 'PENDING', message: `Recibimos tu registro. ${company.legal_name} lo revisará y te avisará cuando puedas iniciar sesión.` };
      });
    },

    /** Solicitudes pendientes (administración de clientes). */
    async pending(ctx) {
      return store.read(async (r) => (await r.portal.pending(ctx.companyId)).filter((c) => ctx.accessibleCenterIds.includes(c.center_id))
        .map((c) => ({ ...clientDto(c), centerName: c.center_name, user: { id: c.user_id, email: c.user_email, name: c.user_name } })));
    },
    async decide(ctx, clientId, { approve, reason } = {}) {
      return store.tx(async (r) => {
        const client = await r.clients.get(ctx.companyId, ctx.accessibleCenterIds, clientId); if (!client) throw notFound('Cliente no encontrado.');
        if (client.status !== 'PENDING') throw conflict('La solicitud ya fue resuelta.', 'PORTAL_ALREADY_DECIDED');
        const user = await r.users.findByClient(clientId);
        if (approve) {
          await r.clients.update(ctx.companyId, clientId, { status: 'ACTIVE' }); if (user) await r.users.update(ctx.companyId, user.id, { status: 'ACTIVE' });
        } else {
          await r.clients.update(ctx.companyId, clientId, { status: 'INACTIVE' }); if (user) await r.users.update(ctx.companyId, user.id, { status: 'INACTIVE' });
        }
        await audit(r, ctx, approve ? 'portal.approved' : 'portal.rejected', { entity: 'client', entityId: clientId, centerId: client.center_id, detail: reason ? { reason: String(reason).slice(0, 200) } : undefined });
        return clientDto(await r.clients.get(ctx.companyId, ctx.accessibleCenterIds, clientId));
      });
    },
    /** Da acceso al portal a un cliente existente (lo crea el administrador desde Clientes). */
    async grantAccess(ctx, clientId, b = {}) {
      const email = normalizeEmail(b.email); if (!validEmail(email)) throw unprocessable('Escribe un correo válido.', 'EMAIL_INVALID');
      if (!validPassword(b.password)) throw unprocessable(PASSWORD_MESSAGE, 'PASSWORD_WEAK');
      const passwordHash = await bcrypt.hash(b.password, config.bcryptCost);
      return store.tx(async (r) => {
        const client = await r.clients.get(ctx.companyId, ctx.accessibleCenterIds, clientId); if (!client) throw notFound('Cliente no encontrado.');
        if (await r.users.findByClient(clientId)) throw conflict('Este cliente ya tiene acceso al portal.', 'PORTAL_ALREADY_GRANTED');
        if (await r.users.findByEmail(email)) throw conflict('Ya existe una cuenta con ese correo.', 'EMAIL_ALREADY_REGISTERED');
        const role = await portalRole(r, ctx.companyId); const id = uuid();
        await r.users.create({ id, companyId: ctx.companyId, email, name: str(b.name, 'El nombre', { max: 120 }) || client.name, phone: client.phone, passwordHash, roleId: role.id, defaultCenterId: client.center_id, createdAt: now() });
        await r.users.setClient(id, clientId); await r.users.setCenters(id, [client.center_id]);
        if (!client.email) await r.clients.update(ctx.companyId, clientId, { email });
        await audit(r, ctx, 'portal.access_granted', { entity: 'client', entityId: clientId, centerId: client.center_id, detail: { email } });
        return { clientId, userId: id, email };
      });
    },

    // ---------------- lo que ve el negocio ----------------
    async me(ctx) {
      return store.read(async (r) => {
        const { user, client } = await myClient(r, ctx);
        return { client: clientDto(client), user: { id: user.id, name: user.name, email: user.email, phone: user.phone }, company: { legalName: ctx.company?.legal_name ?? null } };
      });
    },
    async updateMe(ctx, b = {}) {
      return store.tx(async (r) => {
        const { user, client } = await myClient(r, ctx);
        const patch = {};
        if (b.contactName !== undefined) patch.contact_name = str(b.contactName, 'El nombre de contacto', { required: true, min: 2, max: 120 });
        if (b.phone !== undefined) patch.phone = str(b.phone, 'El teléfono', { max: 30 });
        if (b.address !== undefined) patch.address = str(b.address, 'La dirección', { required: true, max: 240 });
        if (b.rfc !== undefined) patch.rfc = b.rfc ? str(b.rfc, 'El RFC', { min: 12, max: 13 }).toUpperCase() : null;
        if (b.lat !== undefined || b.lng !== undefined) { patch.lat = num(b.lat, 'La latitud', { min: -90, max: 90 }); patch.lng = num(b.lng, 'La longitud', { min: -180, max: 180 }); }
        if (Object.keys(patch).length) await r.clients.update(ctx.companyId, client.id, patch);
        if (patch.contact_name || patch.phone !== undefined) await r.users.update(ctx.companyId, user.id, { name: patch.contact_name ?? user.name, phone: patch.phone !== undefined ? patch.phone : user.phone });
        await audit(r, ctx, 'portal.profile_updated', { entity: 'client', entityId: client.id, centerId: client.center_id, detail: { fields: Object.keys(patch) } });
        return clientDto(await r.clients.get(ctx.companyId, ctx.accessibleCenterIds, client.id));
      });
    },
    /** Catálogo con el precio que aplica a ESTE negocio (lista asignada → promoción → precio base). */
    async catalog(ctx) {
      return store.read(async (r) => {
        const { client } = await myClient(r, ctx); const out = [];
        for (const p of await r.products.list(ctx.companyId, {})) {
          if (p.status !== 'ACTIVE') continue;
          // Un producto sin precio para este cliente se muestra como «precio por confirmar» (el repartidor lo cotiza al entregar).
          const price = await core.unitPrice(r, { companyId: ctx.companyId, clientId: client.id, productId: p.id, nowMs: clock(), tz: ctx.company?.timezone }).catch((e) => { if (e.code === 'PRODUCT_NO_PRICE') return null; throw e; });
          out.push({ id: p.id, sku: p.sku, name: p.name, category: p.category, unit: p.unit, description: p.description, priceCents: price?.unitCents ?? null, listPriceCents: price?.listPriceCents ?? null, promotion: price?.promotion ?? null });
        }
        return out;
      });
    },
    async orders(ctx) { return store.read(async (r) => { const { client } = await myClient(r, ctx); const out = []; for (const o of await r.orders.listForClient(ctx.companyId, client.id)) out.push(await orderDto(r, o)); return out; }); },
    /** «Pedir más»: crea el pedido o suma al que sigue abierto (un solo pedido abierto por cliente, igual que en preventa). */
    async order(ctx, b = {}) {
      return store.tx(async (r) => {
        const { client } = await myClient(r, ctx); const lines = await validLines(r, ctx.companyId, b.lines);
        const notes = str(b.notes, 'Las notas', { max: 300 });
        const open = await r.orders.openForClient(ctx.companyId, client.id); let id; let added = false;
        if (open) { await r.orders.addLines(open.id, lines, notes); id = open.id; added = true; }
        else { id = uuid(); await r.orders.create({ id, companyId: ctx.companyId, centerId: client.center_id, clientId: client.id, notes, origin: 'PORTAL', createdBy: ctx.userId }, lines); }
        await r.notifications.add({ companyId: ctx.companyId, centerId: client.center_id, category: 'Pedidos', title: added ? 'El negocio pidió más' : 'Pedido nuevo desde el portal', detail: `${client.name}: ${lines.length} producto(s).`, createdAt: now() });
        await audit(r, ctx, added ? 'portal.order_added' : 'portal.order_created', { entity: 'order', entityId: id, centerId: client.center_id, detail: { lines: lines.length } });
        return { added, order: await orderDto(r, await r.orders.get(ctx.companyId, id)) };
      });
    },
    async cancelOrder(ctx, id) {
      return store.tx(async (r) => {
        const { client } = await myClient(r, ctx); const o = await r.orders.get(ctx.companyId, id);
        if (!o || o.client_id !== client.id) throw notFound('Pedido no encontrado.');
        if (o.status !== 'OPEN') throw conflict('Solo se cancela un pedido abierto.', 'ORDER_STATE');
        await r.orders.setStatus(id, 'CANCELLED'); await audit(r, ctx, 'portal.order_cancelled', { entity: 'order', entityId: id, centerId: client.center_id });
        return orderDto(r, await r.orders.get(ctx.companyId, id));
      });
    },
    /** Entregas recibidas y próximas visitas. */
    async deliveries(ctx) {
      return store.read(async (r) => {
        const { client } = await myClient(r, ctx);
        const past = (await r.portal.visits(ctx.companyId, client.id)).map((v) => ({ visitId: v.id, route: v.route_name, day: v.day, visitStatus: v.status, deliveryStatus: v.delivery_status, totalCents: v.total_cents ?? 0, paidCents: v.paid_cents ?? 0, incident: v.incident_reason, at: v.closed_at ?? v.arrived_at ?? v.created_at }));
        const upcoming = (await r.portal.upcoming(ctx.companyId, client.id)).map((x) => ({ routeId: x.id, route: x.name, status: x.status, day: x.day }));
        return { upcoming, past };
      });
    },
  };
}
module.exports = { createPortalService };
