'use strict';
const { iso } = require('../../utils/ids');
const DEVICE_SELECT = `SELECT d.*, dr.name AS driver_name, v.plate AS vehicle_plate, v.description AS vehicle_description, v.brand AS vehicle_brand, v.model AS vehicle_model,
  v.economic_number AS vehicle_economic_number, v.status AS vehicle_status
  FROM devices d LEFT JOIN drivers dr ON dr.id=d.driver_id LEFT JOIN vehicles v ON v.id=d.vehicle_id`;

const VEHICLE_SELECT = `SELECT v.*, dr.name AS driver_name, dr.email AS driver_email, d.id AS device_id, d.alias AS device_alias,
  COALESCE(dr.name, ddr.name) AS effective_driver_name
  FROM vehicles v LEFT JOIN drivers dr ON dr.id=v.driver_id LEFT JOIN devices d ON d.vehicle_id=v.id LEFT JOIN drivers ddr ON ddr.id=d.driver_id`;

module.exports = function fleetRepos(conn) {
  const get = (sql, ...p) => conn.prepare(sql).get(...p);
  const all = (sql, ...p) => conn.prepare(sql).all(...p);
  const run = (sql, ...p) => conn.prepare(sql).run(...p);
  return {
    drivers: {
      async list(companyId) { return (await all('SELECT * FROM drivers WHERE company_id=? ORDER BY lower(name)', companyId)); },
      async create(d) { (await run('INSERT INTO drivers (id,company_id,name,email,phone,created_at) VALUES (@id,@companyId,@name,@email,@phone,@createdAt)', { email: null, phone: null, createdAt: iso(), ...d })); return (await get('SELECT * FROM drivers WHERE id=?', d.id)); },
      async update(companyId, id, d) { return (await run('UPDATE drivers SET name=@name,email=@email,phone=@phone WHERE id=@id AND company_id=@companyId', { ...d, id, companyId })).changes; },
      async delete(companyId, id) { return (await run('DELETE FROM drivers WHERE id=? AND company_id=?', id, companyId)).changes; },
      async upsertByEmail(companyId, d) {
        (await run(`INSERT INTO drivers (id,company_id,name,email,phone,created_at) VALUES (@id,@companyId,@name,@email,@phone,@createdAt)
             ON CONFLICT (company_id, lower(email)) WHERE email IS NOT NULL DO UPDATE SET name=excluded.name, phone=COALESCE(excluded.phone, drivers.phone)`, { phone: null, createdAt: iso(), ...d, companyId }));
      },
    },
    vehicles: {
      // Ficha + conductor asignado + dispositivo vinculado (devices.vehicle_id). El conductor efectivo es el de la ficha o, si no, el del dispositivo.
      async list(companyId) { return (await all(`${VEHICLE_SELECT} WHERE v.company_id=? ORDER BY v.plate`, companyId)); },
      async get(companyId, id) { return (await get(`${VEHICLE_SELECT} WHERE v.id=? AND v.company_id=?`, id, companyId)); },
      async create(v) {
        conn.emitted?.push({ kind: 'vehicle', companyId: v.companyId, vehicleId: v.id });
        (await run(`INSERT INTO vehicles (id,company_id,plate,description,brand,model,year,kind,capacity_kg,capacity_m3,economic_number,status,driver_id,created_at,updated_at)
             VALUES (@id,@companyId,@plate,@description,@brand,@model,@year,@kind,@capacityKg,@capacityM3,@economicNumber,@status,@driverId,@createdAt,@createdAt)`,
          { description: null, brand: null, model: null, year: null, kind: null, capacityKg: null, capacityM3: null, economicNumber: null, status: 'Activo', driverId: null, createdAt: iso(), ...v }));
        return (await get(`${VEHICLE_SELECT} WHERE v.id=?`, v.id));
      },
      async update(companyId, id, v) {
        conn.emitted?.push({ kind: 'vehicle', companyId, vehicleId: id });
        return (await run(`UPDATE vehicles SET plate=@plate,description=@description,brand=@brand,model=@model,year=@year,kind=@kind,capacity_kg=@capacityKg,capacity_m3=@capacityM3,
             economic_number=@economicNumber,status=@status,driver_id=@driverId,updated_at=@updatedAt WHERE id=@id AND company_id=@companyId`, { updatedAt: iso(), ...v, id, companyId })).changes;
      },
      async delete(companyId, id) { conn.emitted?.push({ kind: 'vehicle', companyId, vehicleId: id, deleted: true }); return (await run('DELETE FROM vehicles WHERE id=? AND company_id=?', id, companyId)).changes; },
      /** Avisa al espejo de Firestore (p. ej. cuando cambia el dispositivo enlazado). */
      touch(companyId, id) { if (id) conn.emitted?.push({ kind: 'vehicle', companyId, vehicleId: id }); },
      /** Vehículo del conductor: el de su ficha o el del dispositivo que tiene asignado (por correo del usuario). */
      async forDriverEmail(companyId, email) {
        return (await get(`${VEHICLE_SELECT} WHERE v.company_id=? AND (lower(dr.email)=lower(?) OR lower(ddr.email)=lower(?)) ORDER BY (lower(dr.email)=lower(?)) DESC LIMIT 1`, companyId, email, email, email));
      },
      async forDevice(companyId, deviceId) { return (await get(`${VEHICLE_SELECT} WHERE v.company_id=? AND d.id=?`, companyId, deviceId)); },
    },
    devices: {
      async list(companyId) { return (await all(`${DEVICE_SELECT} WHERE d.company_id=? ORDER BY d.created_at DESC, d.seq DESC`, companyId)); },
      async get(companyId, id) { return (await get(`${DEVICE_SELECT} WHERE d.id=? AND d.company_id=?`, id, companyId)); },
      async create(d) {
        const t = iso();
        (await run(`INSERT INTO devices (id,company_id,alias,imei_serial,brand,model,os,os_version,phone,driver_id,vehicle_id,status,created_at,updated_at)
             VALUES (@id,@companyId,@alias,@imei,@brand,@model,@os,@osVersion,@phone,@driverId,@vehicleId,@status,@t,@t)`, { brand: null, model: null, os: null, osVersion: null, phone: null, driverId: null, vehicleId: null, status: 'Activo', ...d, t }));
        return (await get(`${DEVICE_SELECT} WHERE d.id=?`, d.id));
      },
      async update(companyId, id, d) {
        return (await run(`UPDATE devices SET alias=@alias,imei_serial=@imei,brand=@brand,model=@model,os=@os,os_version=@osVersion,phone=@phone,driver_id=@driverId,vehicle_id=@vehicleId,status=@status,updated_at=@t
                    WHERE id=@id AND company_id=@companyId`, { ...d, id, companyId, t: iso() })).changes;
      },
      async delete(companyId, id) { return (await run('DELETE FROM devices WHERE id=? AND company_id=?', id, companyId)).changes; },
      async findByImei(companyId, imei) { return (await get('SELECT * FROM devices WHERE company_id=? AND upper(imei_serial)=upper(?)', companyId, imei)); },
      async markLinked(id, { model, os, osVersion, fcmToken, at }) {
        (await run(`UPDATE devices SET reported_model=?, reported_os=?, os_version=COALESCE(os_version,?), fcm_token=?, linked_at=?,
             status=CASE WHEN status='Inactivo' THEN 'Activo' ELSE status END, updated_at=? WHERE id=?`, model, os, osVersion, fcmToken, at, at, id));
      },
      async addLink(l) { (await run('INSERT INTO device_links (id,device_id,driver_id,model,os,fcm_token,linked_at) VALUES (@id,@deviceId,@driverId,@model,@os,@fcmToken,@linkedAt)', l)); },
    },
    linkTokens: {
      async create(t) { (await run('INSERT INTO device_link_tokens (id,token_hash,company_id,device_id,expires_at,created_at,role) VALUES (@id,@tokenHash,@companyId,@deviceId,@expiresAt,@createdAt,@role)', { deviceId: null, role: 'Repartidor', createdAt: iso(), ...t })); },
      async findByHash(hash) { return (await get('SELECT * FROM device_link_tokens WHERE token_hash=?', hash)); },
      async get(companyId, id) { return (await get('SELECT * FROM device_link_tokens WHERE id=? AND company_id=?', id, companyId)); },
      async invalidateForDevice(deviceId, at) { (await run('UPDATE device_link_tokens SET used_at=? WHERE device_id=? AND used_at IS NULL', at, deviceId)); },
      async consume(id, at) { return (await run('UPDATE device_link_tokens SET used_at=? WHERE id=? AND used_at IS NULL', at, id)).changes; },
      async attachDevice(id, deviceId) { (await run('UPDATE device_link_tokens SET device_id=?, created_device_id=? WHERE id=?', deviceId, deviceId, id)); },
    },
    // Bandeja de sincronización de la app Flutter (idempotente por empresa + Idempotency-Key).
    devicePositions: {
      async upsert(p) { (await run(`INSERT INTO device_positions (device_id,company_id,lat,lng,accuracy_m,speed_mps,heading,recorded_at,received_at)
             VALUES (@deviceId,@companyId,@lat,@lng,@accuracyM,@speedMps,@heading,@recordedAt,@receivedAt)
             ON CONFLICT (device_id) DO UPDATE SET lat=excluded.lat, lng=excluded.lng, accuracy_m=excluded.accuracy_m, speed_mps=excluded.speed_mps,
               heading=excluded.heading, recorded_at=excluded.recorded_at, received_at=excluded.received_at WHERE device_positions.recorded_at <= excluded.recorded_at`, { accuracyM: null, speedMps: null, heading: null, ...p })); },
      async list(companyId) { return (await all(`SELECT p.*, d.alias, v.plate AS vehicle_plate, v.status AS vehicle_status, NULLIF(trim(concat_ws(' ', v.brand, v.model)), '') AS vehicle_label, COALESCE(vdr.name, ddr.name) AS driver_name FROM device_positions p JOIN devices d ON d.id=p.device_id LEFT JOIN vehicles v ON v.id=d.vehicle_id LEFT JOIN drivers vdr ON vdr.id=v.driver_id LEFT JOIN drivers ddr ON ddr.id=d.driver_id WHERE p.company_id=? ORDER BY d.alias`, companyId)); },
    },
    /** Dispositivos activos con token FCM a los que avisar: de toda la empresa, de un dispositivo o del conductor (usuario) asignado. */
    pushTargets: {
      async company(companyId) { return (await all("SELECT id, fcm_token FROM devices WHERE company_id=? AND status='Activo'", companyId)); },
      async device(deviceId) { return (await all('SELECT id, company_id, fcm_token FROM devices WHERE id=?', deviceId)); },
      async driverUser(companyId, userId) { return (await all(`SELECT d.id, d.fcm_token FROM devices d JOIN drivers dr ON dr.id=d.driver_id JOIN users u ON lower(u.email)=lower(dr.email)
             WHERE d.company_id=? AND u.id=? AND d.status='Activo'`, companyId, userId)); },
      async clearFcm(deviceId, token) { (await run('UPDATE devices SET fcm_token=NULL WHERE id=? AND fcm_token=?', deviceId, token)); },
      async setFcm(deviceId, token) { (await run('UPDATE devices SET fcm_token=? WHERE id=?', token, deviceId)); },
    },
    syncOps: {
      /** Inserta la operación; devuelve false si ya existía (duplicado). */
      async insert(o) { return (await run('INSERT INTO sync_operations (id,company_id,device_id,idempotency_key,entity,type,depends_on,payload,client_created_at,received_at) VALUES (@id,@companyId,@deviceId,@idempotencyKey,@entity,@type,@dependsOn,@payload,@clientCreatedAt,@receivedAt) ON CONFLICT (company_id, idempotency_key) DO NOTHING', { dependsOn: null, clientCreatedAt: null, ...o })).changes > 0; },
      async list(companyId, limit = 100) { return (await all('SELECT * FROM sync_operations WHERE company_id=? ORDER BY received_at DESC LIMIT ?', companyId, limit)); },
    },
    deviceSessions: {
      async create(s) { (await run('INSERT INTO device_sessions (id,token_hash,device_id,company_id,created_at) VALUES (@id,@tokenHash,@deviceId,@companyId,@createdAt)', { createdAt: iso(), ...s })); },
      async findByHash(hash) { return (await get('SELECT * FROM device_sessions WHERE token_hash=?', hash)); },
      async revokeForDevice(deviceId, at) { return (await run('UPDATE device_sessions SET revoked_at=? WHERE device_id=? AND revoked_at IS NULL', at, deviceId)).changes; },
    },
  };
};
