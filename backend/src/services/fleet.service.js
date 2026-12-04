'use strict';
// Conductores, vehículos, dispositivos y vinculación QR. Mismas reglas que la versión PostgreSQL, ahora con sesión, empresa del contexto y SQLite.
const { uuid, iso, sha256, randomToken, addMinutes } = require('../utils/ids');
const { HttpError, badRequest, conflict, notFound, unprocessable } = require('../utils/errors');
const { str } = require('../utils/validate');
const { makeAudit } = require('./context');

const STATUSES = ['Activo', 'Inactivo', 'Reparación', 'Robado'];
const LINK_TTL_MIN = 15;
const nul = (v) => { if (v === undefined || v === null) return null; const s = String(v).trim(); return s === '' ? null : s; };

function deviceFields(b) {
  const errors = [];
  const alias = nul(b.alias); const imei = nul(b.imei_serial);
  if (!alias) errors.push('El alias es obligatorio.');
  if (!imei) errors.push('El IMEI o número de serie es obligatorio.');
  else if (!/^\d{15}$/.test(imei) && !/^[A-Za-z0-9-]{5,40}$/.test(imei)) errors.push('Escribe un IMEI de 15 dígitos o un número de serie alfanumérico (5-40).');
  if (b.phone && !/^[0-9+\s()-]{7,20}$/.test(String(b.phone))) errors.push('El teléfono no es válido.');
  if (b.status && !STATUSES.includes(b.status)) errors.push('Estado no válido.');
  if (errors.length) throw unprocessable(errors[0], 'DEVICE_INVALID');
  return { alias, imei, brand: nul(b.brand), model: nul(b.model), os: nul(b.os), osVersion: nul(b.os_version), phone: nul(b.phone), driverId: nul(b.driver_id), vehicleId: nul(b.vehicle_id), status: b.status || 'Activo' };
}
const VEHICLE_STATUSES = ['Activo', 'En ruta', 'Mantenimiento', 'Inactivo'];
const VEHICLE_KINDS = ['Camioneta', 'Camión', 'Motocicleta', 'Automóvil', 'Remolque', 'Otro'];
/** Ficha de vehículo (acepta snake_case y camelCase). */
function vehicleFields(b, nowYear) {
  const pick = (a, c) => (b[a] !== undefined ? b[a] : b[c]);
  const plate = str(b.plate, 'La placa', { required: true, max: 20 }).toUpperCase();
  const num = (v, label, max) => { if (v === undefined || v === null || v === '') return null; const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > max) throw unprocessable(`${label} no es válido.`, 'VEHICLE_INVALID'); return n; };
  const year = num(b.year, 'El año', nowYear + 1); if (year !== null && (!Number.isInteger(year) || year < 1950)) throw unprocessable('El año no es válido.', 'VEHICLE_INVALID');
  const kind = nul(b.kind); if (kind && !VEHICLE_KINDS.includes(kind)) throw unprocessable(`El tipo de unidad debe ser: ${VEHICLE_KINDS.join(', ')}.`, 'VEHICLE_INVALID');
  const status = nul(b.status) || 'Activo'; if (!VEHICLE_STATUSES.includes(status)) throw unprocessable('Estado de vehículo no válido.', 'VEHICLE_INVALID');
  return { plate, description: nul(b.description), brand: nul(b.brand), model: nul(b.model), year, kind, capacityKg: num(pick('capacity_kg', 'capacityKg'), 'La capacidad en kg', 1e6), capacityM3: num(pick('capacity_m3', 'capacityM3'), 'La capacidad en m³', 1e4),
    economicNumber: nul(pick('economic_number', 'economicNumber')), status, driverId: nul(pick('driver_id', 'driverId')) };
}

function mapDbError(e) {
  if (!/UNIQUE|FOREIGN KEY/i.test(e.message || '')) return e;
  const m = e.message || '';
  if (/FOREIGN KEY/i.test(m)) return unprocessable('El conductor o vehículo indicado no existe.', 'REFERENCE_INVALID');
  if (/imei_serial|devices_company_imei/.test(m)) return conflict('Ya existe un dispositivo con ese IMEI/serie.', 'DUPLICATE_IMEI');
  if (/driver_id|devices_company_driver/.test(m)) return conflict('Ese conductor ya tiene un dispositivo asignado.', 'DRIVER_TAKEN');
  if (/vehicle_id|devices_company_vehicle/.test(m)) return conflict('Ese vehículo ya tiene un dispositivo asignado.', 'VEHICLE_TAKEN');
  if (/vehicles_company_econ/.test(m)) return conflict('Ya existe un vehículo con ese número económico.', 'DUPLICATE_ECONOMIC');
  if (/plate|vehicles_company_plate/.test(m)) return conflict('Ya existe un vehículo con esa placa.', 'DUPLICATE_PLATE');
  return conflict('Registro duplicado.', 'DUPLICATE');
}

