'use strict';
// Directorio de empresas: Código de Empresa (ENR-XXXX) y estado de usuarios para el acceso móvil.
//  · PostgreSQL es la FUENTE DE VERDAD (companies.code, users.pin_hash/pin_version/status). El login móvil se valida ahí.
//  · Firestore es un espejo que se escribe DESPUÉS del COMMIT (store.onCommit):
//      empresas/{companyId}                 { codigo, nombre, estado, datosVersion }          ← el teléfono escucha datosVersion
//      codigos_empresa/{ENR-XXXX}           { companyId, activo }                              ← índice para validar un código de forma remota
//      empresas/{companyId}/usuarios/{uid}  { correo, companyCode, nombre, rol, activo, pinHabilitado, pinVersion } ← el teléfono cierra sesión si cambia
//      empresas/{companyId}/vehiculos/{vehicleId} { placa, marca, modelo, anio, tipo, capacidadKg, capacidadM3, numeroEconomico, conductor, dispositivo, estado }
//    El hash del PIN NUNCA sale de PostgreSQL.
// Sin cuenta de servicio de Firebase solo se asignan los códigos (el resto no hace nada).

function createCompanyDirectory({ store, firebase, auth, clock = Date.now, logger = console }) {
  const now = () => new Date(clock()).toISOString();
  const live = !!firebase?.enabled;

  /** Asigna código a las empresas que aún no lo tienen (las anteriores a la migración 016). */
  async function assignMissingCodes() {
    const missing = await store.read((r) => r.companies.withoutCode());
    for (const c of missing) await store.tx(async (r) => { await r.companies.setCode(c.id, await auth.uniqueCompanyCode(r)); });
    return missing.length;
  }

  async function syncCompany(companyId) {
    const company = await store.read((r) => r.companies.get(companyId)); if (!company?.code) return 'skip';
    const activo = company.status === 'ACTIVE';
    await firebase.replicate(`la empresa ${companyId}`, () => firebase.firestore.doc(`empresas/${companyId}`).set({ empresaId: companyId, codigo: company.code, nombre: company.legal_name, estado: company.status, actualizadoEn: now() }, { merge: true }));
    await firebase.replicate(`el código ${company.code}`, () => firebase.firestore.doc(`codigos_empresa/${company.code}`).set({ companyId, activo, actualizadoEn: now() }));
    return 'ok';
  }

  async function syncUser(userId) {
    const out = await store.read(async (r) => { const u = await r.users.getById(userId); if (!u) return null; return { u, company: await r.companies.get(u.company_id), role: await r.roles.get(u.company_id, u.role_id) }; });
    if (!out?.company?.code) return 'skip';
    const { u, company, role } = out;
    await firebase.replicate(`el usuario ${userId}`, () => firebase.firestore.doc(`empresas/${u.company_id}/usuarios/${userId}`).set({
      empresaId: u.company_id, userId, correo: u.email, companyCode: company.code, nombre: u.name, rol: role?.name ?? null,
      activo: u.status === 'ACTIVE' && company.status === 'ACTIVE', pinHabilitado: !!u.pin_hash, pinVersion: Number(u.pin_version), actualizadoEn: now(),
    }));
    return 'ok';
  }

  async function syncVehicle(companyId, vehicleId, deleted = false) {
    const path = `empresas/${companyId}/vehiculos/${vehicleId}`;
    if (deleted) { await firebase.replicate(`el vehículo ${vehicleId}`, () => firebase.firestore.doc(path).delete()); return 'deleted'; }
    const v = await store.read((r) => r.vehicles.get(companyId, vehicleId));
    if (!v) { await firebase.replicate(`el vehículo ${vehicleId}`, () => firebase.firestore.doc(path).delete()); return 'gone'; }
    await firebase.replicate(`el vehículo ${vehicleId}`, () => firebase.firestore.doc(path).set({
      empresaId: companyId, vehicleId, placa: v.plate, marca: v.brand ?? null, modelo: v.model ?? null, anio: v.year ?? null, tipo: v.kind ?? null,
      capacidadKg: v.capacity_kg ?? null, capacidadM3: v.capacity_m3 ?? null, numeroEconomico: v.economic_number ?? null,
      conductorId: v.driver_id ?? null, conductor: v.effective_driver_name ?? null, dispositivoId: v.device_id ?? null, dispositivo: v.device_alias ?? null,
      estado: v.status, actualizadoEn: now(),
    }));
    return 'ok';
  }

  /** Eventos anotados por los repositorios (ya confirmados en PostgreSQL). Deduplica por clave. */
  async function handle(events) {
    if (!live) return;
    const companies = new Set(); const users = new Set(); const vehicles = new Map();
    for (const e of events) { if (e.kind === 'company') companies.add(e.companyId); else if (e.kind === 'user') users.add(e.userId); else if (e.kind === 'vehicle') vehicles.set(`${e.companyId}/${e.vehicleId}`, e); }
    try { for (const id of companies) await syncCompany(id); for (const id of users) await syncUser(id); for (const e of vehicles.values()) await syncVehicle(e.companyId, e.vehicleId, !!e.deleted); } catch (e) { logger.warn?.(`[directory] ${e.message}`); }
  }
  const off = store.onCommit((events) => { void handle(events); });

  /** Reflejo completo (arranque / puesta al día). */
  async function syncAll() {
    if (!live) return { companies: 0, users: 0 };
    const all = await store.read(async (r) => { const out = []; for (const c of await r.companies.listAll()) out.push({ c, users: await r.users.list(c.id) }); return out; });
    let users = 0;
    for (const { c, users: list } of all) {
      await syncCompany(c.id); for (const u of list) { await syncUser(u.id); users += 1; }
      for (const v of await store.read((r) => r.vehicles.list(c.id))) await syncVehicle(c.id, v.id);
    }
    return { companies: all.length, users };
  }
  return { assignMissingCodes, syncCompany, syncUser, syncVehicle, syncAll, handle, off };
}
module.exports = { createCompanyDirectory };