function createFleetService({ config, store, clock, bus, firebase }) {
  const audit = makeAudit(clock); const t = () => iso(new Date(clock()));
  /** Estado del QR en Firestore (empresas/{empresa}/vinculaciones/{jti}): la web lo escucha en tiempo real aunque el móvil esté en otra red.
   *  PostgreSQL sigue siendo la fuente de verdad; sin Firebase no se hace nada (la web usa SSE y sondeo). El jti NO es el secreto del QR. */
  const mirrorLink = (companyId, jti, data) => firebase?.enabled
    ? firebase.replicate(`la vinculación ${jti}`, () => firebase.firestore.doc(`empresas/${companyId}/vinculaciones/${jti}`).set({ empresaId: companyId, jti, actualizadoEn: t(), ...data }, { merge: true }))
    : Promise.resolve('off');
  const guarded = async (fn) => { try { return await fn(); } catch (e) { throw mapDbError(e); } };

  const drivers = {
    list: (ctx) => store.read((r) => r.drivers.list(ctx.companyId)),
    async create(ctx, b) {
      const name = str(b.name, 'El nombre del conductor', { required: true, max: 120 });
      return guarded(() => store.tx(async (r) => { const d = await r.drivers.create({ id: uuid(), companyId: ctx.companyId, name, email: nul(b.email), phone: nul(b.phone) }); await audit(r, ctx, 'driver.created', { entity: 'driver', entityId: d.id }); return d; }));
    },
    async update(ctx, id, b) {
      const name = str(b.name, 'El nombre del conductor', { required: true, max: 120 });
      return guarded(() => store.tx(async (r) => { if (!(await r.drivers.update(ctx.companyId, id, { name, email: nul(b.email), phone: nul(b.phone) }))) throw notFound('Conductor no encontrado.'); return (await r.drivers.list(ctx.companyId)).find((d) => d.id === id); }));
    },
    async remove(ctx, id) { await store.tx(async (r) => { if (!(await r.drivers.delete(ctx.companyId, id))) throw notFound('Conductor no encontrado.'); await audit(r, ctx, 'driver.deleted', { entity: 'driver', entityId: id }); }); },
    async sync(ctx, list) {
      return store.tx(async (r) => {
        for (const d of (Array.isArray(list) ? list : []).slice(0, 500)) { const email = nul(d.email); const name = nul(d.name); if (email && name) await r.drivers.upsertByEmail(ctx.companyId, { id: uuid(), name, email, phone: nul(d.phone) }); }
        return r.drivers.list(ctx.companyId);
      });
    },
  };

  const vehicles = {
    list: (ctx) => store.read((r) => r.vehicles.list(ctx.companyId)),
    async get(ctx, id) { const v = await store.read((r) => r.vehicles.get(ctx.companyId, id)); if (!v) throw notFound('Vehículo no encontrado.'); return v; },
    async create(ctx, b) {
      const f = vehicleFields(b, new Date(clock()).getFullYear());
      return guarded(() => store.tx(async (r) => { const v = await r.vehicles.create({ id: uuid(), companyId: ctx.companyId, ...f }); await audit(r, ctx, 'vehicle.created', { entity: 'vehicle', entityId: v.id, detail: { plate: f.plate } }); return v; }));
    },
    async update(ctx, id, b) {
      const f = vehicleFields(b, new Date(clock()).getFullYear());
      return guarded(() => store.tx(async (r) => { if (!(await r.vehicles.update(ctx.companyId, id, f))) throw notFound('Vehículo no encontrado.'); await audit(r, ctx, 'vehicle.updated', { entity: 'vehicle', entityId: id }); return r.vehicles.get(ctx.companyId, id); }));
    },
    async remove(ctx, id) { await store.tx(async (r) => { if (!(await r.vehicles.delete(ctx.companyId, id))) throw notFound('Vehículo no encontrado.'); await audit(r, ctx, 'vehicle.deleted', { entity: 'vehicle', entityId: id }); }); },
  };

  const devices = {
    list: (ctx) => store.read((r) => r.devices.list(ctx.companyId)),
    async get(ctx, id) { const d = await store.read((r) => r.devices.get(ctx.companyId, id)); if (!d) throw notFound('Dispositivo no encontrado.'); return d; },
    async create(ctx, b) {
      const f = deviceFields(b);
      return guarded(() => store.tx(async (r) => { const d = await r.devices.create({ id: uuid(), companyId: ctx.companyId, ...f }); r.vehicles.touch(ctx.companyId, f.vehicleId); await audit(r, ctx, 'device.created', { entity: 'device', entityId: d.id, detail: { alias: f.alias } }); return d; }));
    },
    async update(ctx, id, b) {
      const f = deviceFields(b);
      return guarded(() => store.tx(async (r) => { const before = await r.devices.get(ctx.companyId, id); if (!(await r.devices.update(ctx.companyId, id, f))) throw notFound('Dispositivo no encontrado.'); r.vehicles.touch(ctx.companyId, before?.vehicle_id); r.vehicles.touch(ctx.companyId, f.vehicleId); await audit(r, ctx, 'device.updated', { entity: 'device', entityId: id }); return r.devices.get(ctx.companyId, id); }));
    },
    async remove(ctx, id) { await store.tx(async (r) => { const before = await r.devices.get(ctx.companyId, id); if (!(await r.devices.delete(ctx.companyId, id))) throw notFound('Dispositivo no encontrado.'); r.vehicles.touch(ctx.companyId, before?.vehicle_id); await audit(r, ctx, 'device.deleted', { entity: 'device', entityId: id }); }); },

    /** QR para un dispositivo ya registrado: invalida los anteriores y emite uno nuevo de un solo uso. */
    async linkToken(ctx, id, urls) {
      return store.tx(async (r) => {
        const d = await r.devices.get(ctx.companyId, id); if (!d) throw notFound('Dispositivo no encontrado.');
        if (d.status === 'Robado') throw new HttpError(403, 'DEVICE_STOLEN', 'Un dispositivo marcado como robado no puede vincularse.');
        return issueToken(r, ctx, id, 'Repartidor', urls);
      }).then(async (out) => { await mirrorLink(ctx.companyId, out.jti, { estado: 'pending', rol: out.role, expiraEn: out.expiresAt, deviceId: id }); return out; });
    },
    /** QR genérico: el dispositivo se crea cuando la app escanea el código. */
    async linkQr(ctx, urls) { const out = await store.tx((r) => issueToken(r, ctx, null, 'Repartidor', urls)); await mirrorLink(ctx.companyId, out.jti, { estado: 'pending', rol: out.role, expiraEn: out.expiresAt }); return out; },
    /** Revoca el dispositivo: su credencial deja de servir de inmediato y el panel/otros clientes se enteran por SSE. */
    async revoke(ctx, id) {
      const out = await store.tx(async (r) => {
        const d = await r.devices.get(ctx.companyId, id); if (!d) throw notFound('Dispositivo no encontrado.');
        const at = iso(new Date(clock())); const n = await r.deviceSessions.revokeForDevice(id, at);
        await r.linkTokens.invalidateForDevice(id, at);
        await r.devices.update(ctx.companyId, id, { alias: d.alias, imei: d.imei_serial, brand: d.brand, model: d.model, os: d.os, osVersion: d.os_version, phone: d.phone, driverId: d.driver_id, vehicleId: d.vehicle_id, status: 'Inactivo' });
        await audit(r, ctx, 'device.revoked', { entity: 'device', entityId: id, detail: { alias: d.alias, credentials: n } });
        return { id, alias: d.alias, revoked: n };
      });
      bus?.publish({ companyId: ctx.companyId, type: 'device.revoked', data: { deviceId: id, alias: out.alias } });
      return out;
    },
    async linkQrStatus(ctx, jti) {
      return store.read(async (r) => {
        const tok = await r.linkTokens.get(ctx.companyId, jti); if (!tok) throw notFound('Código no encontrado.');
        if (tok.used_at && tok.created_device_id) return { status: 'linked', device: (await r.devices.get(ctx.companyId, tok.created_device_id)) || null };
        if (tok.used_at && tok.device_id) return { status: 'linked', device: (await r.devices.get(ctx.companyId, tok.device_id)) || null };
        if (tok.used_at || Date.parse(tok.expires_at) < clock()) return { status: 'expired' };
        return { status: 'pending' };
      });
    },
  };

  /** Credencial del dispositivo (X-Device-Token): válida, no revocada y dispositivo activo. */
  async function deviceFromToken(token) {
    if (!token || typeof token !== 'string') throw new HttpError(403, 'DEVICE_REQUIRED', 'Este dispositivo no está vinculado. Escanea el QR del panel para vincularlo.');
    return store.read(async (r) => {
      const s = await r.deviceSessions.findByHash(sha256(token));
      if (!s) throw new HttpError(403, 'DEVICE_REQUIRED', 'Este dispositivo no está vinculado. Escanea el QR del panel para vincularlo.');
      if (s.revoked_at) throw new HttpError(401, 'DEVICE_REVOKED', 'Este dispositivo fue desvinculado por un administrador.');
      const d = await r.devices.get(s.company_id, s.device_id);
      if (!d) throw new HttpError(401, 'DEVICE_REVOKED', 'Este dispositivo ya no existe.');
      if (d.status !== 'Activo') throw new HttpError(403, 'DEVICE_BLOCKED', `El dispositivo está ${d.status.toLowerCase()}.`);
      const driver = d.driver_id ? (await r.drivers.list(s.company_id)).find((x) => x.id === d.driver_id) : null;
      return { id: d.id, companyId: s.company_id, alias: d.alias, driverEmail: driver?.email?.toLowerCase() ?? null, driverName: driver?.name ?? null, vehiclePlate: d.vehicle_plate };
    });
  }

  async function issueToken(r, ctx, deviceId, role = 'Repartidor', urls = null) {
    const apiUrl = urls?.apiUrl || config.publicApiUrl; const webUrl = urls?.webUrl || config.publicWebUrl;
    const token = randomToken(32); const id = uuid(); const at = new Date(clock()); const expiresAt = addMinutes(at, LINK_TTL_MIN);
    if (deviceId) await r.linkTokens.invalidateForDevice(deviceId, iso(at));
    await r.linkTokens.create({ id, tokenHash: sha256(token), companyId: ctx.companyId, deviceId, expiresAt: iso(expiresAt), createdAt: iso(at), role });
    await audit(r, ctx, 'device.link_token_issued', { entity: 'device', entityId: deviceId, detail: { jti: id } });
    // El QR lleva todo lo necesario para vincular desde CUALQUIER red: token + URL pública de la API (la app Flutter la toma del propio QR).
    return { token, jti: id, status: 'pending', role, expiresAt: iso(expiresAt), ttlSeconds: LINK_TTL_MIN * 60, apiUrl, linkUrl: `${webUrl}/repartidor/vincular#t=${token}&api=${encodeURIComponent(apiUrl)}` };
  }

  /** La app móvil confirma la vinculación con el token del QR. Devuelve la credencial del dispositivo (Bearer). */
  async function mobileLink(b = {}, urls = null) {
    if (!b.token || typeof b.token !== 'string') throw badRequest('Falta el token del QR.');
    const hash = sha256(b.token); const deviceToken = randomToken(32);
    return store.tx(async (r) => {
      const tok = await r.linkTokens.findByHash(hash);
      if (!tok) throw new HttpError(401, 'LINK_INVALID', 'El código QR no es válido. Genera uno nuevo desde la web.');
      if (tok.used_at || Date.parse(tok.expires_at) < clock()) throw new HttpError(410, 'LINK_USED', 'Este código QR ya se usó o expiró.');
      const companyId = tok.company_id; let d;
      if (tok.device_id) d = await r.devices.get(companyId, tok.device_id);
      else {
        const brand = nul(b.brand) || ''; const model = nul(b.model) || '';
        const alias = ((model.toLowerCase().startsWith(brand.toLowerCase()) ? model : `${brand} ${model}`).trim().slice(0, 60)) || 'Dispositivo móvil';
        let imei = nul(b.serial); if (!imei || !/^[A-Za-z0-9-]{5,40}$/.test(imei)) imei = `MOB-${tok.id.replace(/-/g, '').slice(0, 12).toUpperCase()}`;
        d = await r.devices.findByImei(companyId, imei);
        if (d) d = await r.devices.get(companyId, d.id);
        else d = await r.devices.create({ id: uuid(), companyId, alias, imei, brand: brand || null, model: model || null, os: nul(b.os), osVersion: nul(b.osVersion), status: 'Activo' });
        await r.linkTokens.attachDevice(tok.id, d.id);
      }
      if (!d) throw notFound('Dispositivo no encontrado.');
      if (d.status === 'Robado') throw new HttpError(403, 'DEVICE_STOLEN', 'Dispositivo bloqueado.');
      const at = iso(new Date(clock()));
      await r.devices.markLinked(d.id, { model: nul(b.model), os: nul(b.os), osVersion: nul(b.osVersion), fcmToken: nul(b.fcmToken), at });
      await r.linkTokens.invalidateForDevice(d.id, at);
      await r.linkTokens.consume(tok.id, at);
      await r.devices.addLink({ id: uuid(), deviceId: d.id, driverId: d.driver_id, model: nul(b.model), os: nul(b.os), fcmToken: nul(b.fcmToken), linkedAt: at });
      await r.deviceSessions.revokeForDevice(d.id, at);
      await r.deviceSessions.create({ id: uuid(), tokenHash: sha256(deviceToken), deviceId: d.id, companyId, createdAt: at });
      await audit(r, { companyId, name: 'Dispositivo móvil' }, 'device.linked', { entity: 'device', entityId: d.id, detail: { alias: d.alias } });
      const info = await r.devices.get(companyId, d.id);
      return { _companyId: companyId, _jti: tok.id, ok: true, deviceToken, apiUrl: urls?.apiUrl || config.publicApiUrl, role: tok.role || 'Repartidor', companyId, device: { id: info.id, alias: info.alias }, driver: info.driver_id ? { id: info.driver_id, name: info.driver_name } : null, vehicle: info.vehicle_plate || null };
    });
  }

  /** Operación de la app Flutter (offline-first) → bandeja en PostgreSQL. Idempotente por empresa + Idempotency-Key; el dispositivo ya viene autenticado. */
  async function syncIngest(device, key, op = {}) {
    const idem = nul(key) || nul(op.idempotency_key);
    if (!idem || idem.length > 200) throw badRequest('Falta el Idempotency-Key de la operación.');
    const entity = nul(op.entity); const type = nul(op.type);
    if (!entity || !type || entity.length > 60 || type.length > 80) throw badRequest('La operación debe indicar entity y type.');
    if (op.payload === null || typeof op.payload !== 'object' || Array.isArray(op.payload)) throw badRequest('El payload de la operación debe ser un objeto.');
    const payload = JSON.stringify(op.payload); if (payload.length > 1_000_000) throw badRequest('La operación es demasiado grande.');
    const created = nul(op.created_at); const receivedAt = t();
    const inserted = await store.tx((r) => r.syncOps.insert({ id: uuid(), companyId: device.companyId, deviceId: device.id, idempotencyKey: idem, entity, type, dependsOn: nul(op.depends_on), payload, clientCreatedAt: created && !Number.isNaN(Date.parse(created)) ? created : null, receivedAt }));
    if (inserted) bus?.publish({ companyId: device.companyId, type: 'sync.received', data: { deviceId: device.id, entity, operation: type } });
    return { inserted, status: inserted ? 'accepted' : 'duplicate' };
  }
  /** Descarga para la app Flutter (credencial de dispositivo): catálogo y clientes de la empresa con los ids del servidor.
   *  `since` (ISO) limita a lo modificado después; `serverTime` es el cursor para la próxima descarga. Los inactivos viajan con active=false. */
  async function syncPull(device, since = null) {
    const cutoff = since && !Number.isNaN(Date.parse(since)) ? Date.parse(since) : null;
    const changed = (row) => cutoff === null || Date.parse(row.updated_at || row.created_at) > cutoff;
    const serverTime = t();
    return store.read(async (r) => {
      const company = await r.companies.get(device.companyId);
      const centerIds = device.centerIds ?? (await r.centers.list(device.companyId)).map((c) => c.id);   // sesión de usuario: solo sus centros
      // Vehículo asignado: el del dispositivo vinculado o, con sesión de usuario, el del conductor con ese correo.
      const veh = device.id ? await r.vehicles.forDevice(device.companyId, device.id) : (device.email ? await r.vehicles.forDriverEmail(device.companyId, device.email) : null);
      const products = (await r.products.list(device.companyId, {})).filter(changed);
      const clients = (await r.clients.list(device.companyId, centerIds, {})).filter(changed);
      return {
        serverTime, full: cutoff === null, company: { id: device.companyId, name: company?.legal_name ?? null },
        device: { id: device.id ?? null, alias: device.alias ?? null },
        vehicle: veh ? { id: veh.id, plate: veh.plate, brand: veh.brand, model: veh.model, year: veh.year, kind: veh.kind, economicNumber: veh.economic_number, capacityKg: veh.capacity_kg, capacityM3: veh.capacity_m3, status: veh.status, driver: veh.effective_driver_name } : null,
        products: products.map((p) => ({ id: p.id, sku: p.sku, name: p.name, category: p.category || '', presentation: p.unit || p.description || '', priceCents: p.price_cents ?? 0, active: p.status === 'ACTIVE' })),
        clients: clients.map((c) => ({ id: c.id, code: c.code, name: c.name, phone: c.phone || '', address: c.address || '', lat: c.lat ?? null, lng: c.lng ?? null, active: c.status === 'ACTIVE' })),
      };
    });
  }
  const finite = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
  /** GPS del teléfono (credencial de dispositivo): se conserva la última posición (PostgreSQL) y se difunde (SSE + Firestore vía device-sync). */
  async function ingestPosition(device, list) {
    if (!Array.isArray(list) || !list.length) throw badRequest('Envía al menos una posición.');
    if (list.length > 100) throw badRequest('Máximo 100 posiciones por envío.');
    const nowMs = clock(); const rows = [];
    for (const p of list) {
      const lat = finite(p?.lat, -90, 90); const lng = finite(p?.lng, -180, 180); const at = Date.parse(p?.recordedAt);
      if (lat === null || lng === null || Number.isNaN(at) || at > nowMs + 5 * 60_000) continue;   // inválida o del futuro
      rows.push({ lat, lng, at, accuracyM: finite(p.accuracy, 0, 1e6), speedMps: finite(p.speed, 0, 500), heading: finite(p.heading, 0, 360) });
    }
    if (!rows.length) throw badRequest('Ninguna posición es válida (lat, lng y recordedAt).');
    const last = rows.reduce((a, b) => (b.at >= a.at ? b : a));
    const recordedAt = new Date(last.at).toISOString();
    await store.tx((r) => r.devicePositions.upsert({ deviceId: device.id, companyId: device.companyId, lat: last.lat, lng: last.lng, accuracyM: last.accuracyM, speedMps: last.speedMps, heading: last.heading, recordedAt, receivedAt: t() }));
    bus?.publish({ companyId: device.companyId, type: 'device.position', data: { deviceId: device.id, alias: device.alias, lat: last.lat, lng: last.lng, accuracyM: last.accuracyM, speedMps: last.speedMps, heading: last.heading, recordedAt } });
    return { accepted: rows.length, recordedAt };
  }
  async function setFcmToken(device, token) {
    const v = nul(token); if (!v || v.length > 4096) throw badRequest('Token FCM inválido.');
    await store.tx((r) => r.pushTargets.setFcm(device.id, v)); return { ok: true };
  }
  devices.positions = (ctx) => store.read(async (r) => (await r.devicePositions.list(ctx.companyId)).map((p) => ({ deviceId: p.device_id, alias: p.alias, plate: p.vehicle_plate ?? null, vehicle: p.vehicle_label ?? null, driver: p.driver_name ?? null, vehicleStatus: p.vehicle_status ?? null, lat: p.lat, lng: p.lng, accuracyM: p.accuracy_m, speedMps: p.speed_mps, heading: p.heading, recordedAt: p.recorded_at })));
  return { drivers, vehicles, devices, syncIngest, syncPull, ingestPosition, setFcmToken, mobileLink: async (b, urls) => {
    const out = await mobileLink(b, urls); const jti = out._jti; const companyId = out._companyId;
    bus?.publish({ companyId, type: 'device.linked', data: { deviceId: out.device.id, alias: out.device.alias, jti } });
    await mirrorLink(companyId, jti, { estado: 'linked', deviceId: out.device.id, alias: out.device.alias, vinculadoEn: t() });
    delete out._companyId; delete out._jti; return out;
  }, deviceFromToken };
}
module.exports = { createFleetService };
